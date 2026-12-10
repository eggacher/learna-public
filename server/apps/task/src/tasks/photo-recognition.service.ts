/** 图片作业清单识别：调用 DeepSeek 后严格校验草稿，不写数据库。 */
import { Injectable } from '@nestjs/common'
import { ProblemError } from '@server/http'
import { saveObservation, type JsonValue } from '@server/llm'
import { LlmObservationService } from '../observability/llm-observation.service'
import { TASK_SUBJECTS, type TaskSubject } from '@learna/contracts'
import { isTaskSubject } from './task-validation'

export interface TaskDraftItem {
  title: string
  subject: TaskSubject | null
}

function parseDraft(content: unknown): TaskDraftItem[] {
  if (typeof content !== 'string') {
    throw new ProblemError(502, 'TASK_PHOTO_RESULT_INVALID', '识别结果格式错误，请重试')
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(content)
  } catch {
    throw new ProblemError(502, 'TASK_PHOTO_RESULT_INVALID', '识别结果格式错误，请重试')
  }
  if (!parsed || typeof parsed !== 'object' || !('items' in parsed) || !Array.isArray(parsed.items) || parsed.items.length > 50) {
    throw new ProblemError(502, 'TASK_PHOTO_RESULT_INVALID', '识别结果格式错误，请重试')
  }
  return parsed.items.map((item: unknown) => {
    if (!item || typeof item !== 'object' || !('title' in item) || typeof item.title !== 'string' || !item.title.trim() || item.title.length > 200 || !('subject' in item) || (item.subject !== null && !isTaskSubject(item.subject))) {
      throw new ProblemError(502, 'TASK_PHOTO_RESULT_INVALID', '识别结果格式错误，请重试')
    }
    return { title: item.title.trim(), subject: item.subject }
  })
}

/** 拍照识别提示词：只提取清单里的作业，不编造看不清的内容。 */
const PHOTO_PROMPT = `识别图片中明确写出的作业安排，逐条返回 JSON 对象 {"items":[{"title":"作业内容","subject":"MATH 或 CHINESE 或 ENGLISH 或 MORALITY 或 HISTORY 或 GEOGRAPHY 或 PHYSICS 或 CHEMISTRY 或 BIOLOGY 或 OTHER 或 null"}]}。仅提取清单中的任务，不编造看不清的内容；先根据科目标题、缩进、对齐和空行识别分组；同一组内换行条目继承该组科目，遇到下一个科目标题才切换，不要求每行重复科目。
学科映射（括号内为孩子常用的简称，标题或分组只写一个字时也要认）：${TASK_SUBJECTS.map((item) => `${item.label}映射 ${item.value}` + (item.aliases.length ? `（简称 ${item.aliases.join('/')}）` : '')).join('；')}。
例如“数学：知能 P21-P22；下一行口算练习”两项均为 MATH；“语文：作文；下一行写字 P21”两项均为 CHINESE；“道：练习册 P10；下一行背诵”两项均为 MORALITY。不可把下一组的条目归入上一科目；能看出是作业但学科不在上述清单（如音乐、美术、体育）时 subject 填 OTHER；完全无法判断学科时填 null；没有明确作业时返回空数组。`

/** 校验文件签名与声明类型相符，避免把任意内容作为图片上传。 */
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

@Injectable()
export class PhotoRecognitionService {
  constructor(
    // 单测不注入时观测旁路原样跳过
    private readonly observation?: LlmObservationService,
  ) {}

  async recognize(image: { buffer: Buffer; mimetype: string } | undefined): Promise<{ items: TaskDraftItem[] }> {
    if (!image || !image.buffer.length || image.buffer.length > 2_500_000 || !hasExpectedImageSignature(image.buffer, image.mimetype)) {
      throw new ProblemError(400, 'TASK_PHOTO_INVALID', '请提供不超过 2.5 MB 的 JPEG、PNG 或 WebP 图片')
    }
    const key = process.env.VISION_API_KEY
    if (!key) {
      throw new ProblemError(503, 'TASK_PHOTO_NOT_CONFIGURED', '拍照识别暂不可用')
    }
    const model = process.env.VISION_MODEL ?? 'deepseek-flash'
    const startedAt = Date.now()
    const details = {
      purpose: 'task-photo-recognize',
      provider: 'deepseek',
      model,
      requestPayload: { system: null, user: PHOTO_PROMPT, params: { responseFormat: 'json_object' } },
      // S19 P0：图片只留 MIME 与字节数（拍板 #2），base64 绝不入库
      imageRefs: [{ mimeType: image.mimetype, bytes: image.buffer.length }],
    }
    let response: Response
    try {
      response = await fetch(`${(process.env.VISION_BASE_URL ?? 'https://api.deepseek.com').replace(/\/$/, '')}/chat/completions`, {
        method: 'POST',
        headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
        signal: AbortSignal.timeout(120_000),
        body: JSON.stringify({
          model: process.env.VISION_MODEL ?? 'deepseek-flash',
          response_format: { type: 'json_object' },
          messages: [{ role: 'user', content: [
            { type: 'text', text: PHOTO_PROMPT },
            { type: 'image_url', image_url: { url: `data:${image.mimetype};base64,${image.buffer.toString('base64')}` } },
          ] }],
          // 与批改判题共用同一套供应商配置（思考开关等），两边行为才不会飘。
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
      throw new ProblemError(502, 'TASK_PHOTO_PROVIDER_UNAVAILABLE', '识别服务暂不可用，请重试')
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
      throw new ProblemError(502, 'TASK_PHOTO_PROVIDER_ERROR', '识别服务返回错误，请重试')
    }
    let result: unknown
    try {
      result = await response.json()
    } catch {
      throw new ProblemError(502, 'TASK_PHOTO_RESULT_INVALID', '识别结果格式错误，请重试')
    }
    await saveObservation({
      ...details,
      status: 'OK',
      latencyMs: Date.now() - startedAt,
      httpStatus: response.status,
      responsePayload: { items: Array.isArray((result as { choices?: unknown }).choices) ? 'choices' : null } as JsonValue,
    })
    if (!result || typeof result !== 'object' || !('choices' in result) || !Array.isArray(result.choices)) {
      throw new ProblemError(502, 'TASK_PHOTO_RESULT_INVALID', '识别结果格式错误，请重试')
    }
    const first = result.choices[0] as { message?: { content?: unknown }; finish_reason?: unknown } | undefined
    if (first?.finish_reason !== 'stop') {
      throw new ProblemError(502, 'TASK_PHOTO_RESULT_INVALID', '识别结果不完整，请重试')
    }
    return { items: parseDraft(first.message?.content) }
  }
}

/**
 * 供应商专属请求参数（思考开关等），与批改服务同读 VISION_EXTRA_PARAMS。
 * 配错 JSON 时不抛错、按「不传」处理：拍照识别是可重试的轻操作，
 * 不该因为一个可选开关把整个端点打成不可用；批改那边耗时更贵，采用当场报错。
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
