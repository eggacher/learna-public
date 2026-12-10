/**
 * 学情投影：把 review/mistake 的事件落成样本与错题记录，再按受影响的
 * （孩子, 知识点）重算分档（DDD §4.7 不变量）。
 *
 * 四条纪律：
 * 1. 重算必须串行：事件消费是并发的（总线 prefetch 10），两个作答同时到达时，
 *    各自的「读样本 → 重算」都看不到对方未提交的插入，会各自算出偏小的样本数。
 *    因此重算前用 `SELECT ... FOR UPDATE` 锁住该投影行，把同一知识点的重算排成队列。
 * 2. 样本 state 的终态不可逆：INVALIDATED（作废/移出）永不回到 ACTIVE，
 *    迟到的 completed 事件因此不会把已作废的样本复活（作答事件没有 version 字段）。
 * 3. 事件幂等靠主键：样本主键就是 attemptId，错题记录主键就是 mistakeId。
 * 4. 只更新 payload 的**主要复习知识点**（AC-063），不按错题的其他标签批量扩散。
 */
import { Injectable } from '@nestjs/common'
import type { ReviewAttemptSnapshotRow } from '@learna/contracts'
import type { MistakeTruthRow } from './truth.client'
import type {
  KnowledgePointView,
  MistakeCollectedPayload,
  MistakeClassificationCorrectedPayload,
  MistakeRestoredPayload,
  MistakeSourceEligibilityChangedPayload,
  ReviewAttemptCompletedPayload,
  ReviewAttemptInvalidatedPayload,
  ReviewScheduleCancelledPayload,
  ReviewScheduleCreatedPayload,
} from '@learna/contracts'
import { PrismaService } from '../prisma/prisma.module'
import type { Prisma } from '../generated/client'
import { calculateMastery } from './mastery-calculator'

@Injectable()
export class ProjectionService {
  constructor(private readonly prisma: PrismaService) {}

