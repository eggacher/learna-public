/** 为已上传图片生成 GPU 待复核预览；不创建报告或触发判题。 */
import { Inject, Injectable } from '@nestjs/common'
import { ProblemError, newId } from '@server/http'
import type { GpuGradingPreview, LatestGpuGradingPreview } from '@learna/contracts'
import type { Prisma } from '../generated/client'
import { createGpuPreviewClient } from '../pipeline/providers/gpu-preview.provider'
import { prepareGpuReview } from '../pipeline/providers/gpu-preview-regions'
import { GradingProviderError } from '../pipeline/ports'
import { PrismaService } from '../prisma/prisma.module'
import { STORAGE, type StoragePort } from '../storage/storage.port'
import { processedKey } from '../storage/storage.keys'
import { ImagesService } from './images.service'
import { sniffImageSize } from './image-validation'
import { asRecord } from '../pipeline/unknown-record'
import { readDraftPlan, readDraftRegions, readStoredGpuPreview } from './gpu-review-draft'
import { toGpuReviewRegions } from '../pipeline/providers/gpu-preview-regions'
import sharp from 'sharp'

@Injectable()
export class GpuReviewService {
  constructor(
    private readonly images: ImagesService,
    private readonly prisma: PrismaService,
    @Inject(STORAGE) private readonly storage: StoragePort,
  ) {}

  async preview(childId: string, imageId: string, body?: unknown): Promise<GpuGradingPreview> {
    const image = await this.images.requireOwned(childId, imageId)
    const source = asRecord(body)?.source
    if (source !== undefined && source !== 'original' && source !== 'preserve-edges') {
      throw new ProblemError(400, 'GRADING_GPU_PREVIEW_INVALID', '预览图片来源无效')
    }
    const baseUrl = process.env.GRADING_GPU_PREVIEW_URL
    const serviceToken = process.env.GRADING_GPU_PREVIEW_TOKEN
    if (!baseUrl || !serviceToken) {
      throw new ProblemError(503, 'GRADING_GPU_PREVIEW_UNAVAILABLE', '图像预览服务尚未启用')
    }
    const original = await this.storage.read(image.storageKey)
    let preview: Awaited<ReturnType<typeof prepareGpuReview>>
    try {
      const client = createGpuPreviewClient({ baseUrl, serviceToken, timeoutMs: 60_000 })
      if (source === 'original') {
        // 只落实 EXIF 方向并转成无损 PNG，避免展平时遗漏原图边缘。
        const normalized = await sharp(original.content).rotate().png().toBuffer()
        const size = sniffImageSize(normalized)
        if (!size) {
          throw new Error('原图无法读取')
        }
        const segmented = await client.segment(normalized, size.width, size.height)
        preview = { image: normalized, width: size.width, height: size.height,
          enhancementReasons: ['已使用原图；倾斜、阴影和题框仍需核对'], regions: toGpuReviewRegions(segmented) }
      } else {
        preview = await prepareGpuReview(client, original.content, original.contentType, source === 'preserve-edges')
      }
    } catch (error) {
      // 不将供应商原文和内部地址透传给客户端。
      if (error instanceof GradingProviderError && error.kind === 'TIMEOUT') {
        throw new ProblemError(504, 'GRADING_GPU_PREVIEW_TIMEOUT', '图像预览处理超时')
      }
      throw new ProblemError(503, 'GRADING_GPU_PREVIEW_UNAVAILABLE', '图像预览服务暂不可用')
    }
    const previewId = newId()
    const key = this.storage.keyForWrite(processedKey(childId, previewId, 'image/png'))
    // 先写不可变处理图，再建快照行；确认时使用该图，不再重新增强。
    await this.storage.put(key, preview.image, 'image/png')
    const candidates = JSON.parse(JSON.stringify({
      enhancementReasons: preview.enhancementReasons,
      ...preview.regions,
    })) as Prisma.InputJsonValue
    await this.prisma.gradingGpuPreview.create({
      data: {
        id: previewId, childId, imageId, processedStorageKey: key,
        width: preview.width, height: preview.height, candidates,
      },
    })
    return {
      previewId,
      revision: 0,
      confirmedReportId: null,
      imageBase64: preview.image.toString('base64'),
      originalImageUrl: this.storage.signedUrl(image.storageKey, 600),
      width: preview.width,
      height: preview.height,
      enhancementReasons: preview.enhancementReasons,
      ...preview.regions,
    }
  }

