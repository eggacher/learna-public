/**
 * 学情查询：只读投影，不在这里算分档（分档在写入时重算并落库）。
 * 返回形状遵守 D5：数据不足时**不带** recentAccuracy 字段，让前端没有占位数值可用。
 */
import { Injectable } from '@nestjs/common'
import type {
  KnowledgePointInsight,
  KnowledgePointInsightList,
  TutorInsightProjectionResponse,
} from '@learna/contracts'
import { PrismaService } from '../prisma/prisma.module'
import type { KnowledgePointMastery } from '../generated/client'

/** 展示顺序：能行动的排前面，数据不足垫底——家长打开页面先看到该做什么。 */
const LEVEL_ORDER: Record<string, number> = {
  NEEDS_IMPROVEMENT: 0,
  CONSOLIDATING: 1,
  STABLE: 2,
  INSUFFICIENT_DATA: 3,
}

@Injectable()
export class InsightsQueryService {
  constructor(private readonly prisma: PrismaService) {}

  async listKnowledgePoints(childId: string, subject?: string): Promise<KnowledgePointInsightList> {
    const rows = await this.prisma.knowledgePointMastery.findMany({
      where: { childId, ...(subject ? { subject } : {}) },
      orderBy: [{ subject: 'asc' }, { category: 'asc' }, { topic: 'asc' }, { label: 'asc' }],
    })
    // 「已收录错题数」按记录现算而不是存计数列：事件重放、对账、改判移出都不会让它漂移
    const collectedCounts = await this.countCollectedMistakes(childId)
    const items = rows
      .map((row) => toInsight(row, collectedCounts.get(row.knowledgePointId) ?? 0))
      .sort(
        (left, right) =>
          (LEVEL_ORDER[left.level] ?? 9) - (LEVEL_ORDER[right.level] ?? 9) ||
          left.label.localeCompare(right.label, 'zh-Hans-CN'),
      )
    return { items, generatedAt: new Date().toISOString() }
  }

  /**
   * 小书童的学情投影查询（S8 拍板 #8）：只给**有证据**的薄弱点。
   * 数据不足的不进 weakPoints（PRD 6.1 证据边界），但计数要如实给——
   * 小书童靠它说「还需要更多作答」，而不是拿别的数据顶替。
   */
  async tutorProjection(childId: string): Promise<TutorInsightProjectionResponse> {
    const rows = await this.prisma.knowledgePointMastery.findMany({
      where: { childId },
      orderBy: [{ subject: 'asc' }, { label: 'asc' }],
    })
    const weakPoints = rows
      .filter(
        (row): row is typeof row & { level: 'NEEDS_IMPROVEMENT' | 'CONSOLIDATING'; recentAccuracy: number } =>
          (row.level === 'NEEDS_IMPROVEMENT' || row.level === 'CONSOLIDATING') &&
          row.recentAccuracy !== null,
      )
      // 先说最该做的事：掌握度低的排前面，同级按正确率从低到高
      .sort((left, right) => LEVEL_ORDER[left.level]! - LEVEL_ORDER[right.level]! || left.recentAccuracy - right.recentAccuracy)
      // 提示词预算有限（拍板 #14）：只讲最突出的几条，不把整张学情表塞进去
      .slice(0, 10)
      .map((row) => ({
        knowledgePointId: row.knowledgePointId,
        subject: row.subject as TutorInsightProjectionResponse['weakPoints'][number]['subject'],
        label: row.label,
        level: row.level,
        recentAccuracy: row.recentAccuracy,
        sampleCount: row.sampleCount,
      }))

    return {
      weakPoints,
      totalKnowledgePoints: rows.length,
      insufficientDataCount: rows.filter((row) => row.level === 'INSUFFICIENT_DATA').length,
      generatedAt: new Date().toISOString(),
    }
  }

  /** 每个知识点「仍在册」的错题数：只作线索，不参与分档。 */  private async countCollectedMistakes(childId: string): Promise<Map<string, number>> {
    const groups = await this.prisma.mistakeRecord.groupBy({
      by: ['knowledgePointId'],
      where: { childId, removedAt: null, knowledgePointId: { not: null } },
      _count: { _all: true },
    })
    return new Map(
      groups
        .filter((group): group is typeof group & { knowledgePointId: string } => Boolean(group.knowledgePointId))
        .map((group) => [group.knowledgePointId, group._count._all]),
    )
  }
}

function toInsight(row: KnowledgePointMastery, collectedMistakeCount: number): KnowledgePointInsight {
  const base: KnowledgePointInsight = {
    knowledgePointId: row.knowledgePointId,
    subject: row.subject as KnowledgePointInsight['subject'],
    category: row.category,
    topic: row.topic,
    label: row.label,
    level: row.level as KnowledgePointInsight['level'],
    sampleCount: row.sampleCount,
    collectedMistakeCount,
  }
  // 关键：正确率缺失就不写这个字段，别让前端拿到 0 去画「掌握 0%」
  return row.recentAccuracy === null ? base : { ...base, recentAccuracy: row.recentAccuracy }
}
