/**
 * 举一反三（AC-019 已拍板）：错题详情「再练一道」出同题型练习。
 * 独立记录：不挂调度、不占每日上限、不推进 SM-2、不进学情样本——
 * 靠 scheduleId 为空区分，出题与判定复用同一条流水线。
 */
import { Injectable } from '@nestjs/common'
import type { MistakeSnapshotView } from '@learna/contracts'
import { ProblemError, newId } from '@server/http'
import { PrismaService } from '../prisma/prisma.module'
import { GenerationWorker } from './generation-worker.service'
import { MistakeSnapshotClient } from './mistake.client'

@Injectable()
export class PracticesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly snapshots: MistakeSnapshotClient,
    private readonly worker: GenerationWorker,
  ) {}

  async create(childId: string, body: unknown, idempotencyKey: string | undefined) {
    const requestKey = idempotencyKey?.trim()
    if (!requestKey) {
      throw new ProblemError(400, 'REVIEW_IDEMPOTENCY_KEY_REQUIRED', '需要提供 Idempotency-Key')
    }
    const mistakeId = parseMistakeId(body)
    const requestHash = Buffer.from(mistakeId).toString('base64url')

    const existing = await this.prisma.reviewAttempt.findFirst({ where: { childId, requestKey } })
    if (existing) {
      if (existing.requestHash !== requestHash) {
        throw new ProblemError(409, 'REVIEW_IDEMPOTENCY_CONFLICT', '同一幂等键的请求内容不一致')
      }
      await this.worker.kick(existing.id)
      return { practiceId: existing.id, status: existing.status }
    }

    // 原题快照是出题输入，也决定主要知识点；取不到就明确报错，不出一条无源之题。
    const snapshot = await this.snapshots.fetchSnapshot(childId, mistakeId, { requireAvailable: true })
    if (!snapshot || !isUsable(snapshot)) {
      throw new ProblemError(404, 'REVIEW_MISTAKE_NOT_FOUND', '这道错题不存在或已失效')
    }
    // 知识点只作为出题的辅助输入，不是前置条件（S30）：提示词能从原题分析出题型结构，
    // 待分类的错题也能出同款新题；掌握度统计按 knowledgePoint 为空跳过，不受影响。
    const practiceId = newId()
    try {
      await this.prisma.reviewAttempt.create({
        data: {
          id: practiceId,
          // 举一反三不挂调度：进度、上限、样本都不涉及
          scheduleId: null,
          childId,
          mistakeId,
          status: 'GENERATING',
          requestKey,
          requestHash,
          mainKnowledgePoint: (snapshot.knowledgePoint ?? null) as never,
          // 举一反三没有调度行，原题只能从这里带走，否则作答页看不到对照原题
          sourceQuestion: snapshot.question,
          sourceRef: (snapshot.sourceRef ?? null) as never,
        },
      })
    } catch (error) {
      if (isUniqueViolation(error)) {
        const raced = await this.prisma.reviewAttempt.findFirst({ where: { childId, requestKey } })
        if (raced) return { practiceId: raced.id, status: raced.status }
      }
      throw error
    }

    await this.worker.kick(practiceId)
    return { practiceId, status: 'GENERATING' }
  }
}

/** 只有仍有效、且题目可读的错题才值得再练一道（申诉暂停中的也不出题）。 */
function isUsable(snapshot: MistakeSnapshotView): boolean {
  return snapshot.status === 'ACTIVE' && snapshot.eligibility === 'ACTIVE' && Boolean(snapshot.question)
}

function parseMistakeId(body: unknown): string {
  if (!body || typeof body !== 'object') {
    throw new ProblemError(400, 'REVIEW_PRACTICE_INVALID', '需要提供 mistakeId')
  }
  const value = (body as Record<string, unknown>).mistakeId
  if (typeof value !== 'string' || !value.trim()) {
    throw new ProblemError(400, 'REVIEW_PRACTICE_INVALID', '需要提供 mistakeId')
  }
  return value.trim()
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: string }).code === 'P2002'
}
