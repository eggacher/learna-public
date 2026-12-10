/**
 * 收录操作的入站校验与幂等。
 *
 * 关键取舍（拍板 3 + D6）：收录是异步的 —— 创建时只持久化操作，
 * 分类与去重由后台 worker 完成。原因：分类要调模型，同步等待会把弱网重试
 * 放大成重复模型调用与重复计费。
 */
import type { CreateMistakeCollectionRequest, MistakeCollectionView } from '@learna/contracts'
import { validateCollectionReason, type CollectionReason } from './collection-reason'
import { createHash } from 'node:crypto'

const MAX_ITEMS = 50

export interface ValidatedCollectionItem {
  collectionReason: CollectionReason
  clientItemId: string
  sourceType: 'GRADING_REPORT' | 'DIRECT_PHOTO'
  reportId: string | null
  frameId: string | null
  photoId: string | null
  expectedRevision: number | null
  retryOfItemId: string | null
  /** 拍题来源由孩子确认后的内容；报告来源为 null（服务端回查快照） */
  confirmed: { question: string; studentAnswer: string | null; subject: string | null; hasDiagram?: boolean } | null
}

export function validateCollectionRequest(body: unknown): ValidatedCollectionItem[] {
  const request = body as Partial<CreateMistakeCollectionRequest> | null
  const items = request?.items
  if (!Array.isArray(items) || items.length === 0) {
    throw new CollectionInputError('MISTAKE_COLLECTION_EMPTY', '请至少选择一道题')
  }
  if (items.length > MAX_ITEMS) {
    throw new CollectionInputError('MISTAKE_COLLECTION_TOO_LARGE', `一次最多收录 ${MAX_ITEMS} 道题`)
  }

  const seen = new Set<string>()
  return (items as unknown[]).map((raw, index) => {
    const item = raw as Record<string, unknown>
    const clientItemId = asString(item.clientItemId)
    if (!clientItemId) throw new CollectionInputError('MISTAKE_ITEM_INVALID', `第 ${index + 1} 项缺少 clientItemId`)
    // 同一请求内 clientItemId 必须唯一，否则响应无法回对到具体题。
    if (seen.has(clientItemId)) {
      throw new CollectionInputError('MISTAKE_ITEM_DUPLICATED', `第 ${index + 1} 项 clientItemId 重复`)
    }
    seen.add(clientItemId)

    let collectionReason: CollectionReason
    try {
      collectionReason = validateCollectionReason(item.collectionReason)
    } catch {
      throw new CollectionInputError('MISTAKE_ITEM_INVALID', '收录原因无效')
    }
    const source = (item.source ?? {}) as Record<string, unknown>
    const type = asString(source.type)
    if (type === 'GRADING_REPORT') {
      const reportId = asString(source.reportId)
      const frameId = asString(source.frameId)
      const expectedRevision = Number(source.expectedRevision)
      if (!reportId || !frameId) {
        throw new CollectionInputError('MISTAKE_ITEM_INVALID', `第 ${index + 1} 项缺少报告或题目标识`)
      }
      if (!Number.isInteger(expectedRevision) || expectedRevision < 1) {
        throw new CollectionInputError('MISTAKE_ITEM_INVALID', `第 ${index + 1} 项缺少 expectedRevision`)
      }
      return {
        clientItemId,
        collectionReason,        sourceType: 'GRADING_REPORT' as const,
        reportId,
        frameId,
        photoId: null,
        expectedRevision,
        retryOfItemId: asString(item.retryOfItemId) ?? null,
        confirmed: null,
      }
    }
    if (type === 'DIRECT_PHOTO') {
      const photoId = asString(source.photoId)
      const confirmed = (source.confirmed ?? {}) as Record<string, unknown>
      const question = asString(confirmed.question)
      if (!photoId) {
        throw new CollectionInputError('MISTAKE_ITEM_INVALID', `第 ${index + 1} 项缺少 photoId`)
      }
      if (!question) {
        throw new CollectionInputError('MISTAKE_ITEM_INVALID', `第 ${index + 1} 项缺少确认后的题干`)
      }
      if (confirmed.hasDiagram !== undefined && typeof confirmed.hasDiagram !== 'boolean') {
        throw new CollectionInputError('MISTAKE_ITEM_INVALID', `第 ${index + 1} 项含图标记无效`)
      }
      return {
        clientItemId,
        collectionReason,        sourceType: 'DIRECT_PHOTO' as const,
        reportId: null,
        frameId: null,
        photoId,
        expectedRevision: null,
        retryOfItemId: asString(item.retryOfItemId) ?? null,
        confirmed: {
          question,
          studentAnswer: asString(confirmed.studentAnswer) ?? null,
          subject: asString(confirmed.subject) ?? null,
          ...(typeof confirmed.hasDiagram === 'boolean' ? { hasDiagram: confirmed.hasDiagram } : {}),
        },
      }
    }
    throw new CollectionInputError('MISTAKE_ITEM_INVALID', `第 ${index + 1} 项来源类型不支持`)
  })
}

/** 请求摘要只覆盖会影响结果的内容，避免客户端无关字段造成假 409。 */
export function hashCollectionRequest(items: ValidatedCollectionItem[]): string {
  const canonical = items.map((item) => ({
    clientItemId: item.clientItemId,
    ...(item.collectionReason !== 'WRONG' ? { collectionReason: item.collectionReason } : {}),
    sourceType: item.sourceType,
    reportId: item.reportId,
    frameId: item.frameId,
    photoId: item.photoId,
    expectedRevision: item.expectedRevision,
    confirmed: item.confirmed,
  }))
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex')
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

export class CollectionInputError extends Error {
  constructor(
    readonly type: string,
    readonly detail: string,
  ) {
    super(detail)
  }
}

export function toCollectionView(row: {
  id: string
  childId: string
  status: string
  createdAt: Date
  items: {
    id: string
    clientItemId: string
    status: string
    mistakeId: string | null
    errorCode: string | null
  }[]
}): MistakeCollectionView {
  return {
    collectionId: row.id,
    childId: row.childId,
    status: row.status as MistakeCollectionView['status'],
    createdAt: row.createdAt.toISOString(),
    items: row.items.map((item) => ({
      itemId: item.id,
      clientItemId: item.clientItemId,
      status: item.status as MistakeCollectionView['items'][number]['status'],
      mistakeId: item.mistakeId,
      errorCode: item.errorCode as MistakeCollectionView['items'][number]['errorCode'],
    })),
  }
}
