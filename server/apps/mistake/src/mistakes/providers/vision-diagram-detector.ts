/** 视觉判图适配器：只判断是否依赖图，识别失败或不确定都不得转成无图。 */
import { observeCall, type JsonValue } from '@server/llm'
import type { DiagramDetectionPort } from '../diagram-detection.port'

const PROMPT = [
  '判断这张单题照片中的题目是否依赖题图、图表或表格才能作答。',
  '只是装饰或完全可以仅根据题干作答不算依赖。看不清、不确定则填 null。',
  '只输出 JSON：{"hasDiagram": true 或 false 或 null}。不要识别或复述学生笔迹。',
].join('\n')

/** 假实现不推测图片内容，让测试显式指定结果，避免把未知当无图。 */
export function createFakeDiagramDetector(): DiagramDetectionPort {
  return {
    async detect() {
      return null
    },
  }
}

export function createVisionDiagramDetector(): DiagramDetectionPort {
  return {
    async detect(input) {
      const key = process.env.VISION_API_KEY
      if (!key) {
        throw new Error('MISTAKE_DIAGRAM_DETECTION_NOT_CONFIGURED')
      }
      const model = process.env.VISION_MODEL ?? 'deepseek-flash'
      // 整框可能包含多个独立小题，必须让模型判断当前错题而非邻题。
      const prompt = input.question ? `${PROMPT}\n当前错题题干：${input.question}` : PROMPT
      const baseUrl = (process.env.VISION_BASE_URL ?? 'https://api.deepseek.com').replace(/\/$/, '')
      const result = await observeCall(
        {
          purpose: 'diagram-detection',
          provider: 'deepseek',
          model,
          requestPayload: { user: prompt, params: { temperature: 0 } },
          imageRefs: [{ mimeType: input.contentType, bytes: input.image.length }],
        },
        async () => {
          const response = await fetch(`${baseUrl}/chat/completions`, {
            method: 'POST',
            headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
            signal: AbortSignal.timeout(90_000),
            body: JSON.stringify({
              model,
              messages: [{
                role: 'user',
                content: [
                  { type: 'text', text: prompt },
                  { type: 'image_url', image_url: { url: `data:${input.contentType};base64,${input.image.toString('base64')}` } },
                ],
              }],
              temperature: 0,
            }),
          })
          const payload = await response.json().catch(() => null) as JsonValue
          const body = payload as { choices?: { message?: { content?: unknown } }[] } | null
          return {
            value: { ok: response.ok, content: body?.choices?.[0]?.message?.content },
            httpStatus: response.status,
            responsePayload: payload,
          }
        },
      )
      if (!result.ok) {
        throw new Error('MISTAKE_DIAGRAM_DETECTION_UNAVAILABLE')
      }
      return parseDiagramDetection(result.content)
    },
  }
}

/** 严格区分明确的 true / false 与未知；坏 JSON 视为模型响应异常。 */
export function parseDiagramDetection(content: unknown): boolean | null {
  if (typeof content !== 'string') {
    throw new Error('MISTAKE_DIAGRAM_DETECTION_INVALID')
  }
  let value: unknown
  try {
    value = JSON.parse(content.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim())
  } catch {
    throw new Error('MISTAKE_DIAGRAM_DETECTION_INVALID')
  }
  if (!value || typeof value !== 'object' || !('hasDiagram' in value)) {
    throw new Error('MISTAKE_DIAGRAM_DETECTION_INVALID')
  }
  const hasDiagram = value.hasDiagram
  if (hasDiagram !== null && typeof hasDiagram !== 'boolean') {
    throw new Error('MISTAKE_DIAGRAM_DETECTION_INVALID')
  }
  return hasDiagram
}