  async get(childId: string, imageId: string, previewId: string): Promise<GpuGradingPreview> {
    const snapshot = await this.requireSnapshot(childId, imageId, previewId)
    const original = await this.images.requireOwned(childId, imageId)
    let candidates: ReturnType<typeof readStoredGpuPreview>
    try {
      candidates = readStoredGpuPreview(snapshot.candidates)
      if (snapshot.draftPlan !== null) {
        candidates.questions = readDraftPlan(snapshot.draftPlan)
      } else if (snapshot.draftRegions !== null) {
        const draft = readDraftRegions(snapshot.draftRegions, candidates.questions)
        candidates.questions = candidates.questions.map((question, index) => ({ ...question, regions: draft[index]! }))
      }
    } catch {
      throw new ProblemError(500, 'GRADING_GPU_PREVIEW_INVALID', '预览数据无法读取')
    }
    const image = await this.storage.read(snapshot.processedStorageKey)
    const size = sniffImageSize(image.content)
    if (!size || size.contentType !== 'image/png' || size.width !== snapshot.width || size.height !== snapshot.height) {
      throw new ProblemError(500, 'GRADING_GPU_PREVIEW_INVALID', '预览图片与题框尺寸不一致')
    }
    return { ...candidates, previewId: snapshot.id, revision: snapshot.revision, confirmedReportId: snapshot.report?.id ?? null,
      width: snapshot.width, height: snapshot.height, imageBase64: image.content.toString('base64'),
      originalImageUrl: this.storage.signedUrl(original.storageKey, 600) }
  }

  async latest(childId: string): Promise<LatestGpuGradingPreview> {
    const snapshot = await this.prisma.gradingGpuPreview.findFirst({
      where: { childId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { id: true, imageId: true },
    })
    return { previewId: snapshot?.id ?? null, imageId: snapshot?.imageId ?? null }
  }

  async save(childId: string, imageId: string, previewId: string, body: unknown): Promise<{ revision: number }> {
    const snapshot = await this.requireSnapshot(childId, imageId, previewId)
    const input = asRecord(body)
    const expectedRevision = input?.expectedRevision
    if (typeof expectedRevision !== 'number' || !Number.isSafeInteger(expectedRevision) || expectedRevision < 0) {
      throw new ProblemError(400, 'GRADING_GPU_DRAFT_INVALID', '预览版本无效')
    }
    let candidates: ReturnType<typeof readStoredGpuPreview>
    try {
      candidates = readStoredGpuPreview(snapshot.candidates)
    } catch {
      throw new ProblemError(500, 'GRADING_GPU_PREVIEW_INVALID', '预览数据无法读取')
    }
    let currentQuestions = candidates.questions
    if (snapshot.draftPlan !== null) {
      try {
        currentQuestions = readDraftPlan(snapshot.draftPlan)
      } catch {
        throw new ProblemError(500, 'GRADING_GPU_PREVIEW_INVALID', '预览草稿无法读取')
      }
    }
    let draft: ReturnType<typeof readDraftPlan>
    try {
      const hasQuestions = input?.questions !== undefined
      const hasRegions = input?.regions !== undefined
      if (hasQuestions === hasRegions) {
        throw new Error('GPU_REVIEW_DRAFT_INVALID')
      }
      if (hasQuestions) {
        draft = readDraftPlan(input?.questions)
      } else {
        // 老客户端只提交正文框；以当前草稿为基准，保留已编辑的题号和材料。
        const regions = readDraftRegions(input?.regions, currentQuestions)
        draft = currentQuestions.map((question, index) => ({ ...question, regions: regions[index]! }))
      }
    } catch {
      throw new ProblemError(400, 'GRADING_GPU_DRAFT_INVALID', '题框区域无效或与预览不匹配')
    }
    // 用原子条件更新避免多设备同时保存时覆盖新草稿。
    const updated = await this.prisma.gradingGpuPreview.updateMany({
      where: { id: previewId, childId, imageId, revision: expectedRevision, confirmedAt: null },
      data: { draftPlan: draft.map((question) => ({ label: question.label,
        regions: question.regions.map((box) => ({ ...box })),
        materials: question.materials.map((box) => ({ ...box })) })),
        revision: { increment: 1 } },
    })
    if (updated.count !== 1) {
      throw new ProblemError(409, 'GRADING_GPU_DRAFT_CONFLICT', '预览已确认或被修改，请重新读取')
    }
    return { revision: expectedRevision + 1 }
  }

  private async requireSnapshot(childId: string, imageId: string, previewId: string) {
    const snapshot = await this.prisma.gradingGpuPreview.findFirst({
      where: { id: previewId, childId, imageId }, include: { report: { select: { id: true } } },
    })
    if (!snapshot) {
      throw new ProblemError(404, 'GRADING_GPU_PREVIEW_NOT_FOUND', '预览不存在')
    }
    return snapshot
  }
}
