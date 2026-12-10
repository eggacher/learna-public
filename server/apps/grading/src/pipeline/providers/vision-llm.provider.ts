/**
 * 视觉判题适配器（OpenAI 兼容 chat/completions 形态）。
 *
 * ⚠️ 契约状态：**未经验证**。P 小步的打样未关闭，这里只按通用兼容协议实现，
 * 未用真实模型响应核对；`GRADING_PROVIDER=deepseek` 在打样通过前不要用于生产。
 *
 * 两条硬约束（已拍板，不是实现细节）：
 * 1. 模型只判「给的这张题图里作答对不对」，绝不要求它输出题框或坐标。
 * 2. 输出必须是可校验的 JSON；字段缺失或类型不对一律抛 BAD_RESPONSE，
 *    绝不把自由文本当成判定结果塞进报告。
 */
import { logger } from '@server/log'
import {
  GradingProviderError,
  type ExplanationItem,
  type FrameGradeInput,
  type FrameGradeResult,
  type GradeResponse,
  type VisionGraderPort,
} from '../ports'

import sharp from 'sharp'
import { providerContext } from '../provider-context'
import { fetchProviderJson } from './provider-http'

export interface VisionOptions {
  apiKey: string
  baseUrl: string
  model: string
  timeoutMs: number
  /**
   * 整页图进请求前的长边上限（像素）；缺省不瘦身。
   * 整页图只是给模型当定位上下文，题图裁图才是判题主体，两者分开控制。
   */
  pageImageMaxEdge?: number
  /**
   * 供应商专属参数（思考开关等），原样合并进请求体。
   * 为什么不在代码里按供应商写死：DeepSeek 用 `effort`、豆包用 `thinking`，
   * 同一套思路换名就失效；把它交给部署配置，换供应商不用改代码。
   */
  extraParams?: Record<string, unknown>
}

const RESULT_VALUES = new Set(['CORRECT', 'WRONG', 'UNDETERMINED'])

const SYSTEM_PROMPT = [
  '你是小学作业批改助手。你会收到一页作业的整页图，以及按题切好的若干题图。',
  '先判断这一页是数学还是英语作业，再对每一道题判断孩子的作答是对、错，还是看不清/信息不足。',
  '判定纪律（必须遵守）：',
  '- 题干里印着的错误原样、例题、范例是题目内容，不是孩子的作答；孩子的作答是手写部分。',
  '- 题目要求「圈出错误并改正」「判断并改正」「修改病句」等订正改写时，孩子圈出/划出错误并给出改正结果即算完成作答；只评价改正后的内容是否正确、是否针对了错误点。',
  '- 竖式部分积允许错位省 0：如 28×3=84 从百位写起（对齐百位）等价于 8400，这是标准竖式记法，不算漏 0、不算错位。判断每层部分积是否正确时，按错位规则解读实际数值。',
  '- 数字、数位对齐、书写顺序或圈改标记读不准时，给 UNDETERMINED 并在 explanation 说明哪里看不清，不要凭猜测下 WRONG。',
  '- 题干、阅读原文、表格或选项被页面边缘截断、信息不足以可靠判定时，该小题 verdict 给 UNDETERMINED，并在 detail 说明「原文可能在上/下一页，未拍全，翻页补拍后再判定」，不要猜测。',
  '不要输出任何坐标、题框或裁剪建议。',
  'question、studentAnswer、explanation 中的数学表达式使用 LaTeX，以 $...$ 包围行内公式、$$...$$ 包围独立公式；分数使用 \\frac，带分数写作 1\\frac{1}{2}。JSON 中反斜杠必须正确转义。',
  '题目含多个独立小题或判断项时，explanation 按小题分段陈述（每项一行），同时输出 explanationItems 数组逐项对应；只有一个小问的题不输出该字段。',
  '多小题时同时输出 itemRelation：小题共享题干、阅读原文、推导过程或图表材料（如应用题连续小问、阅读理解、先化简再求值）用 "SHARED"；每个小题各自完整独立成题（如并列的口算、判断题）用 "INDEPENDENT"；拿不准一律 "SHARED"。',
  'explanationItems 每项形如 {"label":"第1题","question":"这一小题的完整题干（含小题号）","studentLine":"46×19=4514 (√)","verdict":"CORRECT|WRONG|UNDETERMINED","detail":"这一小题的判定理由"}；label 用「第1题/左侧」这类短标签，question 是该小题自己的题干，studentLine 摘录该小题的孩子作答，verdict 是这一小题的判定。',
  '只输出 JSON：{"subject":"MATH|ENGLISH","frames":[{"frameId":"...","question":"...","studentAnswer":"...",',
  '"result":"CORRECT|WRONG|UNDETERMINED","explanation":"...","explanationItems":[...]|null,"itemRelation":"SHARED|INDEPENDENT","errorReason":"..."|null,',
  '"knowledgePointName":"..."|null,"confidence":0到1的小数}]}',
  'subject 只能是 MATH（数学）或 ENGLISH（英语）；判断不了时给 null。',
  'explanation 要写清解题步骤，面向小学生；confidence 表示你对该判定的把握。',
].join('\n')

