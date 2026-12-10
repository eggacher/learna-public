/**
 * 报告写入：创建走幂等（同 key 同参数返回原报告）。
 * 读路径见 report-read.service.ts，避免单文件过长且读写职责混在一起。
 */
import { createHash } from 'node:crypto'
import { Injectable } from '@nestjs/common'
import { ProblemError, newId } from '@server/http'
import { PrismaService } from '../prisma/prisma.module'
import { ImagesService } from './images.service'
import { requireTaskOwnership } from './task-ownership.client'

@Injectable()
export class ReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly images: ImagesService,
  ) {}

  async create(
    childId: string,
    body: Record<string, unknown>,
    idempotencyKey: unknown,
    traceId: string,
  ): Promise<{ reportId: string; status: string }> {
    if (typeof idempotencyKey !== 'string' || idempotencyKey.length < 1 || idempotencyKey.length > 128) {
      throw new ProblemError(400, 'GRADING_IDEMPOTENCY_KEY_REQUIRED', '请提供有效的 Idempotency-Key')
    }
    const imageId = typeof body.imageId === 'string' ? body.imageId : ''
    // 学科不再由前端选择：不传即交给模型识别，显式传了才校验取值。
    const subject = body.subject === undefined || body.subject === null ? null : body.subject
    if (!imageId) throw new ProblemError(400, 'GRADING_IMAGE_INVALID', '缺少图片标识')
    if (subject !== null && subject !== 'MATH' && subject !== 'ENGLISH') {
      throw new ProblemError(400, 'GRADING_SUBJECT_INVALID', '学科只能是数学或英语')
    }
    const taskId = body.taskId === undefined || body.taskId === null ? null : body.taskId
    if (taskId !== null && typeof taskId !== 'string') {
      throw new ProblemError(400, 'GRADING_TASK_ID_INVALID', '任务标识格式无效')
    }

    const requestHash = createHash('sha256')
      .update(JSON.stringify({ imageId, subject, taskId }))
      .digest('hex')

    // 幂等先于一切副作用：重复提交不得再建报告、也不得重复校验归属。
    const existing = await this.prisma.gradingRequest.findUnique({
      where: { childId_requestKey: { childId, requestKey: idempotencyKey } },
    })
    if (existing) return this.replay(existing.requestHash, requestHash, existing.reportId)

    await this.images.requireOwned(childId, imageId)
    if (taskId) await requireTaskOwnership(childId, taskId, traceId)

    // 一图一报告：同一张图重复提交（换 key）视为客户端 Bug，避免重复计费。
    const bound = await this.prisma.gradingReport.findUnique({ where: { imageId } })
    if (bound) {
      // 并发重试可能在上一行的判重之后才提交幂等记录：同 key 仍属幂等命中，
      // 报冲突会把「客户端超时重试」变成一次假的失败（线上表现为偶发 409）。
      const racedLookup = await this.prisma.gradingRequest.findUnique({
        where: { childId_requestKey: { childId, requestKey: idempotencyKey } },
      })
      if (racedLookup) return this.replay(racedLookup.requestHash, requestHash, racedLookup.reportId)
      throw new ProblemError(409, 'GRADING_IMAGE_ALREADY_USED', '这张照片已经批改过了')
    }

    const reportId = newId()
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.gradingReport.create({
          data: { id: reportId, childId, imageId, subject, taskId, status: 'PROCESSING' },
        })
        await tx.gradingRequest.create({
          data: { childId, requestKey: idempotencyKey, requestHash, reportId },
        })
      })
    } catch (error) {
      // 并发重试（同一 key 同时到达）会撞唯一约束：这属于幂等命中，不是错误。
      // 先查幂等记录，再查图片占用，最后才把原始异常抛出去。
      const raced = await this.prisma.gradingRequest.findUnique({
        where: { childId_requestKey: { childId, requestKey: idempotencyKey } },
      })
      if (raced) return this.replay(raced.requestHash, requestHash, raced.reportId)
      if (await this.prisma.gradingReport.findUnique({ where: { imageId } })) {
        throw new ProblemError(409, 'GRADING_IMAGE_ALREADY_USED', '这张照片已经批改过了')
      }
      throw error
    }
    return { reportId, status: 'PROCESSING' }
  }

  /** 原报告重试：复用图片和报告，避免重新上传或产生重复报告。 */
  async retry(childId: string, reportId: string): Promise<{ reportId: string; status: string }> {
    const report = await this.prisma.gradingReport.findFirst({ where: { id: reportId, childId } })
    if (!report) {
      throw new ProblemError(404, 'GRADING_REPORT_NOT_FOUND', '报告不存在')
    }
    if (report.status === 'PROCESSING' || report.status === 'COMPLETED') {
      // 网络重试或并发请求不能触发第二次批改。
      return { reportId, status: report.status }
    }
    if (report.status !== 'FAILED' && report.status !== 'PENDING_CONFIRM') {
      throw new ProblemError(409, 'GRADING_REPORT_RETRY_INVALID', '当前报告不能重新批改')
    }
    // 条件更新防止并发请求覆盖新领取的处理任务；旧预览快照仍保留供排查。
    await this.prisma.gradingReport.updateMany({
      where: { id: reportId, childId, status: { in: ['FAILED', 'PENDING_CONFIRM'] } },
      data: { status: 'PROCESSING', failureCode: null, pendingPreviewId: null, claimOwner: null, claimedAt: null, queuedAt: new Date() },
    })
    const current = await this.prisma.gradingReport.findFirst({ where: { id: reportId, childId } })
    if (!current) {
      throw new ProblemError(404, 'GRADING_REPORT_NOT_FOUND', '报告不存在')
    }
    return { reportId, status: current.status }
  }

  /** 幂等命中时的统一出口：参数不一致属客户端冲突，其余返回原报告。 */
  private async replay(
    storedHash: string,
    requestHash: string,
    reportId: string,
  ): Promise<{ reportId: string; status: string }> {
    if (storedHash !== requestHash) {
      throw new ProblemError(409, 'GRADING_IDEMPOTENCY_CONFLICT', '同一 Idempotency-Key 的请求内容不一致')
    }
    const report = await this.prisma.gradingReport.findUnique({ where: { id: reportId } })
    return { reportId, status: report?.status ?? 'PROCESSING' }
  }
}
