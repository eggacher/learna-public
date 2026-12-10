/**
 * 周报生成（PRD 6.4、AC-033、拍板 #2/#3）：每周一 06:00 为每个有学习记录的孩子生成「月无忘」。
 *
 * 三条纪律：
 * 1. 快照不回改：已 PUBLISHED 的周报就是那周的结论，之后改判只影响学情与后续周报。
 * 2. 读不到上游就失败：任务统计取不到时宁可重试 3 次后落 FAILED，也不写一份「0 个任务」的假报告
 *    （读服务故障与「数据不足」是两件事）。
 * 3. 上周没有任何学习记录就跳过：没有记录的周不该产出一份全是 0 的报告。
 */
import { Inject, Injectable } from '@nestjs/common'
import { logger, loggableMessageOf } from '@server/log'
import { EVENT_TYPES, type WeeklyReportView } from '@learna/contracts'
import { EVENT_BUS, EventBus, makeEnvelope } from '@server/bus'
import { newId } from '@server/http'
import { SCHEDULER, Scheduler } from '@server/scheduler'
import { PrismaService } from '../prisma/prisma.module'
import type { Prisma } from '../generated/client'
import { TaskClient } from './task.client'
import { dateOfDay, previousWeekStart, weekRangeOf, weekWindowOf } from './week'

/** 生成失败的重试次数（拍板 #2）：仍然是失败就落 FAILED，等 internal 补生成。 */
const MAX_ATTEMPTS = 3

/** 周报里挑几个薄弱点：太多家长看不过来，太少失去线索意义。 */
const MAX_WEAK_POINTS = 5

/** 快照内容（WeeklyReportView 去掉定位字段）：落库后原样回放，不回改。 */
export type WeeklyReportSnapshot = Omit<
  WeeklyReportView,
  'reportId' | 'childId' | 'weekRange' | 'generatedAt'
>

export type GenerationOutcome = 'PUBLISHED' | 'SKIPPED' | 'FAILED'

