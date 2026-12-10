/** GPU 坐标转换必须保留多区域、待归属与复核状态。 */
import { describe, expect, it } from 'vitest'
import type { GpuSegmentationPreview } from '../src/pipeline/providers/gpu-preview.provider'
import { toGpuReviewRegions } from '../src/pipeline/providers/gpu-preview-regions'

describe('GPU 题框坐标转换', () => {
  const preview: GpuSegmentationPreview = {
    status: 'needs-review', width: 1000, height: 2000,
    questions: [{ label: '15', regions: [[10, 100, 400, 1000]], materials: [[20, 20, 300, 80]] }],
    unassigned: [[500, 0, 1000, 800]],
    associationSuggestions: [{ label: '15', region: [500, 0, 1000, 800], reason: '跨栏待确认' }],
    continuationSuggestions: [], reasons: ['内容归属待确认'],
  }

  it('按增强图尺寸转换各区域并保留跨栏建议', () => {
    const converted = toGpuReviewRegions(preview)
    expect(converted.status).toBe('needs-review')
    expect(converted.questions[0]?.regions).toEqual([{ x: 1, y: 5, width: 39, height: 45 }])
    expect(converted.questions[0]?.materials).toEqual([{ x: 2, y: 1, width: 28, height: 3 }])
    expect(converted.unassigned).toEqual([{ x: 50, y: 0, width: 50, height: 40 }])
    expect(converted.associationSuggestions[0]?.region).toEqual(converted.unassigned[0])
    expect(converted.reasons).toEqual(preview.reasons)
  })

  it('拒绝越界或退化的像素区域', () => {
    expect(() => toGpuReviewRegions({ ...preview, unassigned: [[0, 0, 1001, 1]] })).toThrow('GPU_REVIEW_REGION_INVALID')
    expect(() => toGpuReviewRegions({ ...preview, unassigned: [[1, 1, 1, 2]] })).toThrow('GPU_REVIEW_REGION_INVALID')
  })
})
