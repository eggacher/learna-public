/**
 * 听写任务（S13 D 步）：词表卡片确认 → DICTATION 任务（词表快照冻结在 payload）→
 * 孩子端听写 → 规则判分结果回传 → 任务完成 + `dictation.completed` 事件（在线层评价源）。
 *
 * 判分纪律：对错由客户端规则判定（精确匹配 + 大小写/连字符/空格容错，不调 LLM），
 * 服务端只做**结构校验**（entryId 必须都在快照里，防脏数据混入统计）并汇总计数。
 */
import { createHash } from 'node:crypto'
import { Inject, Injectable } from '@nestjs/common'
import { EVENT_TYPES, type DictationGradeResponse, type DictationRecordView, type DictationTaskPayload, type TaskStatus } from '@learna/contracts'
import { EVENT_BUS, EventBus, makeEnvelope } from '@server/bus'
import { ProblemError, newId } from '@server/http'
import { PrismaService } from '../prisma/prisma.module'
import type { Prisma } from '../generated/client'
import { todayShanghai as taskDate } from '@server/clock'
import { DictationGradingService, nextPageStartIndex, resolveGradingWordList } from './dictation-grading'

/** 词表快照上限：一个单元的正常词量远够不着；超出说明构造请求有毛病。 */
const MAX_WORDS = 200
const DICTATABLE_KINDS = ['WORD', 'PHRASE', 'SENTENCE'] as const

export interface DictationTaskDetail {
  payload: DictationTaskPayload
  lastResult: { entryId: string; answer: string; correct: boolean; source?: 'client' | 'vlm' }[] | null
}

