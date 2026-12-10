/** 用本地 HTTP 服务复现慢响应头/正文，验证真实适配器超时会关闭连接。 */
import { readFileSync } from 'node:fs'
import { createServer, type ServerResponse } from 'node:http'
import { once } from 'node:events'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { logger } from '@server/log'
import { withTimeout } from '../src/pipeline/pipeline-stages'
import { providerContext } from '../src/pipeline/provider-context'
import { createVisionGrader } from '../src/pipeline/providers/vision-llm.provider'
import { createGpuPreviewClient } from '../src/pipeline/providers/gpu-preview.provider'

const fixture = readFileSync(new URL('./fixtures/page.png', import.meta.url))
const visionBody = JSON.stringify({ choices: [{ message: { content: '{"frames":[]}' } }] })
const gpuEnhanceBody = JSON.stringify({
  // 尺寸与 image_base64 的实际 PNG 一致，客户端会 sniff 校验。
  status: 'needs-review', width: 640, height: 860, image_base64: fixture.toString('base64'), reasons: ['需复核'],
})

async function serve(run: (url: string, closed: () => boolean) => Promise<void>, mode: 'body' | 'headers' | 'normal') {
  let interrupted = false
  const server = createServer((request, response: ServerResponse) => {
    if (request.url === '/token') {
      response.end('{"access_token":"local-only-token","expires_in":3600}')
      return
    }
    response.on('close', () => {
      if (!response.writableFinished) {
        interrupted = true
      }
    })
    const sendBody = () => {
      response.end(request.url === '/api/v1/enhance' ? gpuEnhanceBody : visionBody)
    }
    if (mode === 'normal') {
      sendBody()
      return
    }
    if (mode === 'body') {
      response.writeHead(200, { 'content-type': 'application/json' })
      response.flushHeaders()
    }
    const timer = setTimeout(sendBody, 300)
    response.on('close', () => clearTimeout(timer))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') {
    throw new Error('本地测试服务没有端口')
  }
  try {
    await run(`http://127.0.0.1:${address.port}`, () => interrupted)
  } finally {
    server.closeAllConnections()
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe.each(['vision', 'gpu'] as const)('%s 请求期限', (provider) => {
  function invoke(url: string, timeoutMs: number) {
    if (provider === 'vision') {
      return createVisionGrader({ baseUrl: url, apiKey: 'local-secret', model: 'test', timeoutMs })
        .grade({ subject: 'MATH', frames: [] })
    }
    return createGpuPreviewClient({ baseUrl: url, serviceToken: 'local-secret', timeoutMs })
      .enhance(fixture, 'image/png')
  }

  it.each(['headers', 'body'] as const)('等待 %s 超时后真正关闭请求连接', async (mode) => {
    await serve(async (url, closed) => {
      await expect(invoke(url, 60)).rejects.toMatchObject({ kind: 'TIMEOUT' })
      // abort 已拒绝调用，但服务端 close 事件可能下一轮事件循环才到达。
      await vi.waitFor(() => expect(closed()).toBe(true), { timeout: 300, interval: 10 })
    }, mode)
  })

  it('流水线先到期时取消适配器的长期限请求，而非仅停止等待', async () => {
    await serve(async (url, closed) => {
      await expect(withTimeout(() => invoke(url, 1_000), 60, 'preprocess'))
        .rejects.toMatchObject({ kind: 'TIMEOUT' })
      await vi.waitFor(() => expect(closed()).toBe(true), { timeout: 300, interval: 10 })
    }, 'body')
  })

  it('日志关联报告与阶段，不能包含请求凭据或图片', async () => {
    const log = vi.spyOn(logger, 'info').mockImplementation(() => {})
    await serve(async (url) => {
      await providerContext.run({ reportId: 'report-local', attemptNo: 2 }, () =>
        withTimeout(() => invoke(url, 500), 500, 'grade'))
      const output = JSON.stringify(log.mock.calls)
      expect(output).toContain('report-local')
      expect(output).toContain('grade')
      expect(output).toContain('headers')
      expect(output).not.toContain('local-secret')
      expect(output).not.toContain('local-only-token')
      expect(output).not.toContain('http://')
    }, 'normal')
  })

  it('期限内返回完整正文仍可解析', async () => {
    await serve(async (url) => {
      const result = await invoke(url, 500)
      if (provider === 'vision') {
        expect(result).toMatchObject({ subject: 'MATH', frames: [] })
      } else {
        expect(result).toMatchObject({ width: 640, height: 860, reasons: ['需复核'] })
      }
    }, 'normal')
  })
})
