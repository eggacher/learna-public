/** GPU 预览客户端必须保留待复核语义并拒绝非法区域。 */
import { createServer, type Server } from 'node:http'
import { afterEach, describe, expect, it } from 'vitest'
import { createGpuPreviewClient } from '../src/pipeline/providers/gpu-preview.provider'
import { prepareGpuReview } from '../src/pipeline/providers/gpu-preview-regions'

const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64')
let server: Server | undefined

afterEach(async () => {
  if (server) {
    await new Promise<void>((resolve, reject) => server!.close((error) => error ? reject(error) : resolve()))
    server = undefined
  }
})

async function startServer(
  segmentBody: unknown,
  enhancedImage = image,
  onBody?: (path: string, body: string) => void,
  enhanceFailure?: { status: number; body: unknown },
): Promise<string> {
  server = createServer((request, response) => {
    if (request.headers['x-service-token'] !== 'test-token') {
      response.writeHead(401).end()
      return
    }
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => chunks.push(chunk))
    request.on('end', () => {
      onBody?.(request.url ?? '', Buffer.concat(chunks).toString('latin1'))
      response.setHeader('content-type', 'application/json')
      if (request.url === '/api/v1/enhance' && enhanceFailure) {
        response.writeHead(enhanceFailure.status)
        response.end(JSON.stringify(enhanceFailure.body))
        return
      }
      response.end(JSON.stringify(request.url === '/api/v1/enhance'
        ? { status: 'needs-review', width: 1, height: 1, image_base64: enhancedImage.toString('base64'), reasons: ['需复核'] }
        : segmentBody))
    })
  })
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') {
    throw new Error('测试服务地址无效')
  }
  return `http://127.0.0.1:${address.port}`
}

describe('GPU 图像预览客户端', () => {
  it('仅在用户选择保留边缘时向增强服务传入开关', async () => {
    const requests: string[] = []
    const baseUrl = await startServer({}, image, (path, body) => {
      if (path === '/api/v1/enhance') requests.push(body)
    })
    const client = createGpuPreviewClient({ baseUrl, serviceToken: 'test-token', timeoutMs: 5000 })
    await client.enhance(image, 'image/png')
    await client.enhance(image, 'image/png', true)
    expect(requests[0]).not.toContain('name="preserve_edges"')
    expect(requests[1]).toContain('name="preserve_edges"')
    expect(requests[1]).toContain('\r\n\r\ntrue\r\n')
  })

  it('保留待复核结果与增强图坐标', async () => {
    const baseUrl = await startServer({
      status: 'needs-review', width: 1, height: 1,
      questions: [{ label: '1', regions: [[0, 0, 1, 1]], materials: [] }],
      unassigned: [[0, 0, 1, 1]], reasons: ['需复核'],
      association_suggestions: [{ label: '1', region: [0, 0, 1, 1], reason: '待确认' }],
      continuation_suggestions: [{ parent_label: '1', label: '1(2)', region: [0, 0, 1, 1], reason: '待确认' }],
    })
    const client = createGpuPreviewClient({ baseUrl, serviceToken: 'test-token', timeoutMs: 5000 })
    const enhanced = await client.enhance(image, 'image/png')
    expect(enhanced.image.equals(image)).toBe(true)
    const segmented = await client.segment(enhanced.image, enhanced.width, enhanced.height)
    expect(segmented.questions[0]?.regions).toEqual([[0, 0, 1, 1]])
    expect(segmented.associationSuggestions[0]?.region).toEqual([0, 0, 1, 1])
    expect(segmented.continuationSuggestions[0]?.label).toBe('1(2)')
    expect(segmented.reasons).toEqual(['需复核'])
    const review = await prepareGpuReview(client, image, 'image/png')
    expect(review.image.equals(image)).toBe(true)
    expect(review.regions.status).toBe('needs-review')
    expect(review.regions.questions[0]?.regions).toEqual([{ x: 0, y: 0, width: 100, height: 100 }])
    expect(review.regions.associationSuggestions[0]?.region).toEqual({ x: 0, y: 0, width: 100, height: 100 })
  })

  it('拒绝越界坐标', async () => {
    const baseUrl = await startServer({
      status: 'needs-review', width: 1, height: 1,
      questions: [{ label: '1', regions: [[0, 0, 2, 1]], materials: [] }],
      unassigned: [], reasons: ['需复核'], association_suggestions: [], continuation_suggestions: [],
    })
    const client = createGpuPreviewClient({ baseUrl, serviceToken: 'test-token', timeoutMs: 5000 })
    await expect(client.segment(image, 1, 1)).rejects.toMatchObject({ kind: 'BAD_RESPONSE' })
  })

  it('可校验多 MB 增强图而不耗尽调用栈', async () => {
    const largeImage = Buffer.concat([image, Buffer.alloc(4_000_000)])
    const baseUrl = await startServer({}, largeImage)
    const client = createGpuPreviewClient({ baseUrl, serviceToken: 'test-token', timeoutMs: 5000 })
    const enhanced = await client.enhance(image, 'image/png')
    expect(enhanced.image.length).toBe(largeImage.length)
  })

  it('拒绝未归属区域之外的跨栏建议', async () => {
    const baseUrl = await startServer({
      status: 'needs-review', width: 1, height: 1,
      questions: [{ label: '1', regions: [[0, 0, 1, 1]], materials: [] }],
      unassigned: [], reasons: ['需复核'],
      association_suggestions: [{ label: '1', region: [0, 0, 1, 1], reason: '待确认' }],
      continuation_suggestions: [],
    })
    const client = createGpuPreviewClient({ baseUrl, serviceToken: 'test-token', timeoutMs: 5000 })
    await expect(client.segment(image, 1, 1)).rejects.toMatchObject({ kind: 'BAD_RESPONSE' })
  })

  it('拒绝未明确标记待复核的响应', async () => {
    const baseUrl = await startServer({ status: 'ready', width: 1, height: 1, questions: [], unassigned: [], reasons: [] })
    const client = createGpuPreviewClient({ baseUrl, serviceToken: 'test-token', timeoutMs: 5000 })
    await expect(client.segment(image, 1, 1)).rejects.toMatchObject({ kind: 'BAD_RESPONSE' })
  })

  it('方向判定不可靠时保留独立错误类别', async () => {
    const baseUrl = await startServer({}, image, undefined, {
      status: 422, body: { code: 'ORIENTATION_UNCERTAIN', detail: '图片方向无法可靠判断' },
    })
    const client = createGpuPreviewClient({ baseUrl, serviceToken: 'test-token', timeoutMs: 5000 })
    await expect(client.enhance(image, 'image/png')).rejects.toMatchObject({ kind: 'ORIENTATION_UNCERTAIN' })
  })

  it('其他 422 仍按拒答处理', async () => {
    const baseUrl = await startServer({}, image, undefined, { status: 422, body: { detail: '图片无法解码' } })
    const client = createGpuPreviewClient({ baseUrl, serviceToken: 'test-token', timeoutMs: 5000 })
    await expect(client.enhance(image, 'image/png')).rejects.toMatchObject({ kind: 'REJECTED' })
  })
})