@Injectable()
export class DictationTaskService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(EVENT_BUS) private readonly bus: EventBus,
    private readonly grading: DictationGradingService,
  ) {}

  /** 建听写任务：同板块还有未完成任务就直接复用（重复点卡片不堆任务），否则当天新建。 */
  async createDictationTask(
    childId: string,
    body: unknown,
  ): Promise<{ taskId: string; reused: boolean }> {
    const payload = withDictationSelectionKey(validateDictationPayload(body))
    const data = body as Record<string, unknown>
    if (data.standalone !== undefined && typeof data.standalone !== 'boolean') {
      throw new ProblemError(400, 'TASK_DICTATION_PAYLOAD_INVALID', '听写来源无效')
    }
    const standalone = data.standalone === true

    const existing = await this.prisma.task.findFirst({
      where: {
        childId,
        type: 'DICTATION',
        standaloneDictation: standalone,
        status: { in: ['PENDING', 'OVERDUE_PENDING'] },
        payload: { path: ['sectionId'], equals: payload.sectionId },
      },
      orderBy: { createdAt: 'desc' },
    })
    if (existing) return { taskId: existing.id, reused: true }

    const created = await this.prisma.task.create({
      data: {
        id: newId(),
        childId,
        title: `听写 · ${payload.sectionLabel}`,
        subject: 'ENGLISH',
        type: 'DICTATION',
        standaloneDictation: standalone,
        status: 'PENDING',
        planDate: new Date(`${taskDate()}T00:00:00Z`),
        payload: { ...payload, lastResult: null } as unknown as Prisma.InputJsonValue,
      },
    })
    return { taskId: created.id, reused: false }
  }

  /** 听写页按孩子和记录 ID 读取，不依赖作业列表。 */
  async getDictationRecord(childId: string, taskId: string): Promise<DictationRecordView> {
    const task = await this.prisma.task.findFirst({ where: { id: taskId, childId, type: 'DICTATION', status: { not: 'REMOVED' } } })
    if (!task) {
      throw new ProblemError(404, 'TASK_NOT_FOUND', '听写记录不存在')
    }
    const dictation = this.dictationDetail(task)
    if (!dictation) {
      throw new ProblemError(500, 'TASK_DICTATION_PAYLOAD_BROKEN', '听写词表快照缺失')
    }
    return { taskId: task.id, childId: task.childId, status: task.status as TaskStatus, standalone: task.standaloneDictation, dictation }
  }

  /**
   * 听写结果回传：entryId 全量对账后置 DONE（事务），提交成功再发事件（D3）。
   * 已完成的任务重复提交：拒绝（听写是一次性练习，重听重新建任务）。
   */
  async submitDictationResult(
    childId: string,
    taskId: string,
    body: unknown,
    traceId: string,
  ): Promise<{ taskId: string; wordCount: number; correctCount: number; status: string }> {
    const results = validateDictationResults(body)
    let materialId = ''
    let correctCount = 0

    await this.prisma.$transaction(async (tx) => {
      const task = await tx.task.findUnique({ where: { id: taskId } })
      if (!task || task.childId !== childId) {
        throw new ProblemError(404, 'TASK_NOT_FOUND', '任务不存在')
      }
      if (task.type !== 'DICTATION') {
        throw new ProblemError(400, 'TASK_NOT_DICTATION', '该任务不是听写任务')
      }
      if (!['PENDING', 'OVERDUE_PENDING'].includes(task.status)) {
        throw new ProblemError(409, 'TASK_ALREADY_COMPLETED', '这份听写已经交过了，重听请重新开始一份')
      }
      const payload = task.payload as unknown as DictationTaskPayload
      if (!payload || !Array.isArray(payload.words)) {
        throw new ProblemError(500, 'TASK_DICTATION_PAYLOAD_BROKEN', '听写词表快照缺失')
      }
      const knownIds = new Set(payload.words.map((word) => word.entryId))
      for (const item of results) {
        if (!knownIds.has(item.entryId)) {
          throw new ProblemError(400, 'TASK_DICTATION_ENTRY_UNKNOWN', '回传的词条不在词表里')
        }
      }
      materialId = payload.materialId
      const stored = await completeTaskWithResults(tx, task, payload, results.map((item) => ({ ...item, source: 'client' as const })))
      correctCount = stored.correctCount
    })

    await this.publishCompleted(taskId, childId, materialId, results.length, correctCount, traceId)
    return { taskId, wordCount: results.length, correctCount, status: 'DONE' }
  }

  /**
   * 纸笔听写拍照批改（S14）：VLM 逐位转写 → 服务端规则判对 → 直接交卷。
   * entryIds：本次实际听的有序子集（页内勾选/随机后的顺序），缺省按快照全量顺序。
   * 顺序：先验任务（不存在/已交卷就不烧 VLM 调用），再调转写，最后事务交卷。
   */
  async gradePaperDictation(
    childId: string,
    taskId: string,
    images: { buffer: Buffer; mimetype: string }[],
    traceId: string,
    entryIdsBody: unknown = undefined,
  ): Promise<DictationGradeResponse> {
    const task = await this.prisma.task.findUnique({ where: { id: taskId } })
    if (!task || task.childId !== childId) {
      throw new ProblemError(404, 'TASK_NOT_FOUND', '任务不存在')
    }
    if (task.type !== 'DICTATION') {
      throw new ProblemError(400, 'TASK_NOT_DICTATION', '该任务不是听写任务')
    }
    if (!['PENDING', 'OVERDUE_PENDING'].includes(task.status)) {
      throw new ProblemError(409, 'TASK_ALREADY_COMPLETED', '这份听写已经交过了，重听请重新开始一份')
    }
    const payload = task.payload as unknown as DictationTaskPayload | null
    if (!payload || !Array.isArray(payload.words) || payload.words.length === 0) {
      throw new ProblemError(500, 'TASK_DICTATION_PAYLOAD_BROKEN', '听写词表快照缺失')
    }
    const orderedWords = resolveGradingWordList(payload, entryIdsBody)

    const transcription = await this.transcribePages(images, orderedWords)
    const graded = this.grading.gradeWords(transcription, orderedWords)
    const results = graded.map((item) => ({ entryId: item.entryId, answer: item.written, correct: item.correct }))
    let correctCount = 0

    await this.prisma.$transaction(async (tx) => {
      const fresh = await tx.task.findUnique({ where: { id: taskId } })
      if (!fresh || fresh.childId !== childId || fresh.status !== task.status) {
        // 转写耗时较长，期间可能已被打字模式交卷——重验状态防止二次覆盖
        throw new ProblemError(409, 'TASK_ALREADY_COMPLETED', '这份听写已经交过了，重听请重新开始一份')
      }
      const stored = await completeTaskWithResults(tx, fresh, payload, results.map((item) => ({ ...item, source: 'vlm' as const })))
      correctCount = stored.correctCount
    })

    await this.publishCompleted(taskId, childId, payload.materialId, results.length, correctCount, traceId)
    return { taskId, wordCount: results.length, correctCount, status: 'DONE', results: graded }
  }

  /**
   * 分页转写 → 合并成一份逐位结果（S28）：孩子写了两页也只交一次卷。
   * 每页只转写「上一页最后写到的位置之后」的词：上一页末尾的空格不算已用完，
   * 否则中间漏写一格就会让后一页整体错位（宁可把空格留空，也不搬动后续答案）。
   */
  private async transcribePages(
    images: { buffer: Buffer; mimetype: string }[],
    orderedWords: { entryId: string; word: string; meaning: string }[],
  ): Promise<{ index: number; written: string }[]> {
    if (images.length === 0) {
      throw new ProblemError(400, 'TASK_DICTATION_PHOTO_INVALID', '请提供不超过 2.5 MB 的 JPEG、PNG 或 WebP 图片')
    }
    const merged: { index: number; written: string }[] = []
    let startIndex = 0
    for (const [position, image] of images.entries()) {
      if (startIndex >= orderedWords.length) {
        break
      }
      const pageItems = await this.grading.transcribePaper(image, orderedWords, {
        pageNumber: position + 1,
        totalPages: images.length,
        startIndex,
      })
      merged.push(...pageItems)
      startIndex = nextPageStartIndex(startIndex, pageItems)
    }
    return merged
  }

  /** 事务提交成功后再发事件（D3）：在线层评价（采纳率/完成率）的统计源。 */
  private async publishCompleted(
    taskId: string,
    childId: string,
    materialId: string,
    wordCount: number,
    correctCount: number,
    traceId: string,
  ): Promise<void> {
    await this.bus.publish(
      makeEnvelope({
        eventType: EVENT_TYPES.dictationCompleted,
        actor: { type: 'CHILD', id: childId },
        traceId,
        childId,
        payload: {
          taskId,
          childId,
          materialId,
          wordCount,
          correctCount,
          completedAt: new Date().toISOString(),
        },
      }),
    )
  }

  /** 详情视图的听写载荷：任务详情/今日列表给听写页用。 */
  dictationDetail(task: { type: string; payload: unknown }): DictationTaskDetail | undefined {
    if (task.type !== 'DICTATION') return undefined
    const data = task.payload as unknown as ({ lastResult?: unknown } & DictationTaskPayload) | null
    if (!data || !Array.isArray(data.words)) return undefined
    const { lastResult, ...payload } = data
    return {
      payload,
      lastResult: Array.isArray(lastResult) ? (lastResult as DictationTaskDetail['lastResult']) : null,
    }
  }
}

