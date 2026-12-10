/**
 * 收录操作的创建与查询：同幂等键同参数返回原操作，同键异参数 409（D5）。
 * 逐题结果不在这里产生，由后台 worker 写入；查询接口只读。
 */
import { Injectable } from '@nestjs/common'
import { ProblemError, newId } from '@server/http'
import { PrismaService } from '../prisma/prisma.module'
import { CollectionInputError, hashCollectionRequest, toCollectionView, validateCollectionRequest } from './collection-request'
import { CollectionWorker } from './collection-worker.service'

@Injectable()
export class CollectionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly worker: CollectionWorker,
  ) {}

  async create(childId: string, body: unknown, idempotencyKey: string | undefined) {
    const requestKey = idempotencyKey?.trim()
    if (!requestKey) {
      throw new ProblemError(400, 'MISTAKE_IDEMPOTENCY_KEY_REQUIRED', '需要提供 Idempotency-Key')
    }

    let items
    try {
      items = validateCollectionRequest(body)
    } catch (error) {
      if (error instanceof CollectionInputError) {
        throw new ProblemError(400, error.type, error.detail)
      }
      throw error
    }
    const requestHash = hashCollectionRequest(items)

    const existing = await this.prisma.mistakeCollection.findUnique({
      where: { childId_requestKey: { childId, requestKey } },
    })
    if (existing) {
      // 同键异参不能复用原结果，否则客户端会拿到与本次请求不符的逐题结论。
      if (existing.requestHash !== requestHash) {
        throw new ProblemError(409, 'MISTAKE_IDEMPOTENCY_CONFLICT', '同一幂等键的请求内容不一致')
      }
      await this.worker.kick(existing.id)
      return { collectionId: existing.id, status: existing.status }
    }

    const collectionId = newId()
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.mistakeCollection.create({
          data: { id: collectionId, childId, requestKey, requestHash, status: 'PROCESSING' },
        })
        for (const item of items) {
          await tx.mistakeCollectionItem.create({
            data: {
              id: newId(),
              collectionId,
              childId,
              clientItemId: item.clientItemId,
              collectionReason: item.collectionReason,
              retryOfItemId: item.retryOfItemId,
              sourceType: item.sourceType,
              reportId: item.reportId,
              frameId: item.frameId,
              photoId: item.photoId,
              expectedRevision: item.expectedRevision,
              confirmedQuestion: item.confirmed?.question ?? null,
              confirmedStudentAnswer: item.confirmed?.studentAnswer ?? null,
              confirmedSubject: item.confirmed?.subject ?? null,
              confirmedHasDiagram: item.confirmed?.hasDiagram ?? null,
              status: 'PROCESSING',
            },
          })
        }
      })
    } catch (error) {
      // 并发重试撞唯一约束：后到者回读既有操作，返回同一 collectionId（与 S4 建报告同处理）。
      if (isUniqueViolation(error)) {
        const raced = await this.prisma.mistakeCollection.findUnique({
          where: { childId_requestKey: { childId, requestKey } },
        })
        if (raced) {
          if (raced.requestHash !== requestHash) {
            throw new ProblemError(409, 'MISTAKE_IDEMPOTENCY_CONFLICT', '同一幂等键的请求内容不一致')
          }
          return { collectionId: raced.id, status: raced.status }
        }
      }
      throw error
    }

    // 提交后再启动处理：后台操作持久化，进程崩溃也能靠领取超时恢复。
    await this.worker.kick(collectionId)
    return { collectionId, status: 'PROCESSING' as const }
  }

  async get(childId: string, collectionId: string) {
    const row = await this.prisma.mistakeCollection.findFirst({
      where: { id: collectionId, childId },
      include: { items: { orderBy: { createdAt: 'asc' } } },
    })
    if (!row) throw new ProblemError(404, 'MISTAKE_COLLECTION_NOT_FOUND', '收录操作不存在')
    return toCollectionView(row)
  }
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: string }).code === 'P2002'
}
