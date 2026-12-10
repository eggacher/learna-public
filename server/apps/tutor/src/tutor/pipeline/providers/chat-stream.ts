/** 解析 OpenAI 兼容 SSE：按字节增量解码，允许网络块拆开 UTF-8 和事件边界。 */
export async function* readChatStream(
  stream: ReadableStream<Uint8Array>,
  onUsage?: (usage: { promptTokens?: number; completionTokens?: number }) => void,
): AsyncGenerator<string> {
  const reader = stream.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let completed = false
  try {
    while (!completed) {
      const chunk = await reader.read()
      buffer += decoder.decode(chunk.value, { stream: !chunk.done })
      buffer = buffer.replace(/\r\n/g, '\n')
      let boundary = buffer.indexOf('\n\n')
      while (boundary >= 0) {
        const event = buffer.slice(0, boundary)
        buffer = buffer.slice(boundary + 2)
        const data = event.split('\n').filter(line => line.startsWith('data:'))
          .map(line => line.slice(5).trimStart()).join('\n')
        if (data === '[DONE]') {
          completed = true
          break
        }
        if (data) {
          const body: unknown = JSON.parse(data)
          if (body && typeof body === 'object' && 'error' in body) {
            throw new Error('CHAT_STREAM_PROVIDER_ERROR')
          }
          const usage = (body as { usage?: { prompt_tokens?: unknown; completion_tokens?: unknown } }).usage
          if (usage && onUsage) {
            onUsage({
              promptTokens: typeof usage.prompt_tokens === 'number' ? usage.prompt_tokens : undefined,
              completionTokens: typeof usage.completion_tokens === 'number' ? usage.completion_tokens : undefined,
            })
          }
          const choices = (body as { choices?: { delta?: { content?: unknown } }[] }).choices
          const content = choices?.[0]?.delta?.content
          if (typeof content === 'string' && content) {
            yield content
          }
        }
        boundary = buffer.indexOf('\n\n')
      }
      if (chunk.done) {
        break
      }
    }
    if (!completed) {
      throw new Error('CHAT_STREAM_INCOMPLETE')
    }
  } finally {
    await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
}
