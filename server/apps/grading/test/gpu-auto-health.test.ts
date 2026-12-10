/**
 * GPU 档切题候选的健康判据与适配器转换（S11 U1）。
 * 判据是自动批改的安全闸门：漏题、断号、截断的页面必须降级请家长核对，
 * 而不是静默判完——这里把判据的每条边界钉死。
 */
import { createServer, type Server } from 'node:http'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { createGpuAutoProviders, evaluateCutHealth } from '../src/pipeline/providers/gpu-auto.provider'
import type { CutQuestion } from '../src/pipeline/ports'

const PNG_BYTES = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'page.png'))
let server: Server | undefined

afterEach(async () => {
  if (server) {
    await new Promise<void>((resolve, reject) => server!.close((error) => error ? reject(error) : resolve()))
    server = undefined
  }
})

/** 本地 stub：enhance/segment 都回固定 JSON，不解析 multipart 请求体。 */
async function startGpuStub(segmentBody: unknown): Promise<string> {
  server = createServer((request, response) => {
    if (request.headers['x-service-token'] !== 'stub-token') {
      response.writeHead(401).end()
      return
    }
    response.setHeader('content-type', 'application/json')
    response.end(JSON.stringify(request.url === '/api/v1/enhance'
      // 尺寸必须与 image_base64 实际 PNG 一致，客户端会 sniff 校验。
      ? { status: 'needs-review', width: 640, height: 860, image_base64: PNG_BYTES.toString('base64'), reasons: ['增强完成，请复核'] }
      : segmentBody))
  })
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') {
    throw new Error('测试服务地址无效')
  }
  return `http://127.0.0.1:${address.port}`
}

/** 构造带题号的候选；box 数值不影响判据，只看 label。 */
function cutWithLabel(label: string): CutQuestion {
  return { label, box: { x: 0, y: 0, width: 10, height: 10 } }
}

describe('GPU 切题健康判据（S11 U1）', () => {
  it('连续题号且无告警：直接通过', () => {
    expect(evaluateCutHealth({
      cuts: ['1', '2', '3', '4'].map(cutWithLabel),
      warnings: [],
    })).toEqual({ ok: true })
  })

  it('普通题号断档（漏检第 3 题）：不通过', () => {
    const verdict = evaluateCutHealth({ cuts: ['1', '2', '4'].map(cutWithLabel), warnings: [] })
    expect(verdict).toMatchObject({ ok: false })
    if (!verdict.ok) expect(verdict.reason).toContain('题号不连续')
  })

  it('「大题、小题」拼接形按开头数字取主号', () => {
    expect(evaluateCutHealth({
      cuts: ['1', '2', '3、1', '4'].map(cutWithLabel),
      warnings: [],
    })).toEqual({ ok: true })
  })

  it('同一主号出现两个候选（疑似重复切题）：不通过', () => {
    expect(evaluateCutHealth({
      cuts: ['1', '2', '3、1', '3、2'].map(cutWithLabel),
      warnings: [],
    })).toMatchObject({ ok: false })
  })

  it('例题与普通题各自连续：通过', () => {
    expect(evaluateCutHealth({
      cuts: ['例1', '例2', '1', '2'].map(cutWithLabel),
      warnings: [],
    })).toEqual({ ok: true })
  })

  it('例题断号：不通过', () => {
    expect(evaluateCutHealth({
      cuts: ['例1', '例3'].map(cutWithLabel),
      warnings: [],
    })).toMatchObject({ ok: false })
  })

  it('零候选：不通过', () => {
    expect(evaluateCutHealth({ cuts: [], warnings: [] })).toMatchObject({ ok: false })
  })

  it('截断类告警：不通过', () => {
    const verdict = evaluateCutHealth({
      cuts: ['1'].map(cutWithLabel),
      warnings: ['检测到文字紧贴图片边缘，可能存在内容截断，请对照原图核对'],
    })
    expect(verdict).toMatchObject({ ok: false })
    if (!verdict.ok) expect(verdict.reason).toContain('截断')
  })

  it('非截断的常规复核提示：不拦自动批改', () => {
    expect(evaluateCutHealth({ cuts: ['1'].map(cutWithLabel), warnings: ['部分字迹较浅，请复核'] })).toEqual({ ok: true })
  })

  it('超过 40 题但连续时不因数量提示遗漏', () => {
    const labels = Array.from({ length: 41 }, (_: unknown, index: number) => String(index + 1))
    expect(evaluateCutHealth({ cuts: labels.map(cutWithLabel), warnings: [] })).toEqual({ ok: true })
  })

  it('括号小题连续时不提示遗漏', () => {
    expect(evaluateCutHealth({ cuts: ['(1)', '（2）', '(3)'].map(cutWithLabel), warnings: [] })).toEqual({ ok: true })
  })

  it('解析不出题号的候选：不通过', () => {
    expect(evaluateCutHealth({ cuts: ['1', '第？题'].map(cutWithLabel), warnings: [] })).toMatchObject({ ok: false })
  })
})

describe('GPU 自动档适配器（S11 U1）', () => {
  it('切题候选带题号、内容区域与降级复核候选（百分比坐标）', async () => {
    // stub 页面 640×860 像素，候选框 (0,0)-(320,860) 应换算成百分比 x=0 y=0 w=50 h=100。
    const baseUrl = await startGpuStub({
      status: 'needs-review', width: 640, height: 860,
      questions: [
        { label: '1', regions: [[0, 0, 320, 860]], materials: [[320, 0, 640, 860]] },
        { label: '2', regions: [[0, 0, 640, 430]], materials: [] },
      ],
      unassigned: [[0, 0, 160, 215]],
      reasons: ['部分区域待归属'],
      association_suggestions: [{ label: '1', region: [0, 0, 160, 215], reason: '待确认' }],
      continuation_suggestions: [{ parent_label: '1', label: '1(2)', region: [0, 0, 160, 215], reason: '待确认' }],
    })
    const { processor, paperCut } = createGpuAutoProviders({ baseUrl, serviceToken: 'stub-token', timeoutMs: 5000 })
    const enhanced = await processor.preprocess({ image: PNG_BYTES, contentType: 'image/png' })
    expect(enhanced.code).toBe('gpu-enhance')
    expect(enhanced.warnings).toEqual(['增强完成，请复核'])
    const result = await paperCut.cut({ image: enhanced.image, contentType: enhanced.contentType, width: 640, height: 860 })
    expect(result.cuts.map((cut) => cut.label)).toEqual(['1', '2'])
    expect(result.cuts[0]?.box).toEqual({ x: 0, y: 0, width: 50, height: 100 })
    expect(result.cuts[0]?.contentRegions).toEqual({
      regions: [{ x: 0, y: 0, width: 50, height: 100 }],
      materials: [{ x: 50, y: 0, width: 50, height: 100 }],
    })
    expect(result.warnings).toEqual(['部分区域待归属'])
    expect(result.review?.status).toBe('needs-review')
    expect(result.review?.unassigned).toEqual([{ x: 0, y: 0, width: 25, height: 25 }])
    expect(result.review?.enhancementReasons).toEqual([])
    expect(result.review?.continuationSuggestions[0]?.parentLabel).toBe('1')
  })
})
