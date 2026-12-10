/**
 * 真实拍照听写提取（S26）：视觉模型只做 OCR——把图上的词条逐条抄出来。
 *
 * 纪律：不补词、不改拼写、不猜释义；分不出是不是词表就回答 false（宁可少一次入口）。
 * 失败直接抛给调用方折叠成 UNAVAILABLE，不在适配器里编造空词表。
 */
import type { PhotoDictationExtraction, PhotoDictationInput, PhotoDictationPort } from '../photo-dictation.port'
import { callChatCompletion } from './llm-chat'

const SYSTEM = [
  '你是词表抄写器（支持中文生字词与英文单词、词组、句子）。只输出严格 JSON，不要解释。',
  '任务：把图片里要听写的词条逐条照抄出来，并判断这张图是不是一页词表。',
  '纪律：',
  '- 只抄图上真实存在的词条，不补词、不联想同义/同类词、不改拼写（图上写错就照抄错拼写）；',
  '- 释义只在图上有时才抄，没有就留空串，不要自己翻译；',
  '- 页眉、页码、章节名不是词条；',
  '- 如果图上不是词表（例如数学题、课文段落），looksLikeWordList 为 false 且 words 为空。',
  '返回：{"looksLikeWordList":boolean,"confidence":number,"words":[{"word":"...","meaning":"..."}],"reason":string}',
  'confidence 是 0 到 1 之间的小数，表示「这是一页可听写词表」的把握。',
].join('\n')

export function createLlmPhotoDictation(): PhotoDictationPort {
  return {
    async extract(input: PhotoDictationInput): Promise<PhotoDictationExtraction> {
      // 模型名必须跟端点走：下面的请求发往 VISION_BASE_URL，所以只认视觉链路的 VISION_MODEL。
      // 不能借教辅抽取的 EXTRACTION_MODEL——那条链有自己的 EXTRACTION_BASE_URL，两边一旦指向不同供应商，
      // 名字对不上就会吃供应商的 invalid_request_error。
      const model = process.env.VISION_MODEL ?? 'deepseek-flash'
      const raw = await callChatCompletion({
        system: SYSTEM,
        user: '请抄出这张图里要听写的词条，并按约定返回 JSON。',
        model,
        temperature: 0,
        purpose: 'dictation-extract',
        images: [{ mimeType: input.mimeType || 'image/png', base64: input.base64 }],
      })
      const parsed = parseExtraction(raw)
      if (!parsed) {
        throw new Error('PHOTO_DICTATION_BAD_OUTPUT')
      }
      return parsed
    },
  }
}

/**
 * 严格解析：认不出的字段不猜测、不清洗单词原文；整条不合法就抛错走 UNAVAILABLE。
 * 模型偶尔把 JSON 包在 ```json 围栏里：先 trim 再剥围栏，围栏后面跟着换行也算围栏，不因此把合法输出判成失败。
 */
export function parseExtraction(raw: string): PhotoDictationExtraction | null {
  const withoutFence = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/```$/, '').trim()
  let parsed: unknown
  try {
    parsed = JSON.parse(withoutFence)
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object') {
    return null
  }
  const data = parsed as Record<string, unknown>
  if (typeof data.looksLikeWordList !== 'boolean') {
    return null
  }
  const confidence = typeof data.confidence === 'number' && Number.isFinite(data.confidence)
    ? Math.min(Math.max(data.confidence, 0), 1)
    : 0
  const words = Array.isArray(data.words)
    ? data.words
      .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
      .map((item) => ({
        word: typeof item.word === 'string' ? item.word.trim() : '',
        meaning: typeof item.meaning === 'string' ? item.meaning.trim() : '',
      }))
      .filter((item) => item.word.length > 0)
    : []
  return {
    looksLikeWordList: data.looksLikeWordList,
    confidence,
    words,
    ...(typeof data.reason === 'string' && data.reason.trim() ? { reason: data.reason.trim() } : {}),
  }
}