export function createVisionGrader(options: VisionOptions): VisionGraderPort {
  return {
    async grade({ subject, frames }): Promise<GradeResponse> {
      const startedAt = Date.now()
      let imageCount = 0
      const content: unknown[] = [
        {
          type: 'text',
          // 前端不再选学科：没给就要求模型先判断，给了（复核场景）就用已知的，避免判着判着换了学科。
          text: subject
            ? `学科：${subject === 'MATH' ? '数学' : '英语'}。共 ${frames.length} 道题。`
            : `先判断这是数学还是英语作业。共 ${frames.length} 道题。`,
        },
      ]
      // 整页图先给一次作为上下文（题干/图表被切开时需要），再逐题给题图。
      // 去重判等必须用原始 buffer：裁图兜底时 crop 就是整页图本体，靠引用相同去重；
      // 展示给模型的是瘦身后的副本，两者分开存。
      const rawPage = frames[0]?.page
      const page = rawPage && options.pageImageMaxEdge
        ? await shrinkPageImage(rawPage.image, rawPage.contentType, options.pageImageMaxEdge)
        : rawPage
      if (rawPage) content.push({ type: 'text', text: '整页图：' })
      if (page) content.push(imagePart(page.image, page.contentType))
      if (page) imageCount += 1
      for (const frame of frames) {
        // 切题没给裁图时 crop 就是整页图，已经在上面发过一次，这里不再重复发送。
        const sameAsPage = rawPage !== undefined && frame.crop.image === rawPage.image
        content.push({ type: 'text', text: `题目 frameId=${frame.frameId} 的题图：` })
        if (!sameAsPage) {
          content.push(imagePart(frame.crop.image, frame.crop.contentType))
          imageCount += 1
        }
        if (frame.region) {
          // 区域由孩子调框产生，是输入而不是要求模型输出坐标。
          const { x, y, width, height } = frame.region
          content.push({
            type: 'text',
            text: `只看整页图上 x=${x.toFixed(1)}%、y=${y.toFixed(1)}%、宽=${width.toFixed(1)}%、高=${height.toFixed(1)}% 这块区域。`,
          })
        }
        if (frame.note) content.push({ type: 'text', text: `孩子补充说明：${frame.note}` })
        if (frame.extraImage) {
          content.push({ type: 'text', text: '孩子补充的照片：' })
          content.push(imagePart(frame.extraImage.image, frame.extraImage.contentType))
          imageCount += 1
        }
      }

      const response = await fetchProviderJson(
        `${options.baseUrl.replace(/\/+$/, '')}/chat/completions`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${options.apiKey}`,
            // 沿用禁用连接复用策略；代理故障根因仍待对照验证。
            connection: 'close',
          },
          body: JSON.stringify({
            model: options.model,
            temperature: 0,
            response_format: { type: 'json_object' },
            messages: [
              { role: 'system', content: SYSTEM_PROMPT },
              { role: 'user', content },
            ],
            // 放在最后：部署配置可以覆盖上面的默认值（如临时调 temperature 排查）。
            ...options.extraParams,
          }),
        },
        options.timeoutMs,
        'vision',
      )

      // 判题单次耗时是打样要核对的等待上限，必须留痕，否则慢在哪只能猜。
      logger.info(
        `[grading] 判题请求完成：${Date.now() - startedAt}ms，题数 ${frames.length}，图片 ${imageCount} 张`,
      )
      const body = response.body as
        | { choices?: { finish_reason?: unknown; message?: { content?: string } }[]; usage?: { completion_tokens?: unknown; prompt_tokens?: unknown }; error?: { message?: string } }
        | null
      const context = providerContext.getStore()
      logger.info('[grading-usage]', JSON.stringify({
        reportId: context?.reportId, attemptNo: context?.attemptNo, stage: context?.stage,
        batchIndex: context?.batchIndex, frameCount: frames.length, retryAttempt: context?.retryAttempt,
        promptTokens: typeof body?.usage?.prompt_tokens === 'number' ? body.usage.prompt_tokens : null,
        completionTokens: typeof body?.usage?.completion_tokens === 'number' ? body.usage.completion_tokens : null,
      }))
      if (!response.ok) {
        throw new GradingProviderError(
          response.status >= 500 ? 'UNAVAILABLE' : 'REJECTED',
          'vision',
          body?.error?.message ?? `HTTP ${response.status}`,
        )
      }
      const text = body?.choices?.[0]?.message?.content
      if (typeof text !== 'string' || text.trim() === '') {
        throw new GradingProviderError('BAD_RESPONSE', 'vision', '模型未返回内容')
      }
      try {
        return { subject: subject ?? parseSubject(text), frames: parseFrames(text, frames) }
      } catch (error) {
        if (error instanceof GradingProviderError && error.kind === 'BAD_RESPONSE') {
          // 仅记录供应商结束原因和长度，不记录可能含作业内容的模型输出。
          const finishReason = body?.choices?.[0]?.finish_reason
          const completionTokens = body?.usage?.completion_tokens
          logger.warn('[grading] 视觉输出格式异常', JSON.stringify({
            finishReason: finishReason === 'length' || finishReason === 'stop' ? finishReason : 'other',
            completionTokens: typeof completionTokens === 'number' ? completionTokens : null,
            characters: text.length,
            frameCount: frames.length,
            detail: error.detail.startsWith('输出不是 JSON') ? error.detail : '输出字段不符合契约',
          }))
        }
        throw error
      }
    },
  }
}

/**
 * 只取学科。宽松处理：缺失、越界、解析失败一律回 null，
 * 因为学科只影响复算兜底，不该让它把整页判定带崩。
 */
export function parseSubject(text: string): string | null {
  try {
    const json = unwrapJsonFence(text)
    const value = (JSON.parse(json) as { subject?: unknown })?.subject
    return value === 'MATH' || value === 'ENGLISH' ? value : null
  } catch {
    return null
  }
}

/** 围栏外空行不属于 JSON 正文，先去空白再识别围栏。 */
function unwrapJsonFence(text: string): string {
  return text.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim()
}

/** 宽松解析：允许 ```json 代码块包裹，但字段必须齐全且取值合法。 */
export function parseFrames(text: string, inputs: FrameGradeInput[]): FrameGradeResult[] {
  const json = unwrapJsonFence(text)
  let parsed: unknown
  try {
    parsed = JSON.parse(json)
  } catch (error) {
    // 只保留解析错误类别；原文可能包含未成年人作业，不能进入日志。
    const message = error instanceof SyntaxError ? error.message : ''
    const category = /escaped|escape/i.test(message) ? '转义无效'
      : /unterminated|unexpected end/i.test(message) ? '内容未结束' : '语法无效'
    throw new GradingProviderError('BAD_RESPONSE', 'vision', `输出不是 JSON（${category}）`)
  }
  const frames = (parsed as { frames?: unknown })?.frames
  if (!Array.isArray(frames)) {
    throw new GradingProviderError('BAD_RESPONSE', 'vision', '缺少 frames 数组')
  }

  const byId = new Map<string, FrameGradeResult>()
  const inputIds = new Set(inputs.map((input) => input.frameId))
  let duplicateCount = 0
  let unknownCount = 0
  for (const item of frames) {
    const record = item as Record<string, unknown>
    const frameId = String(record.frameId ?? '')
    if (!frameId) throw new GradingProviderError('BAD_RESPONSE', 'vision', 'frameId 缺失')
    const result = String(record.result ?? '')
    if (!RESULT_VALUES.has(result)) {
      throw new GradingProviderError('BAD_RESPONSE', 'vision', `弃用结果值 ${result}`)
    }
    const confidence = Number(record.confidence)
    if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1) {
      throw new GradingProviderError('BAD_RESPONSE', 'vision', 'confidence 不在 0–1')
    }
    if (byId.has(frameId)) {
      duplicateCount += 1
    }
    if (!inputIds.has(frameId)) {
      unknownCount += 1
    }
    byId.set(frameId, {
      frameId,
      question: String(record.question ?? ''),
      studentAnswer: String(record.studentAnswer ?? ''),
      result: result as FrameGradeResult['result'],
      explanation: String(record.explanation ?? ''),
      explanationItems: parseExplanationItems(record.explanationItems),
      itemRelation: parseItemRelation(record.itemRelation),
      errorReason: record.errorReason === null ? null : record.errorReason === undefined ? null : String(record.errorReason),
      knowledgePointName:
        record.knowledgePointName === null || record.knowledgePointName === undefined
          ? null
          : String(record.knowledgePointName),
      confidence,
    })
  }

  // 仅记录计数，不记录题目或标识，避免把流水线补出的占位当作模型已返回。
  const matched = inputs.map((input) => byId.get(input.frameId)).filter((item): item is FrameGradeResult => !!item)
  const context = providerContext.getStore()
  logger.info('[grading-coverage]', JSON.stringify({
    reportId: context?.reportId, attemptNo: context?.attemptNo, stage: context?.stage,
    batchIndex: context?.batchIndex, retryAttempt: context?.retryAttempt,
    expectedCount: inputs.length, returnedCount: frames.length, matchedCount: matched.length,
    missingCount: inputs.length - matched.length, duplicateCount, unknownCount,
  }))
  // 模型漏题时不补造：缺的题由流水线标待确认。
  return matched
}

/** 分段条数上限：超过按截断处理，防止失控数组塞爆报告。 */
const EXPLANATION_ITEM_LIMIT = 12

const ITEM_RELATION_VALUES = new Set(['INDEPENDENT', 'SHARED'])

/**
 * 小题依附关系：枚举外或缺失一律 undefined，下游视同 SHARED（保守方向 =
 * 整框收录，宁可多收不漏收）。
 */
function parseItemRelation(value: unknown): 'INDEPENDENT' | 'SHARED' | undefined {
  return typeof value === 'string' && ITEM_RELATION_VALUES.has(value)
    ? (value as 'INDEPENDENT' | 'SHARED')
    : undefined
}

/**
 * 多小题分段：缺失或不是数组一律 null（单小题是正常情况，不是错误）；
 * 单项字段不齐就丢弃该不完整项，绝不把坏数据塞进报告。
 */
function parseExplanationItems(value: unknown): ExplanationItem[] | undefined {
  if (!Array.isArray(value)) return undefined
  const items: ExplanationItem[] = []
  for (const raw of value.slice(0, EXPLANATION_ITEM_LIMIT)) {
    const record = raw as Record<string, unknown>
    const label = String(record.label ?? '').trim()
    const verdict = String(record.verdict ?? '')
    if (!label || !RESULT_VALUES.has(verdict)) continue
    items.push({
      label,
      question: String(record.question ?? '').trim(),
      studentLine: String(record.studentLine ?? '').trim(),
      verdict: verdict as ExplanationItem['verdict'],
      detail: String(record.detail ?? '').trim(),
    })
  }
  return items.length > 0 ? items : undefined
}

/**
 * 整页图进请求前降采样（S16）：长边超过上限压到上限内并转 JPEG。
 * 为什么转 JPEG：GPU 处理图是 PNG，不转格式的话 quality 参数无效，
 * 压完反而可能变大（S15 踩过的坑）。
 * 为什么失败时原样返回：瘦身是提速手段，不能变成判题失败的原因。
 */
export async function shrinkPageImage(
  image: Buffer,
  contentType: string,
  maxEdge: number,
): Promise<{ image: Buffer; contentType: string }> {
  try {
    const shrunk = await sharp(image)
      .resize({ width: maxEdge, height: maxEdge, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 75 })
      .toBuffer()
    return shrunk.length > 0 ? { image: shrunk, contentType: 'image/jpeg' } : { image, contentType }
  } catch {
    return { image, contentType }
  }
}

function imagePart(image: Buffer, contentType: string): unknown {
  return {
    type: 'image_url',
    image_url: { url: `data:${contentType};base64,${image.toString('base64')}` },
  }
}
