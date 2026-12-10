/**
 * 报告读取：详情与历史列表都在这里，写入路径见 reports.service.ts。
 * 读接口一律按 childId 过滤；签名地址按需现算，不落库、不可长期分享。
 */
import { Inject, Injectable } from '@nestjs/common'
import type {
  GradingBox,
  GradingExplanationItem,
  GradingFrameResult,
  GradingFrameView,
  GradingItemRelation,
  GradingReportSummary,
  GradingReportView,
  GradingSubject,
} from '@learna/contracts'
import { readFrameRegions } from '../pipeline/segmentation/frame-regions'
import { ProblemError } from '@server/http'
import { PrismaService } from '../prisma/prisma.module'
import { STORAGE, type StoragePort } from '../storage/storage.port'

/** 签名地址有效期：手机打开报告后足够加载全部图片。 */
const FILE_TTL_SEC = 600
/** 报告查看图宽度上限：手机全屏看清楚，又把 2MB+ 的处理图压到几百 KB。 */
const REPORT_VIEW_MAX_WIDTH = 1600
/** 历史列表缩略图宽度上限：列表只看个轮廓，用最小档。 */
const THUMBNAIL_MAX_WIDTH = 400
const MAX_PAGE_SIZE = 50
const DEFAULT_PAGE_SIZE = 20

