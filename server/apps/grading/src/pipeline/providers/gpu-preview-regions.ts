/** 将 GPU 候选区域换算为报告百分比坐标，保留待复核语义。 */
import type { DetectedBox } from '../ports'
import type { createGpuPreviewClient, GpuSegmentationPreview } from './gpu-preview.provider'

type PixelBox = GpuSegmentationPreview['unassigned'][number]

export interface GpuReviewRegions {
  status: 'needs-review'
  questions: { label: string; regions: DetectedBox[]; materials: DetectedBox[] }[]
  unassigned: DetectedBox[]
  associationSuggestions: { label: string; region: DetectedBox; reason: string }[]
  continuationSuggestions: { parentLabel: string; label: string; region: DetectedBox; reason: string }[]
  reasons: string[]
}

export function toGpuReviewRegions(preview: GpuSegmentationPreview): GpuReviewRegions {
  const { width, height } = preview
  if (!Number.isSafeInteger(width) || width <= 0 || !Number.isSafeInteger(height) || height <= 0 ||
      preview.status !== 'needs-review') {
    throw new Error('GPU_REVIEW_DIMENSIONS_INVALID')
  }
  function toPercentBox([left, top, right, bottom]: PixelBox): DetectedBox {
    if (![left, top, right, bottom].every(Number.isSafeInteger) ||
        left < 0 || top < 0 || right > width || bottom > height || left >= right || top >= bottom) {
      throw new Error('GPU_REVIEW_REGION_INVALID')
    }
    // 分别换算起点和长度，保留精度，避免舍入导致小区域退化或超出图片。
    return { x: left * 100 / width, y: top * 100 / height,
      width: (right - left) * 100 / width, height: (bottom - top) * 100 / height }
  }
  return {
    status: 'needs-review',
    questions: preview.questions.map((question) => ({
      label: question.label, regions: question.regions.map(toPercentBox), materials: question.materials.map(toPercentBox),
    })),
    unassigned: preview.unassigned.map(toPercentBox),
    associationSuggestions: preview.associationSuggestions.map((suggestion) => ({
      ...suggestion, region: toPercentBox(suggestion.region),
    })),
    continuationSuggestions: preview.continuationSuggestions.map((suggestion) => ({
      ...suggestion, region: toPercentBox(suggestion.region),
    })),
    reasons: [...preview.reasons],
  }
}

/** 使用同一张增强图做识别和坐标换算；结果仍需人工确认。 */
export async function prepareGpuReview(
  client: ReturnType<typeof createGpuPreviewClient>, image: Buffer, contentType: string, preserveEdges = false,
): Promise<{ image: Buffer; width: number; height: number; enhancementReasons: string[]; regions: GpuReviewRegions }> {
  const enhanced = await client.enhance(image, contentType, preserveEdges)
  const segmented = await client.segment(enhanced.image, enhanced.width, enhanced.height)
  return {
    image: enhanced.image, width: enhanced.width, height: enhanced.height,
    enhancementReasons: enhanced.reasons, regions: toGpuReviewRegions(segmented),
  }
}
