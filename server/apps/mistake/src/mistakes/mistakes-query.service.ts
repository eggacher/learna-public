/**
 * 错题列表与详情：只读，按 childId 隔离，游标分页沿用 D5（(collectedAt,id) 新到旧）。
 *
 * 资格口径：来源分 ACTIVE / SUSPENDED / REVOKED；整题有任一 ACTIVE 来源即 ACTIVE，
 * 全部暂停则 SUSPENDED。申诉中/待确认不扩张正式错题状态（DDD §4.4）。
 */
import { Injectable, Inject } from '@nestjs/common'
import type {
  ListMistakesResponse,
  MistakeDetailView,
  MistakeEligibility,
  MistakeEntrySummary,
  MistakeSnapshotView,
  MistakeSourceEligibility,
} from '@learna/contracts'
import { ProblemError } from '@server/http'
import { PrismaService } from '../prisma/prisma.module'
import { STORAGE, type StoragePort } from '../storage/storage.port'
import { KnowledgePointsService } from './knowledge-points.service'
import { QuestionImageService } from './question-image.service'
import { beforeCursorFilter, encodeCursor } from './mistake-cursor'

const DEFAULT_PAGE_SIZE = 20
const MAX_PAGE_SIZE = 100
/** 列表摘要长度：列表只用于识别，完整题干在详情返回。 */
const EXCERPT_LENGTH = 60
const SIGNED_URL_TTL_SEC = 600