@Injectable()
export class WeeklyReportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly taskClient: TaskClient,
    @Inject(EVENT_BUS) private readonly bus: EventBus,
    @Inject(SCHEDULER) private readonly scheduler: Scheduler,
  ) {}

  /** 周一 06:00（Asia/Shanghai）生成上一周；单副本语义见 @server/scheduler。 */
  register(): void {
    this.scheduler.register({
      name: 'insight-weekly-report',
      cronTime: '0 6 * * 1',
      handler: async () => {
        await this.runForPreviousWeek()
      },
    })
  }

  /** 生成「上一周」的周报：遍历档案里的孩子，逐个生成。 */
  async runForPreviousWeek(now: Date = new Date()): Promise<Record<GenerationOutcome, number>> {
    const children = await this.prisma.childRegistry.findMany({ select: { childId: true } })
    return this.runForChildren(
      children.map((child) => child.childId),
      new Date(now),
    )
  }

  /**
   * 对指定孩子集合跑一次生成；childId 只给测试与人工补跑用，
   * 不带就等于「全库每个孩子」，别拿它去跑别人家孩子（S6 踩过同类坑）。
   */
  async runForChildren(childIds: string[] | undefined, now: Date = new Date()): Promise<Record<GenerationOutcome, number>> {
    const weekStart = previousWeekStart(now)
    const targets =
      childIds ??
      (await this.prisma.childRegistry.findMany({ select: { childId: true } })).map((child) => child.childId)

    const summary: Record<GenerationOutcome, number> = { PUBLISHED: 0, SKIPPED: 0, FAILED: 0 }
    for (const childId of targets) {
      const outcome = await this.generateForChild(childId, weekStart)
      summary[outcome] += 1
    }
    return summary
  }

  /** 单个孩子单周：已发布就跳过（快照不回改），否则最多试 3 次。 */
  async generateForChild(childId: string, weekStart: string): Promise<GenerationOutcome> {
    const existing = await this.prisma.weeklyReport.findUnique({
      where: { childId_weekStart: { childId, weekStart: dateOfDay(weekStart) } },
    })
    if (existing?.status === 'PUBLISHED') return 'SKIPPED'

    let lastError: unknown = null
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
      try {
        // 汇总放在重试里：最可能失败的就是这次上游读取（task 周统计），
        // 放在循环外面等于「一失败就整次放弃」，重试形同虚设。
        const snapshot = await this.computeSnapshot(childId, weekStart)
        // 上周没有任何学习记录：不生成（PRD「有学习记录」前提），也不留空报告
        if (!snapshot) return 'SKIPPED'

        await this.persist(childId, weekStart, snapshot, attempt)
        await this.publishGenerated(childId, weekStart, snapshot)
        return 'PUBLISHED'
      } catch (error) {
        lastError = error
        logger.error(`[insight] 周报生成失败（第 ${attempt} 次）child=${childId} week=${weekStart}`, error)
      }
    }

    await this.markFailed(childId, weekStart, lastError)
    return 'FAILED'
  }

  /**
   * 补生成（拍板 #2）：覆盖 FAILED / PENDING，已 PUBLISHED 的一律不动（快照不回改）。
   * 供后台与对账使用，不对 App 开放。
   */
  async regenerate(weekStart: string, childId?: string): Promise<Record<GenerationOutcome, number>> {
    const targets = childId
      ? [childId]
      : (await this.prisma.childRegistry.findMany({ select: { childId: true } })).map((child) => child.childId)

    const summary: Record<GenerationOutcome, number> = { PUBLISHED: 0, SKIPPED: 0, FAILED: 0 }
    for (const target of targets) {
      summary[await this.generateForChild(target, weekStart)] += 1
    }
    return summary
  }

  /**
   * 汇总一周数据并拼装建议。返回 null 表示这一周没有任何学习记录（不该生成周报）。
   */
  private async computeSnapshot(childId: string, weekStart: string): Promise<WeeklyReportSnapshot | null> {
    const { start, end } = weekWindowOf(weekStart)
    const window = { gte: start, lt: end }

    const [taskWeekly, samples, collectedMistakes, removedMistakes, masteryRows, severeAlerts] = await Promise.all([
      this.taskClient.weeklySummary(childId, weekStart, newId()),
      this.prisma.masterySample.findMany({
        where: { childId, attemptedAt: window },
        select: { correct: true, hintUsed: true },
      }),
      this.prisma.mistakeRecord.count({ where: { childId, collectedAt: window } }),
      this.prisma.mistakeRecord.count({ where: { childId, removedAt: window } }),
      this.prisma.knowledgePointMastery.findMany({
        where: { childId, level: { in: ['NEEDS_IMPROVEMENT', 'CONSOLIDATING'] } },
        orderBy: [{ level: 'asc' }, { recentAccuracy: 'asc' }],
        take: MAX_WEAK_POINTS,
      }),
      // 本周出现过重度情绪/安全信号就提示一次；只看本周窗，不追溯更早的周
      this.prisma.severeEmotionAlert.count({ where: { childId, detectedAt: window } }),
    ])

    const taskCounts = taskWeekly.taskSummary
    const hasTaskActivity =
      taskCounts.onTimeCompleted + taskCounts.overdueCompleted + taskCounts.removed + taskCounts.incomplete > 0 ||
      taskWeekly.focusSeconds > 0 ||
      taskWeekly.dailyCheckInCount > 0

    // 一周既没做任务、也没复习、也没收录错题 → 不产出全 0 的空报告
    if (!hasTaskActivity && samples.length === 0 && collectedMistakes === 0) return null

    const weakPoints = masteryRows.map((row) => ({
      knowledgePoint: {
        knowledgePointId: row.knowledgePointId,
        subject: row.subject as WeeklyReportSnapshot['weakPoints'][number]['knowledgePoint']['subject'],
        category: row.category,
        topic: row.topic,
        label: row.label,
      },
      level: row.level as 'NEEDS_IMPROVEMENT' | 'CONSOLIDATING',
      // 进了 NEEDS_IMPROVEMENT/CONSOLIDATING 就一定有正确率（数据不足不会进这两档）
      recentAccuracy: row.recentAccuracy ?? 0,
      sampleCount: row.sampleCount,
    }))

    const snapshot: WeeklyReportSnapshot = {
      taskSummary: taskCounts,
      focusMinutes: Math.round(taskWeekly.focusSeconds / 60),
      dailyCheckInCount: taskWeekly.dailyCheckInCount,
      mistakeSummary: { collected: collectedMistakes, removedByOverturning: removedMistakes },
      reviewSummary: {
        attempted: samples.length,
        correct: samples.filter((sample) => sample.correct).length,
        hintUsed: samples.filter((sample) => sample.hintUsed).length,
      },
      weakPoints,
      suggestion: buildSuggestion(taskCounts, weakPoints),
      // S8 上线后补真值：本周出现过重度信号即提示（不引用原话，PRD 4.6）
      hasSevereEmotionAlert: severeAlerts > 0,
    }
    return snapshot
  }

  /** 落库并标记 PUBLISHED；childId+weekStart 唯一，重跑覆盖同一行。 */
  private async persist(
    childId: string,
    weekStart: string,
    snapshot: WeeklyReportSnapshot,
    attempts: number,
  ): Promise<void> {
    const weekStartDate = dateOfDay(weekStart)
    await this.prisma.weeklyReport.upsert({
      where: { childId_weekStart: { childId, weekStart: weekStartDate } },
      create: {
        reportId: newId(),
        childId,
        weekStart: weekStartDate,
        weekEnd: dateOfDay(weekRangeOf(weekStart).weekEnd),
        status: 'PUBLISHED',
        snapshot: snapshot as unknown as Prisma.InputJsonValue,
        attempts,
        generatedAt: new Date(),
      },
      update: {
        status: 'PUBLISHED',
        snapshot: snapshot as unknown as Prisma.InputJsonValue,
        failureReason: null,
        attempts,
        generatedAt: new Date(),
      },
    })
  }

  /** 事务提交之后再发事件（D3）；发失败不回滚已生成的周报，补发由对账兜底。 */
  private async publishGenerated(
    childId: string,
    weekStart: string,
    snapshot: WeeklyReportSnapshot,
  ): Promise<void> {
    const row = await this.prisma.weeklyReport.findUnique({
      where: { childId_weekStart: { childId, weekStart: dateOfDay(weekStart) } },
      select: { reportId: true },
    })
    if (!row) return
    await this.bus.publish(
      makeEnvelope({
        eventType: EVENT_TYPES.insightWeeklyReportGenerated,
        actor: { type: 'SCHEDULER', id: 'insight-weekly-report' },
        traceId: newId(),
        childId,
        payload: {
          reportId: row.reportId,
          childId,
          weekRange: weekRangeOf(weekStart),
          hasSevereEmotionAlert: snapshot.hasSevereEmotionAlert,
          version: 1,
        },
      }),
    )
  }

  /** 重试用尽：落 FAILED 并记原因，等 internal 补生成（不再无限重试烧时间）。 */
  private async markFailed(childId: string, weekStart: string, error: unknown): Promise<void> {
    const weekStartDate = dateOfDay(weekStart)
    const reason = error instanceof Error ? loggableMessageOf(error) : String(error)
    logger.error(`[insight] 周报落 FAILED child=${childId} week=${weekStart}: ${reason}`)
    await this.prisma.weeklyReport.upsert({
      where: { childId_weekStart: { childId, weekStart: weekStartDate } },
      create: {
        reportId: newId(),
        childId,
        weekStart: weekStartDate,
        weekEnd: dateOfDay(weekRangeOf(weekStart).weekEnd),
        status: 'FAILED',
        failureReason: reason,
        attempts: MAX_ATTEMPTS,
      },
      update: { status: 'FAILED', failureReason: reason, attempts: MAX_ATTEMPTS },
    })
  }
}

