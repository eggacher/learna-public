/**
 * 流水线的三个阶段：预处理 → 切题 → 判题，每个供应商调用都过同一层包装
 * （超时 + 有限重试 + 错误分类），避免每个适配器各写一套超时逻辑。
 *
 * 判题阶段包含低置信复核与数学复算兜底，两者的取舍规则集中在这里，
 * 便于以后按打样结果调整而不用翻整条流水线。
 */
import { providerContext } from './provider-context'
import { measurePipelineStage } from './pipeline-timing'
import { recalcItemVerdict, recalcVerdict } from './math-recalc'
import type { PipelineOptions } from './config'
import type {
  AutoConfirmStage,
  CutQuestion,
  DetectedBox,
  ExplanationItem,
  FrameGradeResult,
  GradeResponse,
  ImageProcessorPort,
  PaperCutPort,
  PaperCutResult,
  PreprocessResult,
  VisionGraderPort,
} from './ports'
import { GradingProviderError } from './ports'

/** 真模型多题耗时明显增长；按小批提交，避免整页请求超过单次期限。 */
const GRADING_BATCH_SIZE = 4

/** 单个供应商调用的超时；到点即抛可重试的 TIMEOUT，不让请求无限挂着。 */
export async function withTimeout<T>(task: () => Promise<T>, timeoutMs: number, provider: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  const controller = new AbortController()
  try {
    return await Promise.race([
      providerContext.run({ ...providerContext.getStore(), stage: provider, signal: controller.signal }, task),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => {
            controller.abort()
            reject(new GradingProviderError('TIMEOUT', provider, `${timeoutMs}ms 未返回`))
          },
          timeoutMs,
        )
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/**
 * 有限重试：只重试「可能自己好」的错误（超时、不可用）。
 * 格式错误与供应商拒答重试也大概率一样，重试只会放大延迟和费用。
 */
export async function withRetry<T>(
  run: () => Promise<T>,
  options: Pick<PipelineOptions, 'maxAttempts' | 'retryDelayMs'>,
  provider: string,
): Promise<T> {
  let lastError: unknown
  for (let attempt = 1; attempt <= options.maxAttempts; attempt += 1) {
    try {
      return await providerContext.run({ ...providerContext.getStore(), retryAttempt: attempt }, run)
    } catch (error) {
      lastError = error
      const retryable =
        error instanceof GradingProviderError && (error.kind === 'TIMEOUT' || error.kind === 'UNAVAILABLE')
      if (!retryable || attempt === options.maxAttempts) break
      await new Promise((resolve) => setTimeout(resolve, options.retryDelayMs * attempt))
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError))
}

export interface StageDeps {
  layout?: { plan(page: { image: Buffer; contentType: string }, cuts: CutQuestion[]): Promise<import('./segmentation/types').SegmentationPlan> }
  processor: ImageProcessorPort
  paperCut: PaperCutPort
  grader: VisionGraderPort
  /** 可选：切题候选健康判据（GPU 档）；缺省时切题结果直接进判题。 */
  autoConfirm?: AutoConfirmStage
  options: PipelineOptions
}

export async function runPreprocess(
  deps: StageDeps,
  input: { image: Buffer; contentType: string },
): Promise<PreprocessResult> {
  return withRetry(
    () => withTimeout(() => deps.processor.preprocess(input), deps.options.providerTimeoutMs, 'preprocess'),
    { ...deps.options },
    'preprocess',
  )
}

export async function runPaperCut(
  deps: StageDeps,
  input: { image: Buffer; contentType: string; width: number; height: number },
): Promise<PaperCutResult> {
  return withRetry(
    () => withTimeout(() => deps.paperCut.cut(input), deps.options.providerTimeoutMs, 'papercut'),
    { ...deps.options },
    'papercut',
  )
}

/**
 * 受控并行执行一批任务，结果按提交顺序返回。
 *
 * 为什么不用裸 Promise.all：并行度必须封顶（供应商并发限额未知），
 * 用固定数量的 worker 从队列里领取任务，任一任务拒绝时整体失败
 * （在途任务的结果被丢弃，与串行版「任一批失败整页失败」纪律一致）。
 */
async function runWithParallelism<T>(tasks: (() => Promise<T>)[], parallelism: number): Promise<T[]> {
  const results = new Array<T>(tasks.length)
  let nextTask = 0
  const workers = Array.from({ length: Math.min(parallelism, tasks.length) }, async () => {
    for (;;) {
      const index = nextTask
      nextTask += 1
      if (index >= tasks.length) return
      results[index] = await tasks[index]!()
    }
  })
  await Promise.all(workers)
  return results
}

export interface GradedFrame {
  result: FrameGradeResult
  /** 复核是否真的发生过，便于排障与统计。 */
  rechecked: boolean
  /** 复算是否改写了模型结论。 */
  recalculated: boolean
}

/**
 * 判题：整页批量一次 → 低置信逐题复核 → 数学客观题复算兜底。
 *
 * 复核只对低置信题做，且「取置信度更高的一次」，不是无条件覆盖：
 * 模型两次都不确定就该是待确认，而不是让它赌一个答案。
 */
async function runGradingInner(
  deps: StageDeps,
  input: {
    /** null 表示让模型识别学科（前端不再选）。 */
    subject: string | null
    frames: {
      frameId: string
      crop: { image: Buffer; contentType: string }
      region?: DetectedBox
      note?: string
      extraImage?: { image: Buffer; contentType: string }
    }[]
    page: { image: Buffer; contentType: string }
    /** 单题重判场景跳过「低置信再复核」：复核本身已是独立重判。 */
    skipLowConfidenceRecheck?: boolean
  },
  batchSize = GRADING_BATCH_SIZE,
): Promise<{ frames: GradedFrame[]; subject: string | null }> {
  if (!Number.isInteger(batchSize) || batchSize < 1) {
    throw new Error('判题批次大小必须为正整数')
  }
  if (input.frames.length > batchSize) {
    // 受控并行分批（S16）：单批内部的拆分重试仍递归走本函数，批与批之间并行度封顶。
    // 全部批次成功才返回，任一批失败整页失败，不放行半成品（与串行版纪律一致）。
    const batchCount = Math.ceil(input.frames.length / batchSize)
    const parallelism = Math.max(1, Math.floor(deps.options.batchParallelism))
    const batchTasks = Array.from({ length: batchCount }, (_, batchNo) => {
      const frames = input.frames.slice(batchNo * batchSize, (batchNo + 1) * batchSize)
      const context = providerContext.getStore()
      const batchIndex = `${context?.batchIndex ? `${context.batchIndex}.` : ''}${batchNo + 1}`
      return () => providerContext.run({ ...context, batchIndex }, () => runGrading(deps, { ...input, frames }, batchSize))
    })
    const batchResults = await runWithParallelism(batchTasks, parallelism)
    // 并行时各批独立识别学科：入参已知的直接沿用，否则取第一个非空的识别结果。
    const subject = input.subject ?? batchResults.map((batch) => batch.subject).find((item) => item !== null) ?? null
    return { frames: batchResults.flatMap((batch) => batch.frames), subject }
  }
  let batch: GradeResponse
  try {
    batch = await providerContext.run({
      ...providerContext.getStore(), frameCount: input.frames.length,
      batchIndex: providerContext.getStore()?.batchIndex ?? '1',
    }, () => withRetry(
      () =>
        withTimeout(
          () => deps.grader.grade({
            subject: input.subject,
            frames: input.frames.map((frame) => ({ ...frame, page: input.page })),
          }),
          deps.options.providerTimeoutMs,
          'grade',
        ),
      { ...deps.options },
      'grade',
    ))
  } catch (error) {
    const invalidJson = error instanceof GradingProviderError && error.provider === 'vision' &&
      error.kind === 'BAD_RESPONSE' && error.detail.startsWith('输出不是 JSON')
    const timedOut = error instanceof GradingProviderError && error.kind === 'TIMEOUT'
    if ((!invalidJson && !timedOut) || input.frames.length < 2) {
      throw error
    }
    // 多题超时或输出无效 JSON 时缩小请求；任一半失败仍整页失败，不能静默遗漏。
    const middle = Math.ceil(input.frames.length / 2)
    const context = providerContext.getStore()
    const parentBatch = context?.batchIndex ?? '1'
    const first = await providerContext.run({ ...context, batchIndex: `${parentBatch}.1` }, () =>
      runGrading(deps, { ...input, frames: input.frames.slice(0, middle) }, batchSize))
    const second = await providerContext.run({ ...context, batchIndex: `${parentBatch}.2` }, () =>
      runGrading(deps, { ...input, subject: input.subject ?? first.subject, frames: input.frames.slice(middle) }, batchSize))
    return { frames: [...first.frames, ...second.frames], subject: input.subject ?? first.subject ?? second.subject }
  }
  const graded = batch.frames
  const byFrame = new Map(graded.map((item) => [item.frameId, item]))

  const results: GradedFrame[] = []
  for (const frame of input.frames) {
    const first = byFrame.get(frame.frameId)
    if (!first) {
      // 模型漏了某题：不编造结论，按待确认处理，整页仍然可用。
      results.push({
        result: {
          frameId: frame.frameId,
          question: '',
          studentAnswer: '',
          result: 'UNDETERMINED',
          explanation: '这一题没能识别出来，请重拍这一页或单独说明。',
          errorReason: null,
          knowledgePointName: null,
          confidence: 0,
        },
        rechecked: false,
        recalculated: false,
      })
      continue
    }

    let winner = first
    let rechecked = false
    if (!input.skipLowConfidenceRecheck && first.confidence < deps.options.lowConfidenceThreshold) {
      rechecked = true
      const recheck = await providerContext.run({
        ...providerContext.getStore(), frameCount: 1,
        batchIndex: providerContext.getStore()?.batchIndex ?? '1',
      }, () => withRetry(
        () =>
          withTimeout(
            () => deps.grader.grade({
              subject: input.subject,
              frames: [{ ...frame, page: input.page }],
            }),
            deps.options.providerTimeoutMs,
            'grade-recheck',
          ),
        { ...deps.options },
        'grade-recheck',
      ))
      const second = recheck.frames.find((item) => item.frameId === frame.frameId)
      if (second && second.confidence > first.confidence) winner = second
      if (winner.confidence < deps.options.lowConfidenceThreshold) {
        // 两次都低置信：明确标待确认，并说清缺什么，不给人「已批改」的错觉。
        winner = {
          ...winner,
          result: 'UNDETERMINED',
          explanation: winner.explanation || '这题不确定，请补充更清晰的照片或说明。',
        }
      }
    }

    let recalculated = false
    // 复算只对数学有意义：学科以模型识别的为准，没识别出来就按调用方给的（可能也是 null）。
    const subject = batch.subject ?? input.subject
    if (winner.explanationItems && winner.result !== 'UNDETERMINED') {
      // ADR-0002：有小题时整题结论不再采信模型 —— 小题逐项复算 + 整题由小题聚合。
      // 待确认整题不动（转写不可信时复算同样不可信，聚合也不翻案），与整题级纪律一致。
      const applied = applyItemVerdictConsistency(winner, subject)
      winner = applied.frame
      recalculated = applied.changed
    } else if (subject === 'MATH' && winner.result !== 'UNDETERMINED') {
      const recalc = recalcVerdict(winner.question, winner.studentAnswer)
      if (recalc && recalc !== winner.result) {
        // 只纠正模型的「断言」（对/错）：复算是独立的确定性依据。
        // 待确认不动 —— 待确认的原因是「看不清作答」，复算读到的同样是不清的
        // 那份文本，靠它给出结论就等于让孩子为一个读错的答案负责。
        winner = {
          ...winner,
          result: recalc,
          explanation: recalc === 'CORRECT'
            ? '按识别出的完整算式精确复算，当前作答正确。'
            : '按识别出的完整算式精确复算，当前作答与计算结果不一致，请重新检查计算过程。',
          errorReason: recalc === 'WRONG' ? winner.errorReason ?? '计算结果不对' : null,
        }
        recalculated = true
      } else if (recalc === 'WRONG' && winner.result === 'WRONG' && !winner.errorReason) {
        // 复算与模型同判错：这是确定性证据，补上错因；
        // 否则 D5 安全网会把「复算已确认的 WRONG」误降级成待确认。
        winner = { ...winner, errorReason: '计算结果不对' }
      }
    }

    // 结构安全网（ADR-0002 D5）：说错又说不出错在哪 —— 拿不出证据不定罪，
    // 降级待确认而不是直接盖「需订正」。走到这里还没被前面分支补上错因的，
    // 只可能是「无小题且复算也补不上」的形态（模型两连错的那道组合题就是）。
    const demoted = demoteUnsupportedWrong(winner)
    if (demoted !== winner) {
      winner = demoted
      recalculated = true
    }

    results.push({ result: winner, rechecked, recalculated })
  }
  return { frames: results, subject: batch.subject }
}

/** 记录逻辑批次墙钟；分组包含子批次，不能把两者耗时相加。 */
export function runGrading(...args: Parameters<typeof runGradingInner>): ReturnType<typeof runGradingInner> {
  const [, input, batchSize = GRADING_BATCH_SIZE] = args
  const context = providerContext.getStore()
  return providerContext.run({
    ...context,
    batchIndex: context?.batchIndex ?? '1',
    batchScope: input.frames.length > batchSize ? 'oversize' : 'within-limit',
    frameCount: input.frames.length,
  }, () => measurePipelineStage('grade-batch', () => runGradingInner(...args)))
}

/** ADR-0002 小题复算提示语：与整题级复算文案同口径。 */
const RECALC_CORRECT_DETAIL = '按识别出的完整算式精确复算，作答正确。'
const RECALC_WRONG_DETAIL = '按识别出的完整算式精确复算，作答与计算结果不一致，请重新检查计算过程。'

/**
 * 小题判定一致性兜底（ADR-0002）：客观算式小题由复算拍板，整题 result 由小题聚合。
 * 模型只负责转写；非算式小题、看不清、解析不出的一律保留模型判定。
 * changed 表示确定性规则改写了模型结论（复观测用）。
 */
export function applyItemVerdictConsistency(
  frame: FrameGradeResult,
  subject: string | null,
): { frame: FrameGradeResult; changed: boolean } {
  const items = frame.explanationItems
  if (!items || items.length === 0) return { frame, changed: false }

  let itemRecalcFlipped = false
  const verifiedItems = subject === 'MATH'
    ? items.map((item) => {
        const recalc = recalcItemVerdict(item)
        if (!recalc || recalc === item.verdict) return item
        itemRecalcFlipped = true
        return {
          ...item,
          verdict: recalc,
          // 模型批语可能与被翻转的判定矛盾，换成复算口径，避免「红章配对的说法」。
          detail: recalc === 'CORRECT' ? RECALC_CORRECT_DETAIL : RECALC_WRONG_DETAIL,
        }
      })
    : items

  const aggregated = aggregateItemVerdicts(verifiedItems)
  return {
    frame: {
      ...frame,
      explanationItems: verifiedItems,
      result: aggregated,
      // 聚合为正确清掉错因；聚合为错且模型没给错因时用第一条错题小题明细补齐。
      errorReason: aggregated === 'CORRECT'
        ? null
        : aggregated === 'WRONG'
          ? frame.errorReason ?? firstWrongItemDetail(verifiedItems)
          : frame.errorReason,
    },
    changed: itemRecalcFlipped || aggregated !== frame.result,
  }
}

/**
 * 整题判定由小题聚合：任一错即需订正；无错有看不清则待确认；全对才正确。
 * 保证卡片、题号条、小题行三方永远一致。
 */
export function aggregateItemVerdicts(
  items: ReadonlyArray<Pick<ExplanationItem, 'verdict'>>,
): 'CORRECT' | 'WRONG' | 'UNDETERMINED' {
  if (items.some((item) => item.verdict === 'WRONG')) return 'WRONG'
  if (items.some((item) => item.verdict === 'UNDETERMINED')) return 'UNDETERMINED'
  return 'CORRECT'
}

/** 聚合出「需订正」而模型没给错因时，用第一条错题小题的明细补齐，避免空错因入库。 */
function firstWrongItemDetail(items: ReadonlyArray<ExplanationItem>): string | null {
  const wrong = items.find((item) => item.verdict === 'WRONG')
  return wrong ? `${wrong.label}：${wrong.detail}` : null
}

/**
 * 结构安全网（ADR-0002 D5）：result=WRONG 且拿不出任何错因（errorReason 空、
 * 无 WRONG 小题、复算也未确认）时降级待确认，不自动翻正 —— 拿不出证据不定罪。
 * 有错因（模型给了、小题带出、复算确认）的 WRONG 原样保留。
 */
export function demoteUnsupportedWrong(frame: FrameGradeResult): FrameGradeResult {
  if (frame.result !== 'WRONG' || frame.errorReason) return frame
  return {
    ...frame,
    result: 'UNDETERMINED',
    explanation: '这题判定依据不足，模型未能说明错在哪里，请家长确认这道题的作答。',
  }
}
