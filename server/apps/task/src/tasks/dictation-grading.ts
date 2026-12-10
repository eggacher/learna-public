/**
 * 纸笔听写拍照批改（S14）：VLM 逐位转写孩子手写内容 + 服务端规则判对。
 * 判分纪律（ADR-0002 精神）：VLM 只做「认字」，对错由规则判定——证据链可解释，
 * 不把判断力外包给模型。
 */
import { Injectable } from '@nestjs/common'
import { ProblemError } from '@server/http'
import { saveObservation, type JsonValue } from '@server/llm'
import type { DictationTaskPayload } from '@learna/contracts'

/** 逐位转写结果：index 从 1 起对齐词表顺序，written 原样保留拼写错误。 */
export interface TranscribedItem {
  index: number
  written: string
}

/** 归一化：与 App 端 apps/mobile/lib/dictation.ts 同规则（双份实现，改一处必须同步另一处）。 */
export function normalizeDictationAnswer(answer: string): string {
  return answer
    .toLowerCase()
    .trim()
    .replace(/[’']/g, "'")
    .replace(/[-–—_]+/g, ' ')
    .replace(/[.,!?;:、。，！？；：]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** 规则判分：归一化后全等才算对——容错只针对书写变体，拼写错了就是错了。 */
export function isDictationCorrect(answer: string, expected: string): boolean {
  return normalizeDictationAnswer(answer) === normalizeDictationAnswer(expected)
}

/** 批改词表解析：缺省=快照全量；给定则必须是有序非重子集（页内勾选/随机序），返回同序词条。
 * multipart 文本字段以 JSON 字符串到达，这里一并接受数组或字符串。 */
export function resolveGradingWordList(
  payload: DictationTaskPayload,
  entryIdsBody: unknown,
): { entryId: string; word: string; meaning: string }[] {
  if (entryIdsBody === undefined || entryIdsBody === null) {
    return payload.words.map((word) => ({ entryId: word.entryId, word: word.word, meaning: word.meaning }))
  }
  if (typeof entryIdsBody === 'string') {
    try {
      entryIdsBody = JSON.parse(entryIdsBody)
    } catch {
      throw new ProblemError(400, 'TASK_DICTATION_GRADE_WORDS_INVALID', '批改词条列表格式错误')
    }
  }
  if (!Array.isArray(entryIdsBody) || entryIdsBody.length === 0) {
    throw new ProblemError(400, 'TASK_DICTATION_GRADE_WORDS_INVALID', '批改词条列表不能为空')
  }
  const byId = new Map(payload.words.map((word) => [word.entryId, word]))
  const seen = new Set<string>()
  return entryIdsBody.map((rawId: unknown) => {
    const entryId = String(rawId ?? '')
    const entry = byId.get(entryId)
    if (!entry) {
      throw new ProblemError(400, 'TASK_DICTATION_GRADE_WORDS_INVALID', '批改词条不在词表里')
    }
    if (seen.has(entryId)) {
      throw new ProblemError(400, 'TASK_DICTATION_GRADE_WORDS_INVALID', '批改词条重复')
    }
    seen.add(entryId)
    return { entryId: entry.entryId, word: entry.word, meaning: entry.meaning }
  })
}

/** 校验文件签名与声明类型相符（与 photo-recognition 同一白名单）。 */
function hasExpectedImageSignature(buffer: Buffer, mimeType: string): boolean {
  if (mimeType === 'image/jpeg') {
    return buffer.length >= 4 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff
  }
  if (mimeType === 'image/png') {
    return buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  }
  if (mimeType === 'image/webp') {
    return buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP'
  }
  return false
}

/**
 * 下一页从第几格接着编号：取本页最后一个「真写了内容」的位置。
 * 末尾空白格算没用掉——否则中间漏写一格会让下一页整体前移，把对的答案判成错。
 */
export function nextPageStartIndex(currentStart: number, items: TranscribedItem[]): number {
  return items
    .filter((item) => item.written !== '')
    .reduce((maxIndex, item) => Math.max(maxIndex, item.index), currentStart)
}

@Injectable()
export class DictationGradingService {
  /**
   * 拍照转写：照片 + 有序词表 → VLM 逐位返回孩子手写内容（不判对）。
   * 漏位按「没写」处理（written 空串 → 后续判错），一处没认出不能毁掉整次批改。
   */
  async transcribePaper(
    image: { buffer: Buffer; mimetype: string } | undefined,
    words: { word: string }[],
    page: { pageNumber: number; totalPages: number; startIndex: number } = { pageNumber: 1, totalPages: 1, startIndex: 0 },
  ): Promise<TranscribedItem[]> {
    if (!image || !image.buffer.length || image.buffer.length > 2_500_000 || !hasExpectedImageSignature(image.buffer, image.mimetype)) {
      throw new ProblemError(400, 'TASK_DICTATION_PHOTO_INVALID', '请提供不超过 2.5 MB 的 JPEG、PNG 或 WebP 图片')
    }
    const key = process.env.VISION_API_KEY
    if (!key) {
      throw new ProblemError(503, 'TASK_DICTATION_PHOTO_NOT_CONFIGURED', '拍照批改暂不可用')
    }

    // 本页从第 startIndex+1 格起：多页时只列剩下的位置，让模型接着上一页编号
    const remaining = words.slice(page.startIndex)
    const wordList = remaining.map((item, position) => `${page.startIndex + position + 1}. ${item.word}`).join('\n')
    const pageHint = page.totalPages > 1
      ? `这是第 ${page.pageNumber} 页（共 ${page.totalPages} 页），本页格子接着上一页继续写，从第 ${page.startIndex + 1} 格开始编号。\n`
      : ''
    const hasChinese = words.some((item) => /[\u4e00-\u9fff]/.test(item.word))
    const model = process.env.VISION_MODEL ?? 'deepseek-flash'
    // 词表只用来定位格子（对齐全靠 index），必须明令禁止拿它补字：
    // 2026-12-02 真机出现「纸上只有平/立，成绩却是平整/耸立」的误勾，S28 复盘；
    // 去掉词表会整体串位（实测错位 1~2 格），所以保留词表 + 加严转写纪律。
    const prompt = hasChinese
      ? `${pageHint}这是孩子按顺序听写的中文纸面照片。本次听写共 ${words.length} 个位置，本页涉及的位置顺序如下：\n${wordList}\n\n上面的词表只用来确定第几格，绝不能当成核对或补全的依据。逐位转写格子里真实出现的汉字笔画：\n- 格子里写了几个字就写几个字，只写了一个「平」就返回「平」，不许补成「平整」；\n- 格子是空的、或只有拼音没有汉字，written 用空字符串；\n- 上方拼音一律忽略，不得用它推断或补全汉字；\n- 涂改后无法辨认，written 用 "?"；\n- 不许纠正错别字，不许判对错。\n返回 JSON {"items":[{"index":${page.startIndex + 1},"written":"第 ${page.startIndex + 1} 格看到的内容"},{"index":${page.startIndex + 2},"written":"…"}]}，items 必须覆盖第 ${page.startIndex + 1} 到第 ${words.length} 个位置。`
      : `${pageHint}这是孩子按顺序听写的英语纸面照片。本次听写共 ${words.length} 个位置，本页涉及的位置顺序如下：\n${wordList}\n\n上面的词表只用来确定第几格，绝不能当成核对或补全的依据。逐位转写格子里真实出现的内容：\n- 格子里写了多少字母就返回多少，拼错就按错的写，不许补成正确单词；\n- 格子是空的，written 用空字符串；\n- 涂改后无法辨认，written 用 "?"；\n- 不许判对错。\n返回 JSON {"items":[{"index":${page.startIndex + 1},"written":"第 ${page.startIndex + 1} 格看到的内容"},{"index":${page.startIndex + 2},"written":"…"}]}，items 必须覆盖第 ${page.startIndex + 1} 到第 ${words.length} 个位置。`
    const startedAt = Date.now()
    // S19 P0：转写调用记账，图片只留 MIME 与字节数
    const details = {
      purpose: 'task-dictation-transcribe',
      provider: 'deepseek',
      model,
      requestPayload: { system: null, user: prompt, params: { responseFormat: 'json_object' } },
      imageRefs: [{ mimeType: image.mimetype, bytes: image.buffer.length }],
    }
    let response: Response
    try {
      response = await fetch(`${(process.env.VISION_BASE_URL ?? 'https://api.deepseek.com').replace(/\/$/, '')}/chat/completions`, {
        method: 'POST',
        headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
        signal: AbortSignal.timeout(120_000),
        body: JSON.stringify({
          model,
          response_format: { type: 'json_object' },
          messages: [{
            role: 'user',
            content: [
              { type: 'text', text: prompt },
              { type: 'image_url', image_url: { url: `data:${image.mimetype};base64,${image.buffer.toString('base64')}` } },
            ],
          }],
          // 与拍照识别/批改判题共用同一套供应商配置（思考开关等），行为才不会飘。
          ...visionExtraParams(),
        }),
      })
    } catch (cause) {
      await saveObservation({
        ...details,
        status: cause instanceof Error && (cause.name === 'TimeoutError' || cause.name === 'AbortError') ? 'TIMEOUT' : 'ERROR',
        latencyMs: Date.now() - startedAt,
        errorSummary: cause instanceof Error ? cause.message.slice(0, 500) : 'UNKNOWN',
      })
      throw new ProblemError(502, 'TASK_DICTATION_GRADE_PROVIDER_UNAVAILABLE', '批改服务暂不可用，请重试')
    }
    if (!response.ok) {
      const detail = (await response.text().catch(() => '')).slice(0, 200)
      await saveObservation({
        ...details,
        status: 'ERROR',
        latencyMs: Date.now() - startedAt,
        httpStatus: response.status,
        errorSummary: `HTTP_${response.status}`,
        responsePayload: { detail } as JsonValue,
      })
      throw new ProblemError(502, 'TASK_DICTATION_GRADE_PROVIDER_ERROR', '批改服务返回错误，请重试')
    }
    await saveObservation({
      ...details,
      status: 'OK',
      latencyMs: Date.now() - startedAt,
      httpStatus: response.status,
      // 留存原始转写：出现「凭空补字」时可直接对照纸面，不必再去手机缓存里翻照片
      responsePayload: { raw: await response.clone().text().then((text) => text.slice(0, 4000)).catch(() => '') } as JsonValue,
    })
    let result: unknown
    try {
      result = await response.json()
    } catch {
      throw new ProblemError(502, 'TASK_DICTATION_GRADE_PROVIDER_ERROR', '批改服务返回错误，请重试')
    }
    if (!result || typeof result !== 'object' || !('choices' in result) || !Array.isArray((result as { choices: unknown }).choices)) {
      throw new ProblemError(502, 'TASK_DICTATION_GRADE_RESULT_INVALID', '批改结果格式错误，请重试')
    }
    const first = (result as { choices: { message?: { content?: unknown }; finish_reason?: unknown }[] }).choices[0]
    if (first?.finish_reason !== 'stop') {
      throw new ProblemError(502, 'TASK_DICTATION_GRADE_RESULT_INVALID', '批改结果不完整，请重试')
    }
    return parseTranscription(first.message?.content, words.length, page.startIndex)
  }

  /** 转写结果 → 逐词成绩：漏位补空串（判错），越界 index 忽略。 */
  gradeWords(
    transcription: TranscribedItem[],
    words: { entryId: string; word: string; meaning: string }[],
  ): { entryId: string; word: string; meaning: string; written: string; correct: boolean }[] {
    const writtenByIndex = new Map<number, string>()
    for (const item of transcription) {
      if (Number.isInteger(item.index) && item.index >= 1 && item.index <= words.length) {
        writtenByIndex.set(item.index, item.written)
      }
    }
    return words.map((entry, position) => {
      const written = writtenByIndex.get(position + 1) ?? ''
      return {
        entryId: entry.entryId,
        word: entry.word,
        meaning: entry.meaning,
        written,
        correct: written !== '' && isDictationCorrect(written, entry.word),
      }
    })
  }
}

/** 严格解析 VLM 转写输出：items 数组、index 整数、written 字符串；漏位允许（gradeWords 兜底）。 */
function parseTranscription(content: unknown, total: number, startIndex = 0): TranscribedItem[] {
  if (typeof content !== 'string') {
    throw new ProblemError(502, 'TASK_DICTATION_GRADE_RESULT_INVALID', '批改结果格式错误，请重试')
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(content)
  } catch {
    throw new ProblemError(502, 'TASK_DICTATION_GRADE_RESULT_INVALID', '批改结果格式错误，请重试')
  }
  const items = (parsed as { items?: unknown } | null)?.items
  if (!Array.isArray(items) || items.length === 0 || items.length > total - startIndex) {
    throw new ProblemError(502, 'TASK_DICTATION_GRADE_RESULT_INVALID', '批改结果格式错误，请重试')
  }
  return items.map((item: unknown) => {
    const record = item as { index?: unknown; written?: unknown } | null
    if (!record || typeof record.index !== 'number' || typeof record.written !== 'string' || record.written.length > 500) {
      throw new ProblemError(502, 'TASK_DICTATION_GRADE_RESULT_INVALID', '批改结果格式错误，请重试')
    }
    if (record.index < startIndex + 1 || record.index > total) {
      throw new ProblemError(502, 'TASK_DICTATION_GRADE_RESULT_INVALID', '批改结果格式错误，请重试')
    }
    return { index: record.index, written: record.written.trim() }
  })
}

/**
 * 供应商专属请求参数（思考开关等），与拍照识别/批改同读 VISION_EXTRA_PARAMS。
 * 配错 JSON 时按「不传」处理：批改可重试，不该被一个可选开关打成不可用。
 */
function visionExtraParams(): Record<string, unknown> {
  const raw = process.env.VISION_EXTRA_PARAMS
  if (!raw || raw.trim() === '') return {}
  try {
    const parsed: unknown = JSON.parse(raw)
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    return parsed as Record<string, unknown>
  } catch {
    return {}
  }
}