@Injectable()
export class MistakesQueryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly knowledgePoints: KnowledgePointsService,
    private readonly questionImages: QuestionImageService,
    @Inject(STORAGE) private readonly storage: StoragePort,
  ) {}

  /** 内部对账额外提供版本，消费者据此避免旧事件覆盖新分类。 */
  async listInternal(childId: string, cursor: unknown, limit: unknown) {
    const page = await this.list(childId, undefined, cursor, limit)
    const rows = await this.prisma.mistakeEntry.findMany({
      where: { childId, id: { in: page.items.map((item) => item.mistakeId) } },
      select: { id: true, version: true },
    })
    const versions = new Map(rows.map((row) => [row.id, row.version]))
    return { ...page, items: page.items.map((item) => ({ ...item, version: versions.get(item.mistakeId) ?? 1 })) }
  }

  /** 纠正日志仅内部对账可读，逐页返回以修复离线期间遗漏的事件。 */
  async listClassificationCorrections(childId: string, cursor: string | undefined) {
    const rows = await this.prisma.classificationCorrection.findMany({
      where: { childId, ...(cursor ? { id: { gt: cursor } } : {}) },
      orderBy: { id: 'asc' }, take: 101,
    })
    const page = rows.slice(0, 100)
    return { items: page.map((row) => ({ correctionId: row.id, childId: row.childId, mistakeId: row.mistakeId,
      previousKnowledgePointId: row.previousKnowledgePointId, correctedAt: row.createdAt.toISOString(), version: row.version })),
      nextCursor: rows.length > 100 ? page[page.length - 1]!.id : null }
  }

  async list(childId: string, subject: unknown, cursor: unknown, limit: unknown): Promise<ListMistakesResponse> {
    const take = normalizeLimit(limit)
    const where = {
      childId,
      status: 'ACTIVE',
      ...(typeof subject === 'string' && subject ? { subject } : {}),
    }
    // 多取一条用于判断是否还有下一页，避免额外 count 查询。
    const rows = await this.prisma.mistakeEntry.findMany({
      where: { ...where, ...beforeCursorFilter(cursor) },
      orderBy: [{ collectedAt: 'desc' }, { id: 'desc' }],
      take: take + 1,
      include: { sources: { select: { eligibility: true, collectionReason: true, currentResult: true } } },
    })
    const page = rows.slice(0, take)
    const knowledgePoints = await this.knowledgePoints.findManyByIds(
      page.flatMap((row) => row.knowledgePointId ? [row.knowledgePointId] : []),
    )

    const items: MistakeEntrySummary[] = page.map((row) => ({
      mistakeId: row.id,
      subject: row.subject as MistakeEntrySummary['subject'],
      questionExcerpt: excerpt(row.question),
      knowledgePoint: row.knowledgePointId ? (knowledgePoints.get(row.knowledgePointId) ?? null) : null,
      // 读库里的真状态：认不出（UNCLASSIFIED）与排队中（PENDING）对用户是两件事
      classificationStatus: row.classificationStatus as MistakeEntrySummary['classificationStatus'],
      status: row.status as MistakeEntrySummary['status'],
      eligibility: eligibilityOf(row.sources),
      collectionReasons: [...new Set(row.sources.map((source) => source.collectionReason))] as import('@learna/contracts').MistakeCollectionReason[],
      hasCorrectedAnswer: row.sources.some((source) => source.collectionReason === 'CORRECTED' && source.currentResult === 'CORRECT'),
      sourceCount: row.sources.length,
      collectedAt: row.collectedAt.toISOString(),
    }))
    return {
      items,
      nextCursor: rows.length > take ? encodeCursor(page[page.length - 1]!) : null,
    }
  }

  async get(childId: string, mistakeId: string): Promise<MistakeDetailView> {
    const row = await this.prisma.mistakeEntry.findFirst({
      where: { id: mistakeId, childId },
      include: { sources: { orderBy: { collectedAt: 'asc' } } },
    })
    // 越权与不存在一律 404，不暴露存在性。
    if (!row) throw new ProblemError(404, 'MISTAKE_NOT_FOUND', '错题不存在')
    const knowledgePoint = row.knowledgePointId ? await this.knowledgePoints.findById(row.knowledgePointId) : null

    // 索引状态与收录状态分开展示：索引失败不代表错题没保存。
    const job = await this.prisma.mistakeIndexJob.findFirst({
      where: { mistakeId },
      orderBy: { createdAt: 'desc' },
      select: { status: true, errorCode: true, chunkCount: true },
    })
    const imageJob = row.imageStorageKey ? null : await this.prisma.mistakeImageCopyJob.findUnique({
      where: { mistakeId }, select: { status: true },
    })

    return {
      mistakeId: row.id,
      childId: row.childId,
      subject: row.subject as MistakeDetailView['subject'],
      status: row.status as MistakeDetailView['status'],
      eligibility: eligibilityOf(row.sources),
      question: row.question,
      studentAnswer: row.studentAnswer || null,
      errorReason: row.errorReason || null,
      // 推断与批改错因分栏返回，由界面按「有批改错因则优先」决定展示哪一栏
      inferredErrorReason: row.inferredErrorReason || null,
      inferredErrorType: row.inferredErrorType || null,
      explanation: row.explanation || null,
      hasDiagram: row.hasDiagram,
      // 签名地址短时效；过期需重新查询详情换取，不作长期存储键。
      imageUrl: row.imageStorageKey ? this.storage.signedUrl(row.imageStorageKey, SIGNED_URL_TTL_SEC) : null,
      imageStatus: row.imageStorageKey ? 'AVAILABLE' : imageJob?.status === 'PENDING' ? 'PENDING' : 'MISSING',
      knowledgePoint,
      // 读库里的真状态：认不出（UNCLASSIFIED）与排队中（PENDING）对用户是两件事
      classificationStatus: row.classificationStatus as MistakeEntrySummary['classificationStatus'],
      index: {
        status: (job?.status ?? 'NOT_INDEXED') as 'PENDING' | 'PROCESSING' | 'READY' | 'FAILED' | 'NOT_INDEXED',
        errorCode: job?.errorCode ?? null,
        chunkCount: job?.chunkCount ?? 0,
      },
      sources: row.sources.map((source) => ({
        collectionReason: source.collectionReason as import('@learna/contracts').MistakeCollectionReason,
        currentResult: source.currentResult,
        sourceRef: {
          type: source.sourceType as 'GRADING_REPORT' | 'DIRECT_PHOTO' | 'TUTOR_SESSION',
          ...(source.reportId ? { reportId: source.reportId } : {}),
          ...(source.frameId ? { frameId: source.frameId } : {}),
          ...(source.photoId ? { photoId: source.photoId } : {}),
          revision: source.revision,
        },
        eligibility: source.eligibility as MistakeSourceEligibility,
        collectedAt: source.collectedAt.toISOString(),
      })),
      collectedAt: row.collectedAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      version: row.version,
    }
  }

  /**
   * 供复习调度取原题快照（S6 出题输入）：内部令牌专用，不带签名图片地址。
   * 与详情分开的理由：详情服务手机（含签名、索引状态），快照只服务跨服务出题。
   */
  async snapshot(childId: string, mistakeId: string): Promise<MistakeSnapshotView> {
    const row = await this.prisma.mistakeEntry.findFirst({
      where: { id: mistakeId, childId },
      include: { sources: { orderBy: { collectedAt: 'asc' } } },
    })
    if (!row) throw new ProblemError(404, 'MISTAKE_NOT_FOUND', '错题不存在')
    const knowledgePoint = row.knowledgePointId ? await this.knowledgePoints.findById(row.knowledgePointId) : null
    const firstSource = row.sources[0]

    return {
      mistakeId: row.id,
      childId: row.childId,
      subject: row.subject as MistakeSnapshotView['subject'],
      status: row.status as MistakeSnapshotView['status'],
      eligibility: eligibilityOf(row.sources),
      question: row.question,
      studentAnswer: row.studentAnswer || null,
      explanation: row.explanation || null,
      hasDiagram: row.hasDiagram,
      diagramAssessmentStatus: row.diagramAssessmentStatus === 'CONFIRMED' ? 'CONFIRMED' : 'UNKNOWN',
      imageAvailable: Boolean(row.imageStorageKey),
      knowledgePoint,
      // 读库里的真状态：认不出（UNCLASSIFIED）与排队中（PENDING）对用户是两件事
      classificationStatus: row.classificationStatus as MistakeEntrySummary['classificationStatus'],
      sourceRef: firstSource
        ? {
            type: firstSource.sourceType as 'GRADING_REPORT' | 'DIRECT_PHOTO' | 'TUTOR_SESSION',
            ...(firstSource.reportId ? { reportId: firstSource.reportId } : {}),
            ...(firstSource.frameId ? { frameId: firstSource.frameId } : {}),
            ...(firstSource.photoId ? { photoId: firstSource.photoId } : {}),
            revision: firstSource.revision,
          }
        : null,
      collectedAt: row.collectedAt.toISOString(),
      version: row.version,
    }
  }

  /** 内部出题取原题图，只允许按孩子和错题受控读取。 */
  async readImage(childId: string, mistakeId: string): Promise<{ content: Buffer; contentType: string }> {
    const entry = await this.prisma.mistakeEntry.findFirst({
      where: { id: mistakeId, childId, status: 'ACTIVE' },
      select: { imageStorageKey: true },
    })
    if (!entry?.imageStorageKey) {
      throw new ProblemError(404, 'MISTAKE_IMAGE_NOT_FOUND', '题图暂不可用')
    }
    return this.questionImages.readForModel(childId, mistakeId, entry.imageStorageKey)
  }

  /**
   * 供批改服务判断「这一题是否已被收录」（拍板：收录后不可调框）。
   * 只返回足以做布尔判断的字段，不泄露其他孩子的任何内容。
   */
  async sourceStatus(childId: string, reportId: string, frameId: string) {
    const source = await this.prisma.mistakeSource.findFirst({
      where: { childId, sourceType: 'GRADING_REPORT', reportId, frameId },
      select: { mistakeId: true, eligibility: true },
    })
    if (!source) return { collected: false, mistakeId: null, eligibility: null }
    return { collected: true, mistakeId: source.mistakeId, eligibility: source.eligibility }
  }
}

function eligibilityOf(sources: { eligibility: string }[]): MistakeEligibility {
  return sources.some((source) => source.eligibility === 'ACTIVE') ? 'ACTIVE' : 'SUSPENDED'
}

function excerpt(question: string): string {
  const compact = question.replace(/\s+/g, ' ').trim()
  return compact.length > EXCERPT_LENGTH ? `${compact.slice(0, EXCERPT_LENGTH)}…` : compact
}

function normalizeLimit(limit: unknown): number {
  const parsed = typeof limit === 'string' ? Number.parseInt(limit, 10) : Number(limit)
  if (!Number.isInteger(parsed) || parsed <= 0) return DEFAULT_PAGE_SIZE
  return Math.min(parsed, MAX_PAGE_SIZE)
}
