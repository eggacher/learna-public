/**
 * 知识点节点读写：骨架树按 path 幂等入库，分类结果只允许挂到已有节点（D2 拍板）。
 * 不认识的知识点返回 null，由收录流程按「分类失败」处理，不临时造节点。
 */
import { Injectable } from '@nestjs/common'
import type { KnowledgePointView } from '@learna/contracts'
import { newId } from '@server/http'
import { PrismaService } from '../prisma/prisma.module'
import { KNOWLEDGE_POINT_SKELETON, knowledgePointPath } from './knowledge-point-skeleton'
import type { Classification } from './classification.port'

@Injectable()
export class KnowledgePointsService {
  constructor(private readonly prisma: PrismaService) {}

  /** 启动时把骨架树同步进库：已存在的按 path 保留（不覆盖 version），缺失的补建。 */
  async syncSkeleton(): Promise<void> {
    for (const node of KNOWLEDGE_POINT_SKELETON) {
      const path = knowledgePointPath(node)
      const existing = await this.prisma.knowledgePoint.findUnique({ where: { path }, select: { id: true } })
      if (existing) continue
      await this.prisma.knowledgePoint.create({
        data: {
          id: newId(),
          subject: node.subject,
          category: node.category,
          topic: node.topic,
          label: node.label,
          path,
          gradeBands: node.gradeBands.join(','),
        },
      })
    }
  }

  /** 把分类结果落到已有节点；节点不存在（模型自造）视为分类失败。 */
  async resolve(classification: Classification): Promise<KnowledgePointView | null> {
    const path = knowledgePointPath(classification)
    const node = await this.prisma.knowledgePoint.findUnique({ where: { path } })
    if (!node) return null
    return toKnowledgePointView(node)
  }

  async findById(knowledgePointId: string): Promise<KnowledgePointView | null> {
    const node = await this.prisma.knowledgePoint.findUnique({ where: { id: knowledgePointId } })
    return node ? toKnowledgePointView(node) : null
  }

  async findManyByIds(ids: string[]): Promise<Map<string, KnowledgePointView>> {
    if (ids.length === 0) return new Map()
    const nodes = await this.prisma.knowledgePoint.findMany({ where: { id: { in: ids } } })
    return new Map(nodes.map((node) => [node.id, toKnowledgePointView(node)]))
  }
}

function toKnowledgePointView(node: {
  id: string
  subject: string
  category: string
  topic: string
  label: string
  path: string
  gradeBands: string
  version: number
}): KnowledgePointView {
  return {
    knowledgePointId: node.id,
    subject: node.subject as KnowledgePointView['subject'],
    category: node.category,
    topic: node.topic,
    label: node.label,
    path: node.path,
    gradeBands: node.gradeBands
      .split(',')
      .filter(Boolean) as KnowledgePointView['gradeBands'],
    version: node.version,
  }
}
