/** 模型流按真实字节分片解析，不能丢中文或把截断误认为成功。 */
import { describe, expect, it } from 'vitest'
import { readChatStream } from '../src/tutor/pipeline/providers/chat-stream'

function bytesStream(text: string): ReadableStream<Uint8Array> {
  const bytes = new TextEncoder().encode(text)
  let index = 0
  return new ReadableStream({
    pull(controller) {
      if (index === bytes.length) {
        controller.close()
      } else {
        controller.enqueue(bytes.slice(index, ++index))
      }
    },
  })
}

describe('模型响应流', () => {
  it('逐字节抵达时保留中文、跨块 CRLF 和事件顺序', async () => {
    const stream = bytesStream(': keepalive\r\n\r\ndata: {"choices":[{"delta":{"content":"第一步"}}]}\r\n\r\ndata: {"choices":[{"delta":{"content":"第二步"}}]}\n\ndata: [DONE]\n\n')
    const result: string[] = []
    for await (const piece of readChatStream(stream)) {
      result.push(piece)
    }
    expect(result).toEqual(['第一步', '第二步'])
  })

  it('未收到结束标记就断流时明确失败，不把部分答案当成功', async () => {
    const stream = bytesStream('data: {"choices":[{"delta":{"content":"未完成"}}]}\n\n')
    const read = async () => {
      for await (const piece of readChatStream(stream)) {
        expect(piece).toBe('未完成')
      }
    }
    await expect(read()).rejects.toThrow('CHAT_STREAM_INCOMPLETE')
  })
})
