/**
 * 存量错题补错因（一次性运维，可反复执行）。
 *
 * errorReason 是后加的列，上线前收录的错题只在 explanation 里存了解法，
 * 详情只能显示「没有留存具体错因」。这里按来源回查批改侧的当前快照补上；
 * 批改侧这次也没给错因（判对/订正过、或判错但没写理由）时转给 AI 推断，
 * 不再永久留空（2026-12-08 拍板 A，判据与收录时同一口径，见 inference-registration.ts）。
 *
 * 只在来源版本与批改侧当前版本一致时补：改判、调框过的题，现在的判定
 * 已经不是当时那次作答的结论，补上去等于把后来的结论安到旧作答上。
 * 补齐不递增版本、不发事件——错因不参与复习调度与学情归属，改它不影响下游；
 * 但错因是检索材料，已建好的语义索引要重建才带得上：补完当场重建一次，不在队列里排队。
 */
import { Injectable } from '@nestjs/common'
import { logger } from '@server/log'
import { PrismaService } from '../prisma/prisma.module'
import { SemanticIndexService } from '../search/index.service'
import { IndexWorker } from '../search/index-worker.service'
import { ErrorInferenceWorker } from './error-inference-worker.service'
import { GradingSourceClient, type ExplanationItemSnapshot, type GradingFrameSnapshot } from './grading-source.client'
import { afterCursorFilter, encodeCursor } from './mistake-cursor'

export interface ErrorReasonBackfillInput {
  childId?: string
  limit: number
  /** 上一批返回的游标：从它之后继续扫，补不了的题靠它越过 */
  cursor?: string
}

/** 跳过原因分开计数，便于一次跑完就知道剩多少是「补不了」而不是「没跑到」。 */
export interface ErrorReasonBackfillResult {
  scanned: number
  filled: number
  /** 批改侧这次没给错因的题改为安排 AI 推断：本批排上任务的条数 */
  scheduledForInference: number
  skipped: {
    /** 没有原图：无从推断，重跑数字不变 */
    noImage: number
    /** 没有孩子的作答：只能凭空编错因，不推断 */
    noAnswer: number
    /** 推断任务已收口（READY/CLEARED/SKIPPED）：无需重跑 */
    alreadyInferred: number
    /** 批改侧查不到这条来源：服务不可用（重跑能补）或报告已不在（重跑数字不变） */
    sourceUnavailable: number
    revisionMismatch: number
  }
  /** 后面可能还有候选时给出下一批游标；不足一批即已扫到头，为 null */
  nextCursor: string | null
}

/** 回查得出「批改侧这次没给出错因」的两种情形：不判错、判错但没写理由。 */
type LookupSkipReason = 'notWrong' | 'noReason' | 'sourceUnavailable' | 'revisionMismatch'

/** 回查得到的一条候选错因，或明确的跳过原因。 */
type ReasonLookup =
  | { kind: 'fill'; errorReason: string }
  | { kind: 'skip'; reason: LookupSkipReason }

/** 这条题还能不能排推断：能排，或明确指出缺什么。 */
type InferencePlan = 'schedule' | 'noImage' | 'noAnswer' | 'alreadyInferred'

/** 一次补写的落地结果：没补上（别的流程已补过），或补上了并给出要重建的索引任务。 */
type FillOutcome =
  | { filled: false }
  | { filled: true; requeuedJobId: string | null }

/** 回查所依据的那条批改来源。 */
interface BackfillSource {
  childId: string
  reportId: string
  frameId: string
  /** 收录时批改侧的题框版本，用来判断「现在还是不是当时那次判定」 */
  sourceRevision: number
  /** 拆收条目的小题标签；整框收录为空串 */
  frameItemLabel: string
}