/**
 * 下周建议（拍板 #3）：首版规则模板拼装，不调模型。
 * 只陈述有证据的事实与可执行的小建议，不做能力评价（AC-018 的证据边界）。
 */
function buildSuggestion(
  taskSummary: TaskWeeklySummaryView,
  weakPoints: WeeklyReportSnapshot['weakPoints'],
): string {
  const parts: string[] = []

  if (taskSummary.incomplete > 0) {
    parts.push(`有 ${taskSummary.incomplete} 个任务没在计划当天完成，下周可以把它们拆小一点、排在更早的时段。`)
  } else if (taskSummary.onTimeCompleted > 0) {
    parts.push(`有 ${taskSummary.onTimeCompleted} 个任务按计划完成，保持这样的节奏就好。`)
  }
  if (taskSummary.overdueCompleted > 0) {
    parts.push(`另有 ${taskSummary.overdueCompleted} 个任务是补做的，说明进度有点紧，可以适当减量。`)
  }
  if (weakPoints.length > 0) {
    const labels = weakPoints.slice(0, 3).map((point) => point.knowledgePoint.label).join('、')
    parts.push(`复习里「${labels}」的正确率偏低，下周每天抽 10 分钟把这几类题再过一遍。`)
  }
  if (parts.length === 0) {
    parts.push('这周记录不多，下周有任何复习或任务都可以继续记录，攒够证据后再看趋势。')
  }
  return parts.join('')
}

type TaskWeeklySummaryView = WeeklyReportSnapshot['taskSummary']