@Injectable()
export class ReportReadService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(STORAGE) private readonly storage: StoragePort,
  ) {}

  async get(childId: string, reportId: string): Promise<GradingReportView> {
    const report = await this.prisma.gradingReport.findFirst({
      where: { id: reportId, childId },
      include: { image: true, frames: { orderBy: { frameIndex: 'asc' } } },
    })
    if (!report) throw new ProblemError(404, 'GRADING_REPORT_NOT_FOUND', '报告不存在')
    return {
      reportId: report.id,
      childId: report.childId,
      imageId: report.imageId,
      subject: report.subject as GradingSubject | null,
      taskId: report.taskId,
      status: report.status as GradingReportView['status'],
      createdAt: report.createdAt.toISOString(),
      originalImageUrl: this.storage.signedUrl(report.image.storageKey, FILE_TTL_SEC),
      processedImageUrl: report.processedStorageKey
        ? this.storage.signedUrl(report.processedStorageKey, FILE_TTL_SEC, {
            maxWidth: REPORT_VIEW_MAX_WIDTH,
          })
        : null,
      failureCode: (report.failureCode as GradingReportView['failureCode']) ?? null,
      pendingPreviewId: report.pendingPreviewId,
      possibleMissingQuestions: report.possibleMissingQuestions,
      frames: report.frames.map((frame) => toFrameView(frame)),
    }
  }

  async list(
    childId: string,
    cursor: unknown,
    limit: unknown,
  ): Promise<{ items: GradingReportSummary[]; nextCursor: string | null }> {
    const take = normalizeLimit(limit)
    const cursorId = typeof cursor === 'string' && cursor.length > 0 ? cursor : null
    // 没成功（FAILED）的报告不入历史：失败提示只在当次提交时展示，历史里只留可用报告。
    // 游标用显式 keyset（先取游标行的 createdAt，再拼 (createdAt,id) 元组条件），
    // 而不用 Prisma cursor+skip：游标行若在翻页间隙刚好变 FAILED 被 where 过滤，
    // skip:1 会吞掉下一条真报告（已用探针实测）；keyset 只取坐标，不受过滤影响。
    const cursorRow = cursorId
      ? await this.prisma.gradingReport.findUnique({
          where: { id: cursorId },
          select: { createdAt: true, id: true },
        })
      : null
    const rows = await this.prisma.gradingReport.findMany({
      where: {
        childId,
        status: { not: 'FAILED' },
        ...(cursorRow
          ? {
              OR: [
                { createdAt: { lt: cursorRow.createdAt } },
                { createdAt: cursorRow.createdAt, id: { lt: cursorRow.id } },
              ],
            }
          : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: take + 1,
      include: { image: true, frames: { select: { result: true } } },
    })
    const page = rows.slice(0, take)
    const items = page.map((row) => ({
      reportId: row.id,
      subject: row.subject as GradingSubject | null,
      taskId: row.taskId,
      status: row.status as GradingReportSummary['status'],
      createdAt: row.createdAt.toISOString(),
      frameCount: row.frames.length,
      wrongCount: row.frames.filter((frame) => frame.result === 'WRONG').length,
      undeterminedCount: row.frames.filter((frame) => frame.result === 'UNDETERMINED').length,
      thumbnailUrl: this.storage.signedUrl(row.processedStorageKey ?? row.image.storageKey, FILE_TTL_SEC, {
        maxWidth: THUMBNAIL_MAX_WIDTH,
      }),
    }))
    return { items, nextCursor: rows.length > take ? (page[page.length - 1]?.id ?? null) : null }
  }
}

/** 题框行 → 对外视图；库内扁平列在这里还原成 bbox 结构。 */
function toFrameView(frame: {
  id: string
  bboxX: number
  bboxY: number
  bboxWidth: number
  bboxHeight: number
  contentRegions?: unknown
  question: string
  studentAnswer: string
  result: string
  explanation: string
  explanationItems?: unknown
  itemRelation: string | null
  errorReason: string | null
  knowledgePointName: string | null
  appealStatus: string
  revision: number
  confidence: number | null
}): GradingFrameView {
  const bbox: GradingBox = {
    x: frame.bboxX,
    y: frame.bboxY,
    width: frame.bboxWidth,
    height: frame.bboxHeight,
  }
  const explanationItems = readExplanationItems(frame.explanationItems)
  const itemRelation = readItemRelation(frame.itemRelation)
  return {
    frameId: frame.id,
    bbox,
    ...(frame.contentRegions ? { contentRegions: readFrameRegions(frame.contentRegions, bbox) } : {}),
    question: frame.question,
    studentAnswer: frame.studentAnswer,
    result: frame.result as GradingFrameResult,
    explanation: frame.explanation,
    ...(explanationItems ? { explanationItems } : {}),
    ...(itemRelation ? { itemRelation } : {}),
    errorReason: frame.errorReason,
    knowledgePointName: frame.knowledgePointName,
    appealStatus: frame.appealStatus as GradingFrameView['appealStatus'],
    revision: frame.revision,
    confidence: frame.confidence,
    canCollect: canCollect(frame.result, frame.appealStatus),
  }
}

/**
 * 逐项校验已落库的分段：坏项只剔除不整条拒绝（判定本身不受影响，
 * 分段只是展示增强）；全部无效时返回 undefined，前端回落整段 explanation。
 * 内部快照接口（错题服务收录分流）也用它读同一份 JSONB。
 */
export function readExplanationItems(value: unknown): GradingExplanationItem[] | undefined {
  if (!Array.isArray(value)) return undefined
  const items: GradingExplanationItem[] = []
  for (const raw of value) {
    if (typeof raw !== 'object' || raw === null) continue
    const record = raw as Record<string, unknown>
    const label = typeof record.label === 'string' ? record.label.trim() : ''
    const verdict = record.verdict
    if (!label || (verdict !== 'CORRECT' && verdict !== 'WRONG' && verdict !== 'UNDETERMINED')) continue
    items.push({
      label,
      ...(typeof record.question === 'string' && record.question.trim() ? { question: record.question.trim() } : {}),
      studentLine: typeof record.studentLine === 'string' ? record.studentLine : '',
      verdict,
      detail: typeof record.detail === 'string' ? record.detail : '',
    })
  }
  return items.length > 0 ? items : undefined
}

/** 依附关系：枚举外或空一律 undefined，消费端缺省按 SHARED（整框收录）。 */
function readItemRelation(value: string | null): GradingItemRelation | undefined {
  return value === 'INDEPENDENT' || value === 'SHARED' ? value : undefined
}

/**
 * 入库资格：只有「明确错误」且「没有进行中的申诉」才可选收录。
 * 待确认、正确、申诉中一律不可入库，且不自动收录。
 *
 * UPHELD（维持原判）仍算可选：产品拍板 6 要求「确认仍错后恢复」，
 * AC-057 也要求「明确为错误后允许孩子选择并确认加入」。仅 APPEALING 期间暂停。
 */
export function canCollect(result: string, appealStatus: string): boolean {
  return result === 'WRONG' && (appealStatus === 'NONE' || appealStatus === 'UPHELD')
}

function normalizeLimit(limit: unknown): number {
  const parsed = typeof limit === 'string' ? Number.parseInt(limit, 10) : Number(limit)
  if (!Number.isInteger(parsed) || parsed <= 0) return DEFAULT_PAGE_SIZE
  return Math.min(parsed, MAX_PAGE_SIZE)
}
