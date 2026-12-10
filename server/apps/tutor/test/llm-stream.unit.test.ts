/** 真正消费供应商增量：首句必须早于供应商结束，且不能展示半截公式。 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { TutorGeneratorInput } from '../src/tutor/pipeline/generator.port'
import { createLlmGenerator } from '../src/tutor/pipeline/providers/llm-generator'

const input: TutorGeneratorInput = {
  intent: 'QUESTION', emotionLevel: 'NONE',
  session: { type: 'GENERAL_CHAT', taskTitle: null, subject: null, rollingSummary: null },
  message: { text: '分数怎么加？', stillStuck: false, hasImage: false, image: null },
  history: [], retrieval: null, materials: null, dictation: null, projection: null, webSearch: null,
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('真实生成器流式输出', () => {
  it('首句在供应商结束前发出，未闭合公式不发出', async () => {
    vi.stubEnv('VISION_API_KEY', 'test-key')
    let controller: ReadableStreamDefaultController<Uint8Array> | undefined
    const stream = new ReadableStream<Uint8Array>({ start(value) { controller = value } })
    vi.stubGlobal('fetch', vi.fn(async () => new Response(stream, { status: 200 })))
    const encoder = new TextEncoder()
    const send = (content: string) => controller!.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`))
    const pieces: string[] = []
    const result = createLlmGenerator().generate(input, async (_field, value) => { pieces.push(value) })
    await vi.waitFor(() => expect(controller).toBeDefined())
    send('{"text":"先通分。再算 $1+')
    await vi.waitFor(() => expect(pieces).toEqual(['先通分。']))
    send('2$。","fullSolution":null}')
    controller!.enqueue(encoder.encode('data: [DONE]\n\n'))
    controller!.close()
    expect((await result).text).toBe('先通分。再算 $1+2$。')
    expect(pieces.at(-1)).toBe('先通分。再算 $1+2$。')
  })
})