  /** 撤销错误知识点的归属，保留作答样本及其正确与否、时间和状态。 */
  async onClassificationCorrected(payload: MistakeClassificationCorrectedPayload): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${payload.childId}), hashtext(${payload.mistakeId}))`
      await tx.classificationCorrection.upsert({ where: { id: payload.correctionId }, update: {}, create: {
        id: payload.correctionId, childId: payload.childId, mistakeId: payload.mistakeId,
        previousKnowledgePointId: payload.previousKnowledgePointId, correctedAt: new Date(payload.correctedAt), version: payload.version,
      } })
      await this.lockMasteryRow(tx, payload.childId, payload.previousKnowledgePointId)
      await tx.mistakeRecord.updateMany({
        where: { childId: payload.childId, mistakeId: payload.mistakeId, knowledgePointId: payload.previousKnowledgePointId },
        data: { knowledgePointId: null },
      })
      await tx.masterySample.updateMany({
        where: { childId: payload.childId, mistakeId: payload.mistakeId,
          knowledgePointId: payload.previousKnowledgePointId, attemptedAt: { lte: new Date(payload.correctedAt) } },
        data: { knowledgePointId: null },
      })
      await this.recalculateExisting(tx, payload.childId, payload.previousKnowledgePointId, null)
    })
  }

  /** 孩子档案：周报生成要遍历「有哪些孩子」。 */
  async onChildProfileCreated(childId: string, gradeLevel: string | null): Promise<void> {
    await this.prisma.childRegistry.upsert({
      where: { childId },
      create: { childId, gradeLevel },
      update: { gradeLevel },
    })
  }

  /**
   * 新调度 → 建立知识点投影（数据不足、0 样本）。
   * 知识点为空的调度（还没分类/认不出）不建投影：宁可什么都不显示，也不建没有名字的空壳。
   */
  async onScheduleCreated(payload: ReviewScheduleCreatedPayload): Promise<void> {
    if (!payload.knowledgePoint) return
    const { childId, knowledgePoint } = payload
    await this.prisma.$transaction(async (tx) => {
      const created = await this.ensureMasteryRow(tx, childId, knowledgePoint)
      // 已有投影说明这个知识点早就开始统计了：不要用「数据不足」把算好的分档打回去
      if (!created) return
      await this.lockMasteryRow(tx, childId, knowledgePoint.knowledgePointId)
    })
  }

  /**
   * 有效作答 → 追加/更新样本 → 重算。
   * 用过提示的作答同样落样本（周报要数「这周用了几次提示」），但重算时被排除（AC-062）。
   */
  async onAttemptCompleted(payload: ReviewAttemptCompletedPayload): Promise<void> {
    const { attemptId, childId, scheduleId, mistakeId, result, hintUsed, attemptedAt, knowledgePoint } =
      payload

    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${childId}), hashtext(${mistakeId}))`
      const invalidated = knowledgePoint ? await tx.classificationCorrection.findFirst({ where: {
        childId, mistakeId, previousKnowledgePointId: knowledgePoint.knowledgePointId,
        correctedAt: { gte: new Date(payload.attemptCreatedAt ?? attemptedAt) },
      }, select: { id: true } }) : null
      const effectiveKnowledgePoint = invalidated ? null : knowledgePoint
      const existing = await tx.masterySample.findUnique({ where: { id: attemptId } })
      // 已作废的样本是终态：迟到的 completed 事件不改它的 state，也不必重算
      if (existing && existing.state !== 'ACTIVE') return

      await tx.masterySample.upsert({
        where: { id: attemptId },
        create: {
          id: attemptId,
          childId,
          knowledgePointId: effectiveKnowledgePoint?.knowledgePointId ?? null,
          scheduleId,
          mistakeId,
          correct: result === 'CORRECT',
          hintUsed,
          attemptedAt: new Date(attemptedAt),
          state: 'ACTIVE',
        },
        update: {
          // 重放只刷新同一次作答的内容，不动 state（上面已保证只剩 ACTIVE）
          correct: result === 'CORRECT',
          hintUsed,
          attemptedAt: new Date(attemptedAt),
        },
      })

      if (effectiveKnowledgePoint) {
        await this.recalculate(tx, childId, effectiveKnowledgePoint)
      }
    })
  }

  /** 作答作废（判定更正 / 题目本身有误）→ 样本置 INVALIDATED → 重算。 */
  async onAttemptInvalidated(payload: ReviewAttemptInvalidatedPayload): Promise<void> {
    const { attemptId, childId, knowledgePoint } = payload
    await this.prisma.$transaction(async (tx) => {
      const sample = await tx.masterySample.findUnique({ where: { id: attemptId } })
      if (!sample) return
      if (sample.state !== 'INVALIDATED') {
        await tx.masterySample.update({ where: { id: attemptId }, data: { state: 'INVALIDATED' } })
      }
      // 样本自带的知识点更可信：payload 可能因为原题未分类而为空
      await this.recalculateExisting(tx, childId, sample.knowledgePointId, knowledgePoint)
    })
  }

  /**
   * 改判移出导致调度取消 → 该调度下全部样本作废。
   * 先读出受影响的样本再作废：否则 updateMany 之后不知道该重算哪些知识点。
   */
  async onScheduleCancelled(payload: ReviewScheduleCancelledPayload): Promise<void> {
    const { scheduleId, childId } = payload
    await this.prisma.$transaction(async (tx) => {
      const samples = await tx.masterySample.findMany({ where: { childId, scheduleId } })
      if (samples.length === 0) return
      await tx.masterySample.updateMany({
        where: { childId, scheduleId, state: { not: 'INVALIDATED' } },
        data: { state: 'INVALIDATED' },
      })
      for (const knowledgePointId of knowledgePointIdsOf(samples)) {
        await this.recalculateExisting(tx, childId, knowledgePointId, null)
      }
    })
  }

  /**
   * 重度情绪信号（S8 → S7）：只落「发生过」与时刻，**不存消息原文**（PRD 4.6）。
   * 幂等靠主键 messageId：至少一次投递不会重复计数。
   */
  async onSevereEmotionDetected(payload: {
    messageId: string
    childId: string
    sessionId: string
    detectedAt: string
  }): Promise<void> {
    await this.prisma.severeEmotionAlert.upsert({
      where: { messageId: payload.messageId },
      create: {
        messageId: payload.messageId,
        childId: payload.childId,
        sessionId: payload.sessionId,
        detectedAt: new Date(payload.detectedAt),
      },
      update: {},
    })
  }

  /**
   * 错题收录：只落证据记录，**不建掌握度**（拍板 #7）。
   * 学情里「已收录错题数」在查询时由这些记录现算，所以不需要在这里重算投影，
   * 也不存在「计数列过期」的问题（事件重放与对账都不会让数字漂移）。
   */
  async onMistakeCollected(payload: MistakeCollectedPayload): Promise<void> {
    const { mistakeId, childId, collectedAt, knowledgePoint } = payload
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${childId}), hashtext(${mistakeId}))`
      const newerCorrection = await tx.classificationCorrection.findFirst({ where: {
        childId, mistakeId, version: { gte: payload.version },
      }, select: { id: true } })
      if (newerCorrection) return
      await tx.mistakeRecord.upsert({
      where: { mistakeId },
      create: {
        mistakeId,
        childId,
        knowledgePointId: knowledgePoint?.knowledgePointId ?? null,
        collectedAt: new Date(collectedAt),
      },
      update: {
        // 恢复后再收录：清掉移出时间，重新算「仍在册」
        knowledgePointId: knowledgePoint?.knowledgePointId ?? null,
        collectedAt: new Date(collectedAt),
        removedAt: null,
      },
      })
    })
  }

  /**
   * 改判移出：只记移出时间（周报按它落窗、收录数按它排除）。
   * 样本作废以 review 的取消事件为准（D1 链路纪律），这里不碰样本。
   */
  async onRemovedByOverturning(childId: string, mistakeId: string, removedAt: Date): Promise<void> {
    await this.prisma.mistakeRecord.updateMany({
      where: { mistakeId, childId },
      data: { removedAt },
    })
  }

  /**
   * 申诉暂停/恢复：暂停期间该错题的历史样本临时剔除（拍板 #6），复核后恢复。
   * 只动 EXCLUDED ↔ ACTIVE：INVALIDATED 是终态，不会被「恢复」拉回来。
   */
  async onEligibilityChanged(payload: MistakeSourceEligibilityChangedPayload): Promise<void> {
    const { childId, mistakeId, mistakeEligibility } = payload
    const suspended = mistakeEligibility === 'SUSPENDED'
    await this.prisma.$transaction(async (tx) => {
      const samples = await tx.masterySample.findMany({ where: { childId, mistakeId } })
      if (samples.length === 0) return

      await tx.masterySample.updateMany({
        where: { childId, mistakeId, state: suspended ? 'ACTIVE' : 'EXCLUDED' },
        data: { state: suspended ? 'EXCLUDED' : 'ACTIVE' },
      })

      for (const knowledgePointId of knowledgePointIdsOf(samples)) {
        await this.recalculateExisting(tx, childId, knowledgePointId, null)
      }
    })
  }

  /** 错题恢复（移出后重新确认收录）：清移出时间，恢复被暂停的样本（不碰终态）。 */
  async onRestored(payload: MistakeRestoredPayload): Promise<void> {
    const { childId, mistakeId } = payload
    await this.prisma.$transaction(async (tx) => {
      await tx.mistakeRecord.updateMany({ where: { mistakeId, childId }, data: { removedAt: null } })

      const samples = await tx.masterySample.findMany({ where: { childId, mistakeId, state: 'EXCLUDED' } })
      if (samples.length === 0) return
      await tx.masterySample.updateMany({
        where: { childId, mistakeId, state: 'EXCLUDED' },
        data: { state: 'ACTIVE' },
      })
      for (const knowledgePointId of knowledgePointIdsOf(samples)) {
        await this.recalculateExisting(tx, childId, knowledgePointId, null)
      }
    })
  }

  /**
   * 历史回补对账：以 review/mistake 的现行状态为准，把本地投影收敛到同一事实。
   *
   * 三类偏差（与 S6 对账同一纪律：只收敛到事实，不推测中间发生过什么）：
   *  1. 上游有、本地缺样本（作答事件丢了）→ 补建；
   *  2. 上游已作废或错题已移出 → INVALIDATED；
   *  3. 上游申诉暂停 → EXCLUDED。
   * **INVALIDATED 是终态，对账永不复活它**——否则一次迟到的回补就能推翻改判结论。
   */
  async reconcile(
    childId: string,
    attempts: ReviewAttemptSnapshotRow[],
    mistakes: MistakeTruthRow[],
  ): Promise<ReconcileOutcome> {
    const outcome: ReconcileOutcome = { samplesCreated: 0, samplesInvalidated: 0, samplesExcluded: 0, samplesRestored: 0, mistakeRecords: 0, knowledgePoints: 0 }
    const eligibility = new Map(mistakes.map((mistake) => [mistake.mistakeId, mistake.eligibility]))
    const touched = new Map<string, KnowledgePointView | null>()

    await this.prisma.$transaction(async (tx) => {
      // 1) 错题记录：清单里有的恢复在册，清单里没有的（已改判移出）标移出时间
      for (const mistake of mistakes) {
        await tx.mistakeRecord.upsert({
          where: { mistakeId: mistake.mistakeId },
          create: {
            mistakeId: mistake.mistakeId,
            childId,
            knowledgePointId: mistake.knowledgePoint?.knowledgePointId ?? null,
            collectedAt: new Date(mistake.collectedAt),
            removedAt: null,
          },
          update: { knowledgePointId: mistake.knowledgePoint?.knowledgePointId ?? null, removedAt: null },
        })
        outcome.mistakeRecords += 1
      }
      // 移出时间只能取「现在」：事件丢了就没有真实时刻可依，但这个时间只影响
      // 「是否仍在册」的判断（周报不追溯生成），不会写进已有周报快照。
      const removed = await tx.mistakeRecord.updateMany({
        where: { childId, removedAt: null, ...(mistakes.length > 0 ? { mistakeId: { notIn: mistakes.map((row) => row.mistakeId) } } : {}) },
        data: { removedAt: new Date() },
      })
      outcome.mistakeRecords += removed.count

      // 2) 样本：只认明确对错的作答（UNDETERMINED 与提示样本不进样本表？提示样本要留，按事件同款处理）
      for (const attempt of attempts) {
        if (attempt.result !== 'CORRECT' && attempt.result !== 'WRONG') continue

        const knowledgePointId = attempt.knowledgePoint?.knowledgePointId ?? null
        const desired = desiredStateOf(attempt, eligibility)
        const existing = await tx.masterySample.findUnique({ where: { id: attempt.attemptId } })

        if (existing && existing.state === 'INVALIDATED') {
          // 终态：无论上游现在说什么都不动（AC-024/AC-053 的不可逆性）
          if (knowledgePointId) touched.set(knowledgePointId, attempt.knowledgePoint)
          else if (existing.knowledgePointId) touched.set(existing.knowledgePointId, null)
          continue
        }

        if (!existing) {
          await tx.masterySample.create({
            data: {
              id: attempt.attemptId,
              childId,
              knowledgePointId,
              // 举一反三没有调度：与事件同款用空串占位（列非空，且「无调度」本身有意义）
              scheduleId: attempt.scheduleId ?? '',
              mistakeId: attempt.mistakeId,
              correct: attempt.result === 'CORRECT',
              hintUsed: attempt.hintUsed,
              attemptedAt: new Date(attempt.attemptedAt),
              state: desired,
            },
          })
          outcome.samplesCreated += 1
        } else if (existing.state !== desired || existing.knowledgePointId !== knowledgePointId) {
          await tx.masterySample.update({ where: { id: attempt.attemptId }, data: { state: desired, knowledgePointId } })
          if (existing.state !== desired) {
            if (desired === 'INVALIDATED') outcome.samplesInvalidated += 1
            else if (desired === 'EXCLUDED') outcome.samplesExcluded += 1
            else outcome.samplesRestored += 1
          }
        }

        if (existing?.knowledgePointId && existing.knowledgePointId !== knowledgePointId) {
          touched.set(existing.knowledgePointId, null)
        }
        if (knowledgePointId) touched.set(knowledgePointId, attempt.knowledgePoint)
      }

      // 3) 重算所有受影响知识点（锁行 + 按全部有效样本重算，天然与事件顺序无关）
      for (const [knowledgePointId, knowledgePoint] of touched) {
        await this.recalculateExisting(tx, childId, knowledgePointId, knowledgePoint)
        outcome.knowledgePoints += 1
      }
    })

    return outcome
  }

  /**
   * 建投影：只在缺失时创建。返回是否真的新建（新建才需要重算，已有行的分档由重算负责）。
   */
  private async ensureMasteryRow(
    tx: Prisma.TransactionClient,
    childId: string,
    knowledgePoint: KnowledgePointView,
  ): Promise<boolean> {
    // 用 INSERT ... ON CONFLICT DO NOTHING 而不是「先查再建」：并发作答时两个事务
    // 都查不到未提交的行，会双双去 create 并撞唯一键——一个报错、事件白丢。
    const inserted = await tx.$executeRaw`
      INSERT INTO insight."KnowledgePointMastery"
        ("childId", "knowledgePointId", "subject", "category", "topic", "label", "level", "sampleCount")
      VALUES (${childId}, ${knowledgePoint.knowledgePointId}, ${knowledgePoint.subject},
              ${knowledgePoint.category}, ${knowledgePoint.topic}, ${knowledgePoint.label},
              'INSUFFICIENT_DATA', 0)
      ON CONFLICT ("childId", "knowledgePointId") DO NOTHING
    `
    if (inserted > 0) return true

    // 已存在：只跟着上游改名/挪层级，分档与样本数由重算负责
    await tx.knowledgePointMastery.update({
      where: { childId_knowledgePointId: { childId, knowledgePointId: knowledgePoint.knowledgePointId } },
      data: {
        subject: knowledgePoint.subject,
        category: knowledgePoint.category,
        topic: knowledgePoint.topic,
        label: knowledgePoint.label,
      },
    })
    return false
  }

  /**
   * 锁住投影行，把同一知识点的重算串行化。
   * 为什么必须锁：并发的两次作答各自插入样本后重算，都读不到对方未提交的插入，
   * 会各自算出偏小的样本数——表现为「明明答了 3 次却一直显示数据不足」。
   */
  private async lockMasteryRow(
    tx: Prisma.TransactionClient,
    childId: string,
    knowledgePointId: string,
  ): Promise<boolean> {
    const rows = await tx.$queryRaw<{ locked: number }[]>`
      SELECT 1 AS locked
      FROM insight."KnowledgePointMastery"
      WHERE "childId" = ${childId} AND "knowledgePointId" = ${knowledgePointId}
      FOR UPDATE
    `
    return rows.length > 0
  }

  /**
   * 已知知识点 id 的重算入口：投影行不存在就跳过。
   * 没有值拷贝（subject/label）时绝不建行——那会造出没有名字的空壳（拍板 #7 同源理由）。
   */
  private async recalculateExisting(
    tx: Prisma.TransactionClient,
    childId: string,
    knowledgePointId: string | null,
    knowledgePoint: KnowledgePointView | null,
  ): Promise<void> {
    if (!knowledgePointId) return
    if (knowledgePoint && knowledgePointId === knowledgePoint.knowledgePointId) {
      await this.recalculate(tx, childId, knowledgePoint)
      return
    }
    const locked = await this.lockMasteryRow(tx, childId, knowledgePointId)
    if (!locked) return
    await this.recalculateLocked(tx, childId, knowledgePointId)
  }

  /** 有值拷贝时的重算入口：缺行就建行，再锁再算。 */
  private async recalculate(
    tx: Prisma.TransactionClient,
    childId: string,
    knowledgePoint: KnowledgePointView,
  ): Promise<void> {
    await this.ensureMasteryRow(tx, childId, knowledgePoint)
    await this.lockMasteryRow(tx, childId, knowledgePoint.knowledgePointId)
    await this.recalculateLocked(tx, childId, knowledgePoint.knowledgePointId)
  }

  /**
   * 重算分档：读该知识点全部有效样本（排除提示样本与暂停样本），
   * 交给纯函数取最近 5 次窗口。调用前必须已经锁住该投影行（串行化重算）。
   */
  private async recalculateLocked(
    tx: Prisma.TransactionClient,
    childId: string,
    knowledgePointId: string,
  ): Promise<void> {
    const samples = await tx.masterySample.findMany({
      where: { childId, knowledgePointId, state: 'ACTIVE', hintUsed: false },
      // 时间相同时用 id 兜底：否则同毫秒作答的窗口顺序不稳定，分档会抖动
      orderBy: [{ attemptedAt: 'desc' }, { id: 'desc' }],
      take: 5,
    })
    const verdict = calculateMastery(samples)
    await tx.knowledgePointMastery.update({
      where: { childId_knowledgePointId: { childId, knowledgePointId } },
      data: {
        level: verdict.level,
        recentAccuracy: verdict.recentAccuracy,
        sampleCount: verdict.sampleCount,
        lastRecalculatedAt: new Date(),
      },
    })
  }
}

/** 对账结果：数字便于断言与排障（不暴露给 App）。 */
export interface ReconcileOutcome {
  samplesCreated: number
  samplesInvalidated: number
  samplesExcluded: number
  samplesRestored: number
  mistakeRecords: number
  knowledgePoints: number
}

/**
 * 对账时该样本应处于什么状态。优先级就是「谁也推翻不了谁」的顺序：
 * 已作废 > 错题已移出 > 申诉暂停 > 正常有效。
 */
function desiredStateOf(
  attempt: ReviewAttemptSnapshotRow,
  eligibility: Map<string, MistakeTruthRow['eligibility']>,
): 'ACTIVE' | 'EXCLUDED' | 'INVALIDATED' {
  if (attempt.invalidated) return 'INVALIDATED'
  // 清单里没有 = 已改判移出（清单只含在册错题），其调度会被取消，样本随之作废
  const current = eligibility.get(attempt.mistakeId)
  if (!current) return 'INVALIDATED'
  if (current === 'SUSPENDED') return 'EXCLUDED'
  return 'ACTIVE'
}

/** 样本里出现过的知识点 id（去重）：重算按知识点逐个进行。 */
function knowledgePointIdsOf(samples: { knowledgePointId: string | null }[]): string[] {
  return [...new Set(samples.map((sample) => sample.knowledgePointId).filter((id): id is string => Boolean(id)))]
}