/** 共用交卷段：逐词结果进 payload（重开回看与评测取数都用它）+ 置 DONE，返回对题数。 */
async function completeTaskWithResults(
  tx: Prisma.TransactionClient,
  task: { id: string },
  payload: DictationTaskPayload,
  results: { entryId: string; answer: string; correct: boolean; source: 'client' | 'vlm' }[],
): Promise<{ correctCount: number }> {
  await tx.task.update({
    where: { id: task.id },
    data: {
      status: 'DONE',
      completedAt: new Date(),
      payload: { ...payload, lastResult: results } as unknown as Prisma.InputJsonValue,
    },
  })
  return { correctCount: results.filter((item) => item.correct).length }
}


/**
 * 词条级听写的幂等键（S26）：勾选变化必须视为一份新词表，
 * 否则「改勾选后点开始」会被同 sectionId 的幂等规则拿回旧任务，等于偷偷推翻「勾选只作用于本次」。
 * - photo:<消息 id> → photo:<消息 id>:<勾选词归一化哈希>
 * - words:           → words:<勾选 entryId 稳定哈希>
 * 已带哈希的键原样保留（重放/测试可直接传完整键）。
 */
export function withDictationSelectionKey(payload: DictationTaskPayload): DictationTaskPayload {
  if (payload.sectionId === 'words:') {
    const entryIds = payload.words.map((word) => word.entryId).sort()
    return { ...payload, sectionId: `words:${stableHash(entryIds)}` }
  }
  if (payload.sectionId.startsWith('photo:') && payload.sectionId.split(':').length === 2) {
    // 拍照来源按勾选词的归一化原文哈希（教辅词条级才按 entryId）：照片上同一个词出现两次时，选哪一条都算同一份词表
    const selectedWordTexts = payload.words.map((word) => normalizeForIdempotency(word.word)).sort()
    return { ...payload, sectionId: `${payload.sectionId}:${stableHash(selectedWordTexts)}` }
  }
  return payload
}

