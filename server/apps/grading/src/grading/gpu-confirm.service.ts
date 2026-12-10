/** 人工确认后固定预览及题框并创建报告；重复请求按幂等键重放。 */
import { createHash } from 'node:crypto'
import { Inject, Injectable } from '@nestjs/common'
import { ProblemError, newId } from '@server/http'
import { PrismaService } from '../prisma/prisma.module'
import { STORAGE, type StoragePort } from '../storage/storage.port'
import { asRecord } from '../pipeline/unknown-record'
import { sniffImageSize } from './image-validation'
import { readDraftPlan, readDraftRegions, readStoredGpuPreview } from './gpu-review-draft'
import { requireTaskOwnership } from './task-ownership.client'
import { MAX_FRAMES } from '../pipeline/grouping'

@Injectable()
export class GpuConfirmService {
  constructor(private readonly prisma: PrismaService, @Inject(STORAGE) private readonly storage: StoragePort) {}

  async confirm(childId: string, imageId: string, previewId: string, body: unknown,
    idempotencyKey: unknown, traceId: string): Promise<{ reportId: string; status: string }> {
    if (typeof idempotencyKey !== 'string' || idempotencyKey.length < 1 || idempotencyKey.length > 128) {
      throw new ProblemError(400, 'GRADING_IDEMPOTENCY_KEY_REQUIRED', '请提供有效的 Idempotency-Key')
    }
    const input = asRecord(body)
    const expectedRevision = input?.expectedRevision
    if (typeof expectedRevision !== 'number' || !Number.isSafeInteger(expectedRevision) || expectedRevision < 0 ||
        input?.acknowledgedPage !== true) {
      throw new ProblemError(400, 'GRADING_GPU_CONFIRM_INVALID', '请先核对整页和待确认区域')
    }
    const taskId = input.taskId === undefined || input.taskId === null ? null : input.taskId
    if (taskId !== null && typeof taskId !== 'string') {
      throw new ProblemError(400, 'GRADING_TASK_ID_INVALID', '任务标识格式无效')
    }
    const requestHash = createHash('sha256').update(JSON.stringify({
      kind: 'gpu-preview-confirm-v1', imageId, previewId, expectedRevision, taskId,
    })).digest('hex')
    const existing = await this.prisma.gradingRequest.findUnique({
      where: { childId_requestKey: { childId, requestKey: idempotencyKey } },
    })
    if (existing) {
      return this.replay(existing.requestHash, requestHash, existing.reportId)
    }
    const checked = await this.prisma.gradingGpuPreview.findFirst({ where: { id: previewId, childId, imageId } })
    if (!checked) {
      throw new ProblemError(404, 'GRADING_GPU_PREVIEW_NOT_FOUND', '预览不存在')
    }
    let content: Awaited<ReturnType<StoragePort['read']>>
    try {
      content = await this.storage.read(checked.processedStorageKey)
    } catch {
      throw new ProblemError(500, 'GRADING_GPU_PREVIEW_INVALID', '预览图片无法读取')
    }
    const size = sniffImageSize(content.content)
    if (!size || size.contentType !== 'image/png' || size.width !== checked.width || size.height !== checked.height) {
      throw new ProblemError(500, 'GRADING_GPU_PREVIEW_INVALID', '预览图片与题框尺寸不一致')
    }
    if (taskId) {
      await requireTaskOwnership(childId, taskId, traceId)
    }
    const reportId = newId()
    let reportIdValue = reportId
    try {
      await this.prisma.$transaction(async (tx) => {
        const snapshot = await tx.gradingGpuPreview.findFirst({ where: { id: previewId, childId, imageId } })
        if (!snapshot) {
          throw new ProblemError(404, 'GRADING_GPU_PREVIEW_NOT_FOUND', '预览不存在')
        }
        if (snapshot.processedStorageKey !== checked.processedStorageKey || snapshot.width !== checked.width ||
            snapshot.height !== checked.height) {
          throw new ProblemError(409, 'GRADING_GPU_DRAFT_CONFLICT', '预览已被修改，请重新读取')
        }
        // 先拦重复批改：已完成/处理中的图再确认给明确提示，而不是笼统的并发冲突。
        const pending = await tx.gradingReport.findUnique({ where: { imageId }, select: { id: true, status: true } })
        if (pending && pending.status !== 'PENDING_CONFIRM') {
          throw new ProblemError(409, 'GRADING_IMAGE_ALREADY_USED', '这张照片已经批改过了')
        }
        // 条件更新同时锁定版本；与并发草稿保存或重复确认只能有一个成功。
        const locked = await tx.gradingGpuPreview.updateMany({
          where: { id: previewId, childId, imageId, revision: expectedRevision, confirmedAt: null },
          data: { confirmedAt: new Date() },
        })
        if (locked.count !== 1) {
          throw new ProblemError(409, 'GRADING_GPU_DRAFT_CONFLICT', '预览已确认或被修改，请重新读取')
        }
        let questions: ReturnType<typeof readDraftPlan>
        try {
          const candidates = readStoredGpuPreview(snapshot.candidates)
          if (snapshot.draftPlan !== null) {
            questions = readDraftPlan(snapshot.draftPlan)
          } else if (snapshot.draftRegions !== null) {
            const regions = readDraftRegions(snapshot.draftRegions, candidates.questions)
            questions = candidates.questions.map((question, index) => ({ ...question, regions: regions[index]! }))
          } else {
            questions = readDraftPlan(candidates.questions)
          }
        } catch {
          throw new ProblemError(500, 'GRADING_GPU_PREVIEW_INVALID', '预览草稿无法读取')
        }
        if (questions.length === 0) {
          throw new ProblemError(400, 'GRADING_GPU_DRAFT_EMPTY', '请至少保留一道题')
        }
        if (questions.length > MAX_FRAMES) {
          throw new ProblemError(400, 'GRADING_GPU_TOO_MANY_QUESTIONS', `一次最多批改 ${MAX_FRAMES} 道题，请删减后再确认`)
        }
        if (snapshot.width <= 0 || snapshot.height <= 0 || questions.some((question) =>
          [...question.regions, ...question.materials].some((box) =>
            box.width * snapshot.width < 100 || box.height * snapshot.height < 100))) {
          throw new ProblemError(400, 'GRADING_GPU_DRAFT_INVALID', '题框或材料区域太小，请调整后再确认')
        }
        // 到这里 pending 要么不存在（手动预览首次建报告），要么已是待确认。
        const confirmedQuestions = questions.map((question) => ({ label: question.label,
          regions: question.regions.map((box) => ({ ...box })),
          materials: question.materials.map((box) => ({ ...box })) }))
        if (pending) {
          // 条件更新复活报告；taskId 保持建单时的任务关联，不随确认请求覆盖。
          const revived = await tx.gradingReport.updateMany({
            where: { id: pending.id, status: 'PENDING_CONFIRM' },
            data: {
              status: 'PROCESSING',
              gpuPreviewId: previewId,
              confirmedGpuQuestions: confirmedQuestions,
              pendingPreviewId: null,
              claimOwner: null,
              claimedAt: null,
              queuedAt: new Date(),
            },
          })
          if (revived.count !== 1) {
            throw new ProblemError(409, 'GRADING_GPU_DRAFT_CONFLICT', '报告状态已变化，请重新读取')
          }
          reportIdValue = pending.id
        } else {
          await tx.gradingReport.create({ data: {
            id: reportId, childId, imageId, taskId, status: 'PROCESSING', gpuPreviewId: previewId,
            confirmedGpuQuestions: questions.map((question) => ({ label: question.label,
              regions: question.regions.map((box) => ({ ...box })),
              materials: question.materials.map((box) => ({ ...box })) })),
          } })
        }
        await tx.gradingRequest.create({ data: { childId, requestKey: idempotencyKey, requestHash, reportId: reportIdValue } })
      })
    } catch (error) {
      // 并发同键请求在锁释放后可能才看见前一次提交。
      const raced = await this.prisma.gradingRequest.findUnique({
        where: { childId_requestKey: { childId, requestKey: idempotencyKey } },
      })
      if (raced) {
        return this.replay(raced.requestHash, requestHash, raced.reportId)
      }
      if (error instanceof ProblemError) {
        throw error
      }
      if (await this.prisma.gradingReport.findUnique({ where: { imageId } })) {
        throw new ProblemError(409, 'GRADING_IMAGE_ALREADY_USED', '这张照片已经批改过了')
      }
      throw error
    }
    return { reportId: reportIdValue, status: 'PROCESSING' }
  }

  private async replay(storedHash: string, requestHash: string, reportId: string) {
    if (storedHash !== requestHash) {
      throw new ProblemError(409, 'GRADING_IDEMPOTENCY_CONFLICT', '同一 Idempotency-Key 的请求内容不一致')
    }
    const report = await this.prisma.gradingReport.findUnique({ where: { id: reportId } })
    return { reportId, status: report?.status ?? 'PROCESSING' }
  }
}
