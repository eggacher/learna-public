/** 可选实机联调：只有显式提供服务地址、测试令牌和授权样张时才执行。 */
import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'
import { createGpuPreviewClient } from '../src/pipeline/providers/gpu-preview.provider'
import { prepareGpuReview } from '../src/pipeline/providers/gpu-preview-regions'

const serviceUrl = process.env.GPU_PREVIEW_TEST_URL
const serviceToken = process.env.GPU_PREVIEW_TEST_TOKEN
const imagePath = process.env.GPU_PREVIEW_TEST_IMAGE
const expectedLabels = process.env.GPU_PREVIEW_EXPECT_LABELS

describe.skipIf(!serviceUrl || !serviceToken || !imagePath)('GPU 图像预览实机联调', () => {
  it('原图增强与切题使用同一坐标系，结果保持待复核', async () => {
    if (!serviceUrl || !serviceToken || !imagePath) {
      throw new Error('缺少实机联调参数')
    }
    const client = createGpuPreviewClient({ baseUrl: serviceUrl, serviceToken, timeoutMs: 60_000 })
    const original = await readFile(imagePath)
    const review = await prepareGpuReview(client, original, 'image/jpeg')
    expect(review.image.length).toBeGreaterThan(0)
    expect(review.enhancementReasons.length).toBeGreaterThan(0)
    expect(review.regions.status).toBe('needs-review')
    expect(review.regions.questions.length).toBeGreaterThan(0)
    expect(review.regions.unassigned.length).toBeGreaterThan(0)
    if (expectedLabels) {
      expect(review.regions.questions.map((question) => question.label)).toEqual(expectedLabels.split(','))
    }
    for (const question of review.regions.questions) {
      for (const box of [...question.regions, ...question.materials]) {
        expect(box.x).toBeGreaterThanOrEqual(0)
        expect(box.y).toBeGreaterThanOrEqual(0)
        expect(box.x + box.width).toBeLessThanOrEqual(100.00001)
        expect(box.y + box.height).toBeLessThanOrEqual(100.00001)
      }
    }
  }, 120_000)
})