/** 与材料侧同口径：NFKC + 去首尾空白 + 小写 + 连字符统一（普通连字符与 Unicode 破折号视为同一个）。 */
function normalizeForIdempotency(word: string): string {
  return word.normalize('NFKC').trim().toLowerCase().replace(/[\u2010-\u2015\u2212]/g, '-')
}

/** 短哈希够区分勾选集合；sha1 取前 12 位，碰撞概率可忽略。 */
function stableHash(values: string[]): string {
  return createHash('sha1').update(values.join('\n')).digest('hex').slice(0, 12)
}

/** 词表快照校验：字段齐全、kind 可听写、词数 1..200、entryId 不重复。 */
export function validateDictationPayload(body: unknown): DictationTaskPayload {
  const data = body as Record<string, unknown> | null
  if (!data || typeof data !== 'object') {
    throw new ProblemError(400, 'TASK_DICTATION_PAYLOAD_INVALID', '请求体不是对象')
  }
  // S14 混排：顶层 kind 可不传（缺省 WORD，仅作旧快照的默认类型）
  const kind = data.kind === undefined || data.kind === null ? 'WORD' : String(data.kind)
  if (!DICTATABLE_KINDS.includes(kind as (typeof DICTATABLE_KINDS)[number])) {
    throw new ProblemError(400, 'TASK_DICTATION_KIND_INVALID', '不可听写的类型')
  }
  const words = data.words
  if (!Array.isArray(words) || words.length === 0 || words.length > MAX_WORDS) {
    throw new ProblemError(400, 'TASK_DICTATION_WORDS_INVALID', `词表必须 1..${MAX_WORDS} 条`)
  }
  const seen = new Set<string>()
  const snapshot = words.map((item) => {
    const word = item as Record<string, unknown>
    const entryId = String(word.entryId ?? '')
    const text = String(word.word ?? '').trim()
    const meaning = String(word.meaning ?? '').trim()
    if (!entryId || !text) {
      throw new ProblemError(400, 'TASK_DICTATION_WORDS_INVALID', '词条缺 entryId 或 word')
    }
    if (seen.has(entryId)) {
      throw new ProblemError(400, 'TASK_DICTATION_WORDS_INVALID', '词条重复')
    }
    seen.add(entryId)
    // S14 词句混排：每条可自带 kind，缺省继承顶层 kind（兼容 S13 存量调用方）
    const itemKind = word.kind === undefined ? kind : String(word.kind ?? '')
    if (!DICTATABLE_KINDS.includes(itemKind as (typeof DICTATABLE_KINDS)[number])) {
      throw new ProblemError(400, 'TASK_DICTATION_WORDS_INVALID', `词条 ${text} 的类型不可听写`)
    }
    return { entryId, word: text, meaning, kind: itemKind as DictationTaskPayload['kind'] }
  })
  return {
    materialId: String(data.materialId ?? ''),
    materialTitle: String(data.materialTitle ?? '教辅资料'),
    sectionId: String(data.sectionId ?? ''),
    sectionLabel: String(data.sectionLabel ?? '听写词表'),
    kind: kind as DictationTaskPayload['kind'],
    words: snapshot,
  }
}

/** 结果校验：entryId/answer/correct 结构齐全；entryId 是否属于词表在事务里对账。 */
export function validateDictationResults(body: unknown): { entryId: string; answer: string; correct: boolean }[] {
  const data = body as Record<string, unknown> | null
  const results = data?.results
  if (!Array.isArray(results) || results.length === 0) {
    throw new ProblemError(400, 'TASK_DICTATION_RESULT_INVALID', '结果不能为空')
  }
  return results.map((item) => {
    const entry = item as Record<string, unknown>
    if (typeof entry.entryId !== 'string' || !entry.entryId || typeof entry.correct !== 'boolean') {
      throw new ProblemError(400, 'TASK_DICTATION_RESULT_INVALID', '结果条目缺 entryId 或 correct')
    }
    const source = entry.source === 'vlm' ? 'vlm' : 'client'
    return {
      entryId: entry.entryId,
      answer: typeof entry.answer === 'string' ? entry.answer : '',
      correct: entry.correct,
      source,
    }
  })
}