@Injectable()
export class ErrorReasonBackfillService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly grading: GradingSourceClient,
    private readonly index: SemanticIndexService,
    private readonly indexWorker: IndexWorker,
    private readonly inference: ErrorInferenceWorker,
  ) {}

  async run(input: ErrorReasonBackfillInput, traceId: string): Promise<ErrorReasonBackfillResult> {
    // 从旧到新按游标扫。补上的题自然退出候选集；补不了的（拍题、改判过）会一直留着，
    // 必须靠游标翻过去，否则它们占满第一页时后面的题永远扫不到。
    const entries = await this.prisma.mistakeEntry.findMany({
      where: {
        status: 'ACTIVE',
        errorReason: null,
        // 拍题来源推断完（READY）或人工清除（CLEARED）后就不再是候选，否则每轮回填都白扫一遍。
        ...(input.cursor ? {} : { inferredErrorStatus: { notIn: ['READY', 'CLEARED'] } }),
        ...(input.childId ? { childId: input.childId } : {}),
        ...afterCursorFilter(input.cursor),
      },
      orderBy: [{ collectedAt: 'asc' }, { id: 'asc' }],
      take: input.limit,
      include: {
        sources: {
          // 条目的题干与作答来自最早那条批改来源（同题再收录只追加来源、不改内容）；
          // 申诉中/已撤销的来源不是有效证据，不作数。
          where: { sourceType: 'GRADING_REPORT', eligibility: 'ACTIVE' },
          orderBy: { collectedAt: 'asc' },
        },
      },
    })

    const result: ErrorReasonBackfillResult = {
      scanned: entries.length,
      filled: 0,
      scheduledForInference: 0,
      skipped: { noImage: 0, noAnswer: 0, alreadyInferred: 0, sourceUnavailable: 0, revisionMismatch: 0 },
      // 取满一批说明后面可能还有；不足一批就已经扫到头。
      nextCursor: entries.length === input.limit ? encodeCursor(entries[entries.length - 1]!) : null,
    }

    for (const entry of entries) {
      const source = entry.sources[0]
      // 没有可用批改来源的（拍题等）直接交给 AI 推断：只增推断两栏，不动批改错因 errorReason。
      if (!source || !source.reportId || !source.frameId) {
        await this.runInferenceFor(entry, result)
        continue
      }
      const lookup = await this.lookupReason(
        {
          childId: entry.childId,
          reportId: source.reportId,
          frameId: source.frameId,
          sourceRevision: source.revision,
          frameItemLabel: source.frameItemLabel,
        },
        traceId,
      )
      // 批改侧拿不到错因（判对/订正过，或判错却没给理由）时不再永远留空：
      // 有作答和原图就交给 AI 推断（2026-12-08 拍板 A）。改判/查不到的仍按原口径跳过。
      if (lookup.kind === 'skip') {
        if (lookup.reason === 'notWrong' || lookup.reason === 'noReason') {
          await this.runInferenceFor(entry, result)
          continue
        }
        result.skipped[lookup.reason] += 1
        continue
      }
      const outcome = await this.fillErrorReason(entry.id, entry.childId, source.frameItemLabel, lookup.errorReason)
      if (!outcome.filled) {
        continue
      }
      result.filled += 1
      // 索引当场重建一次：失败的留给 worker 轮询兜底。都丢给轮询的话，回填会在队列里
      // 压上成百上千个任务（每 3 秒只消化 5 个），新收错题的建索引得排在后面等。
      if (outcome.requeuedJobId) {
        await this.indexWorker.process(outcome.requeuedJobId)
      }
    }

    logger.info('[mistake] error reason backfill', result)
    return result
  }

  /**
   * 给错因推断排任务并当场跑一次；排不了（缺图/缺作答/结果已收口）时只记账。
   * 当场跑与批改来源补错因同一节奏：失败的留给 worker 退避重试，不等下一轮回填。
   */
  private async runInferenceFor(
    entry: { id: string; childId: string; studentAnswer: string; imageStorageKey: string | null },
    result: ErrorReasonBackfillResult,
  ): Promise<void> {
    const plan = await this.planInference(entry)
    if (plan !== 'schedule') {
      result.skipped[plan] += 1
      return
    }
    result.scheduledForInference += 1
    await this.inference.process(entry.id)
  }

  /**
   * 能不能给这条题排推断：缺图、缺作答就不排；已收口的不重排，
   * 重试耗尽的按运维补跑语义重新排队。只登记不执行。
   */
  private async planInference(entry: {
    id: string
    childId: string
    studentAnswer: string
    imageStorageKey: string | null
  }): Promise<InferencePlan> {
    if (!entry.imageStorageKey) {
      return 'noImage'
    }
    // 没有作答的题推断出来就是编的，宁可留空走降级文案。
    if (entry.studentAnswer.trim() === '') {
      return 'noAnswer'
    }
    const job = await this.prisma.mistakeInferenceJob.findUnique({
      where: { mistakeId: entry.id },
      select: { status: true },
    })
    // 已完成、已清除、已判定不适用的不再重排；重试耗尽的重新排队（运维补跑语义）。
    if (job && ['READY', 'CLEARED', 'SKIPPED'].includes(job.status)) {
      return 'alreadyInferred'
    }
    if (job?.status === 'FAILED') {
      await this.prisma.mistakeInferenceJob.update({
        where: { mistakeId: entry.id },
        data: { status: 'PENDING', attempts: 0, errorCode: null, nextAt: null, claimedAt: null, claimOwner: null },
      })
      return 'schedule'
    }
    await this.prisma.mistakeInferenceJob.upsert({
      where: { mistakeId: entry.id },
      create: { mistakeId: entry.id, childId: entry.childId, status: 'PENDING' },
      update: {},
    })
    return 'schedule'
  }

  /** 一次来源回查：版本一致才认，拆收条目只认自己那一小题的判定理由。 */
  private async lookupReason(source: BackfillSource, traceId: string): Promise<ReasonLookup> {
    let snapshot: GradingFrameSnapshot | null
    try {
      snapshot = await this.grading.fetchFrame(source.childId, source.reportId, source.frameId, traceId)
    } catch (error) {
      // 上游不可用不算失败：跳过这题，下次重跑还能补。
      logger.warn('[mistake] error reason backfill: 批改侧不可用', error)
      return { kind: 'skip', reason: 'sourceUnavailable' }
    }
    // 404 也记在同一项：重跑后数字不变，说明批改侧的这份报告确实已经不在。
    if (!snapshot) {
      return { kind: 'skip', reason: 'sourceUnavailable' }
    }
    if (snapshot.revision !== source.sourceRevision) {
      return { kind: 'skip', reason: 'revisionMismatch' }
    }
    if (source.frameItemLabel) {
      return this.reasonOfItem(snapshot, source.frameItemLabel)
    }
    if (snapshot.result !== 'WRONG') {
      return { kind: 'skip', reason: 'notWrong' }
    }
    const errorReason = snapshot.errorReason?.trim()
    return errorReason ? { kind: 'fill', errorReason } : { kind: 'skip', reason: 'noReason' }
  }

  /** 拆收条目对应小题的 detail 就是「这一小题为什么错」，与收录时口径一致。 */
  private reasonOfItem(snapshot: GradingFrameSnapshot, frameItemLabel: string): ReasonLookup {
    const item = (snapshot.explanationItems ?? []).find(
      (candidate: ExplanationItemSnapshot) => candidate.label === frameItemLabel,
    )
    if (!item || item.verdict !== 'WRONG') {
      return { kind: 'skip', reason: 'notWrong' }
    }
    const detail = item.detail?.trim()
    return detail ? { kind: 'fill', errorReason: detail } : { kind: 'skip', reason: 'noReason' }
  }

  /**
   * 条件更新兜住并发：期间别的流程已经补过错因就不覆盖。
   * 补错因与索引打回在同一事务，不会出现「错因补了、检索里仍是旧内容」的半截状态。
   */
  private async fillErrorReason(
    entryId: string,
    childId: string,
    frameItemLabel: string,
    errorReason: string,
  ): Promise<FillOutcome> {
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.mistakeEntry.updateMany({
        where: { id: entryId, errorReason: null },
        data: {
          errorReason,
          // 存量拆收条目的 explanation 当年存的就是这段小题 detail（拿判定理由冒充讲解）；
          // 只填不挪的话，详情页会把同一段话在「这一步哪里错了」和「解题思路」各显示一遍。
          ...(frameItemLabel ? { explanation: '' } : {}),
        },
      })
      if (updated.count !== 1) {
        return { filled: false }
      }
      const requeuedJobId = await this.index.requeueForContentChange(tx, entryId, childId)
      return { filled: true, requeuedJobId }
    })
  }
}
