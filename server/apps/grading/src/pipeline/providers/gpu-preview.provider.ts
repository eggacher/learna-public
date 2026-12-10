/** GPU 图像预览客户端：只返回待复核结果，不参与自动批改。 */
import { sniffImageSize } from '../../grading/image-validation'
import { GradingProviderError } from '../ports'
import { fetchProviderJson } from './provider-http'

type PixelBox = [number, number, number, number]

export interface GpuPreviewOptions {
  baseUrl: string
  serviceToken: string
  timeoutMs: number
}

export interface GpuEnhancementPreview {
  status: 'needs-review'
  image: Buffer
  width: number
  height: number
  reasons: string[]
}

export interface GpuSegmentationPreview {
  status: 'needs-review'
  width: number
  height: number
  questions: { label: string; regions: PixelBox[]; materials: PixelBox[] }[]
  associationSuggestions: { label: string; region: PixelBox; reason: string }[]
  continuationSuggestions: { parentLabel: string; label: string; region: PixelBox; reason: string }[]
  unassigned: PixelBox[]
  reasons: string[]
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function positiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

function reasonsOf(value: unknown): string[] {
  if (!Array.isArray(value) || value.length === 0 || !value.every((item) => typeof item === 'string' && item.length > 0)) {
    throw new GradingProviderError('BAD_RESPONSE', 'gpu-preview', '缺少待复核原因')
  }
  return value
}

function boxesOf(value: unknown, width: number, height: number): PixelBox[] {
  if (!Array.isArray(value)) {
    throw new GradingProviderError('BAD_RESPONSE', 'gpu-preview', '区域格式无效')
  }
  return value.map((item): PixelBox => {
    if (!Array.isArray(item) || item.length !== 4 || !item.every(Number.isSafeInteger)) {
      throw new GradingProviderError('BAD_RESPONSE', 'gpu-preview', '区域坐标无效')
    }
    const [left, top, right, bottom] = item
    if (left < 0 || top < 0 || right > width || bottom > height || left >= right || top >= bottom) {
      throw new GradingProviderError('BAD_RESPONSE', 'gpu-preview', '区域坐标超出图像')
    }
    return [left, top, right, bottom]
  })
}

function requirePreviewBody(body: unknown): Record<string, unknown> {
  if (!isRecord(body) || body.status !== 'needs-review' || !positiveInteger(body.width) || !positiveInteger(body.height)) {
    throw new GradingProviderError('BAD_RESPONSE', 'gpu-preview', '返回状态或图像尺寸无效')
  }
  return body
}

export function createGpuPreviewClient(options: GpuPreviewOptions) {
  if (!options.serviceToken || !Number.isFinite(options.timeoutMs) || options.timeoutMs <= 0) {
    throw new Error('GPU 预览服务缺少凭据或有效超时')
  }
  const baseUrl = new URL(options.baseUrl)
  if (baseUrl.protocol !== 'http:' && baseUrl.protocol !== 'https:') {
    throw new Error('GPU 预览服务地址必须使用 HTTP 或 HTTPS')
  }

  async function post(path: string, image: Buffer, contentType: string, preserveEdges = false): Promise<Record<string, unknown>> {
    const form = new FormData()
    form.append('file', new Blob([new Uint8Array(image)], { type: contentType }), 'page')
    if (preserveEdges) {
      form.append('preserve_edges', 'true')
    }
    const response = await fetchProviderJson(new URL(path, baseUrl).toString(), {
      method: 'POST', headers: { 'X-Service-Token': options.serviceToken }, body: form,
    }, options.timeoutMs, 'gpu-preview')
    if (!response.ok) {
      // 方向判定不可靠是独立错误码：提示要用户摆正纸张重拍，而不是当作图片看不清。
      if (response.status === 422 && isRecord(response.body) && response.body.code === 'ORIENTATION_UNCERTAIN') {
        throw new GradingProviderError('ORIENTATION_UNCERTAIN', 'gpu-preview', '方向无法可靠判断')
      }
      throw new GradingProviderError(response.status >= 500 ? 'UNAVAILABLE' : 'REJECTED', 'gpu-preview', `HTTP ${response.status}`)
    }
    return requirePreviewBody(response.body)
  }

  return {
    async enhance(image: Buffer, contentType: string, preserveEdges = false): Promise<GpuEnhancementPreview> {
      const body = await post('/api/v1/enhance', image, contentType, preserveEdges)
      // 图片响应可达数 MB；嵌套重复正则会在 V8 上耗尽调用栈。
      if (typeof body.image_base64 !== 'string' || body.image_base64.length > 40 * 1024 * 1024 ||
        body.image_base64.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(body.image_base64)) {
        throw new GradingProviderError('BAD_RESPONSE', 'gpu-preview', '增强图编码无效')
      }
      const output = Buffer.from(body.image_base64, 'base64')
      if (output.toString('base64') !== body.image_base64) {
        throw new GradingProviderError('BAD_RESPONSE', 'gpu-preview', '增强图编码不是规范 Base64')
      }
      const size = sniffImageSize(output)
      if (!size || size.contentType !== 'image/png' || size.width !== body.width || size.height !== body.height) {
        throw new GradingProviderError('BAD_RESPONSE', 'gpu-preview', '增强图尺寸或格式不符')
      }
      return { status: 'needs-review', image: output, width: size.width, height: size.height, reasons: reasonsOf(body.reasons) }
    },
    async segment(image: Buffer, width: number, height: number): Promise<GpuSegmentationPreview> {
      const body = await post('/api/v1/segment', image, 'image/png')
      if (body.width !== width || body.height !== height || !Array.isArray(body.questions)) {
        throw new GradingProviderError('BAD_RESPONSE', 'gpu-preview', '切题图尺寸或题目列表无效')
      }
      const questions = body.questions.map((question) => {
        if (!isRecord(question) || typeof question.label !== 'string' || !question.label) {
          throw new GradingProviderError('BAD_RESPONSE', 'gpu-preview', '切题候选无效')
        }
        const regions = boxesOf(question.regions, width, height)
        if (regions.length === 0) {
          throw new GradingProviderError('BAD_RESPONSE', 'gpu-preview', '题目缺少区域')
        }
        return { label: question.label, regions, materials: boxesOf(question.materials, width, height) }
      })
      if (!Array.isArray(body.association_suggestions)) {
        throw new GradingProviderError('BAD_RESPONSE', 'gpu-preview', '跨栏建议格式无效')
      }
      const unassigned = boxesOf(body.unassigned, width, height)
      const associationSuggestions = body.association_suggestions.map((suggestion) => {
        if (!isRecord(suggestion) || typeof suggestion.label !== 'string' || !suggestion.label ||
          typeof suggestion.reason !== 'string' || !suggestion.reason) {
          throw new GradingProviderError('BAD_RESPONSE', 'gpu-preview', '跨栏建议无效')
        }
        const [region] = boxesOf([suggestion.region], width, height)
        if (!region) {
          throw new GradingProviderError('BAD_RESPONSE', 'gpu-preview', '跨栏建议缺少区域')
        }
        const matchedQuestions = questions.filter((question) => question.label === suggestion.label)
        const [left, top, right, bottom] = region
        const hasUnassignedRegion = unassigned.some(([x1, y1, x2, y2]) =>
          left >= x1 && top >= y1 && right <= x2 && bottom <= y2)
        if (matchedQuestions.length !== 1 || !hasUnassignedRegion) {
          throw new GradingProviderError('BAD_RESPONSE', 'gpu-preview', '跨栏建议无法关联唯一题目或待归属区域')
        }
        return { label: suggestion.label, region, reason: suggestion.reason }
      })
      if (!Array.isArray(body.continuation_suggestions)) {
        throw new GradingProviderError('BAD_RESPONSE', 'gpu-preview', '跨栏小问建议格式无效')
      }
      const continuationSuggestions = body.continuation_suggestions.map((suggestion) => {
        if (!isRecord(suggestion) || typeof suggestion.parent_label !== 'string' || !suggestion.parent_label ||
          typeof suggestion.label !== 'string' || !suggestion.label || typeof suggestion.reason !== 'string' || !suggestion.reason) {
          throw new GradingProviderError('BAD_RESPONSE', 'gpu-preview', '跨栏小问建议无效')
        }
        const [region] = boxesOf([suggestion.region], width, height)
        if (!region) {
          throw new GradingProviderError('BAD_RESPONSE', 'gpu-preview', '跨栏小问建议缺少区域')
        }
        const matchedQuestions = questions.filter((question) => question.label === suggestion.parent_label)
        const [left, top, right, bottom] = region
        const hasUnassignedRegion = unassigned.some(([x1, y1, x2, y2]) =>
          left >= x1 && top >= y1 && right <= x2 && bottom <= y2)
        const hasParentRegion = matchedQuestions.length === 1 && matchedQuestions[0]!.regions.some(([x1, y1, x2, y2]) =>
          left >= x1 && top >= y1 && right <= x2 && bottom <= y2)
        if (matchedQuestions.length !== 1 || (!hasUnassignedRegion && !hasParentRegion)) {
          throw new GradingProviderError('BAD_RESPONSE', 'gpu-preview', '跨栏小问建议无法关联题目或待归属区域')
        }
        return { parentLabel: suggestion.parent_label, label: suggestion.label, region, reason: suggestion.reason }
      })
      return { status: 'needs-review', width, height, questions, associationSuggestions, continuationSuggestions,
        unassigned, reasons: reasonsOf(body.reasons) }
    },
  }
}
