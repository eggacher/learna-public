/** 读取人工确认的 GPU 处理图和多区域题框；异常时拒绝回退到其他图像。 */
import type { PrismaService } from '../prisma/prisma.module'
import type { StoragePort } from '../storage/storage.port'
import { sniffImageSize } from '../grading/image-validation'
import { readDraftPlan } from '../grading/gpu-review-draft'
import { GradingProviderError, type PreprocessResult } from './ports'
import type { ResolvedCut } from './segmentation/select-cuts'

export async function loadConfirmedGpuPage(
  prisma: PrismaService, storage: StoragePort,
  input: { previewId: string; childId: string; imageId: string; questions: unknown },
): Promise<{ processed: PreprocessResult; storageKey: string; cuts: ResolvedCut[] }> {
  const snapshot = await prisma.gradingGpuPreview.findFirst({
    where: { id: input.previewId, childId: input.childId, imageId: input.imageId, confirmedAt: { not: null } },
  })
  if (!snapshot) {
    throw new GradingProviderError('BAD_RESPONSE', 'gpu-preview', '确认的预览不存在')
  }
  const stored = await storage.read(snapshot.processedStorageKey)
  const size = sniffImageSize(stored.content)
  if (!size || size.contentType !== 'image/png' || size.width !== snapshot.width || size.height !== snapshot.height) {
    throw new GradingProviderError('BAD_RESPONSE', 'gpu-preview', '处理图与确认的坐标系不一致')
  }
  let questions: ReturnType<typeof readDraftPlan>
  try {
    questions = readDraftPlan(input.questions)
  } catch {
    throw new GradingProviderError('BAD_RESPONSE', 'gpu-preview', '确认的题框无效')
  }
  if (questions.length === 0) {
    throw new GradingProviderError('REJECTED', 'gpu-preview', '没有确认任何题目')
  }
  const processed: PreprocessResult = { image: stored.content, contentType: 'image/png', code: 'gpu-confirmed' }
  const cuts = questions.map((question): ResolvedCut => ({
    image: stored.content, contentType: 'image/png', box: question.regions[0]!,
    contentRegions: { regions: question.regions, materials: question.materials },
  }))
  return { processed, storageKey: snapshot.processedStorageKey, cuts }
}
