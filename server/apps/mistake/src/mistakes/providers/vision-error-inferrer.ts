/**
 * 拍题错因推断的视觉适配器（真实模型 / 受控替身）。
 *
 * 输出严格校验：错因类型必须原样落在固定清单里，错因文本超长或格式不符都算输出不合法，
 * 由调用方按失败重试——不拿半成品当推断结果，也不把「认不出」写成「没错」。
 * 提示词口径来自 S5 卡片：只看照片上看得见的内容，不评价性格，选择题允许自己解出正确答案再对比。
 */
import { observeCall, type JsonValue } from '@server/llm'
import {
  INFERRED_ERROR_TYPES,
  type ErrorInferencePort,
  type ErrorInferenceResult,
  type InferredErrorType,
} from '../error-inference.port'

const TIMEOUT_MS = 120_000

/** 错因正文上限：详情页一栏，写长了孩子读不进去。 */
const MAX_REASON_CHARS = 120

/** 与视觉识别、判图共用一套额外参数（如关闭思考），避免行为与产线不一致。 */
function extraParamsOf(): Record<string, unknown> {
  try {
    const raw = process.env.VISION_EXTRA_PARAMS?.trim()
    if (!raw) {
      return {}
    }
    const parsed: unknown = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {}
  } catch {
    // 配错不拖着推断一起掉：退化为默认请求。
    return {}
  }
}

export function inferenceIdentity(): string {
  return process.env.MISTAKE_CLASSIFIER_MODEL ?? process.env.VISION_MODEL ?? 'deepseek-flash'
}

function promptOf(question: string, studentAnswer: string): string {
  return [
    '你会看到一张作业照片（含题目和孩子的作答），以及系统识别出的题干与作答文字。',
    '请只依据照片上看得见的内容和题干，完成两件事。',
    '',
    '【一】errorReason：孩子这次作答错在哪一步。选择题先自己解出正确答案再说明。',
    '只说看得见的具体错误，不评价性格，不用「粗心」「不认真」「态度」这类说法。不超过 80 字，孩子自己能看懂。',
    '看不清、作答被划掉改写过、或作答其实是对的：errorReason 和 errorType 都填 null，并在 unsure 写原因。',
    '',
    '【二】errorType：这次错误的类型。category 必须从下面清单里原样选一个，不许改写、不许加括号说明；detail 用一句话说明具体表现。',
    ...INFERRED_ERROR_TYPES.map((type) => `- ${type}`),
    '',
    '只输出 JSON：',
    '{"errorReason": string|null, "errorType": {"category": string, "detail": string}|null, "confidence": number, "unsure": string|null}',
    '',
    `题干：${question}`,
    `孩子的作答：${studentAnswer.trim() || '（照片上似乎没有作答）'}`,
  ].join('\n')
}

/** 受控替身：不推测图片内容，固定返回「判断不出」，测试通过显式调用验证写入链路。 */
export function createFakeErrorInferrer(): ErrorInferencePort {
  return {
    identity: 'fake',
    async infer() {
      return { errorReason: null, errorType: null }
    },
  }
}

export function createVisionErrorInferrer(): ErrorInferencePort {
  return {
    identity: inferenceIdentity(),
    async infer(input) {
      const key = process.env.VISION_API_KEY
      if (!key) {
        throw new Error('MISTAKE_ERROR_INFERENCE_NOT_CONFIGURED')
      }
      const model = inferenceIdentity()
      const baseUrl = (process.env.VISION_BASE_URL ?? 'https://api.deepseek.com').replace(/\/$/, '')
      const prompt = promptOf(input.question, input.studentAnswer)
      // S19 P0：每次推断落一条 LlmCall；图片只记 MIME 与字节数，绝不存 base64。
      const fetched = await observeCall(
        {
          purpose: 'infer-error-reason',
          provider: 'deepseek',
          model,
          requestPayload: { user: prompt, params: { temperature: 0 } },
          imageRefs: [{ mimeType: input.contentType, bytes: input.image.length }],
        },
        async () => {
          const response = await fetch(`${baseUrl}/chat/completions`, {
            method: 'POST',
            headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
            signal: AbortSignal.timeout(TIMEOUT_MS),
            body: JSON.stringify({
              model,
              temperature: 0,
              ...extraParamsOf(),
              messages: [
                {
                  role: 'user',
                  content: [
                    { type: 'text', text: prompt },
                    {
                      type: 'image_url',
                      image_url: { url: `data:${input.contentType};base64,${input.image.toString('base64')}` },
                    },
                  ],
                },
              ],
            }),
          })
          const payload = (await response.json().catch(() => null)) as JsonValue
          return {
            value: { ok: response.ok, content: extractContent(payload) },
            httpStatus: response.status,
            responsePayload: payload,
          }
        },
      )
      if (!fetched.ok) {
        throw new Error('MISTAKE_ERROR_INFERENCE_UNAVAILABLE')
      }
      return parseErrorInference(fetched.content)
    },
  }
}

function extractContent(payload: JsonValue): unknown {
  const body = payload as { choices?: { message?: { content?: unknown } }[] } | null
  return body?.choices?.[0]?.message?.content
}

/**
 * 严格校验模型输出。
 * 三种情况都是「输出不合法」而非「判断不出」：结构不对、类型不在清单内、错因超长。
 * 只有显式返回两个 null 才是「判断不出」，落 READY 终态由详情页走降级文案。
 */
export function parseErrorInference(content: unknown): ErrorInferenceResult {
  if (typeof content !== 'string') {
    throw new Error('MISTAKE_ERROR_INFERENCE_INVALID')
  }
  const trimmed = content.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim()
  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    throw new Error('MISTAKE_ERROR_INFERENCE_INVALID')
  }
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('MISTAKE_ERROR_INFERENCE_INVALID')
  }
  const record = parsed as Record<string, unknown>
  const rawReason = record.errorReason
  // 字段给了但不是字符串（数字、对象）属格式错误，不能当成「判断不出」静默放过。
  if (rawReason !== null && rawReason !== undefined && typeof rawReason !== 'string') {
    throw new Error('MISTAKE_ERROR_INFERENCE_INVALID')
  }
  const errorReason = typeof rawReason === 'string' && rawReason.trim() ? rawReason.trim() : null
  if (errorReason && errorReason.length > MAX_REASON_CHARS) {
    throw new Error('MISTAKE_ERROR_INFERENCE_TOO_LONG')
  }

  const errorTypeRecord = record.errorType
  const rawCategory =
    errorTypeRecord && typeof errorTypeRecord === 'object'
      ? (errorTypeRecord as Record<string, unknown>).category
      : null
  // 类型字段可以缺省，但不能是清单外的值：模型带括号说明或换说法都退回重试。
  const category = rawCategory === null || rawCategory === undefined ? null : rawCategory
  if (category !== null && !isInferredErrorType(category)) {
    throw new Error('MISTAKE_ERROR_INFERENCE_INVALID')
  }
  // 两个字段要么都给、要么都不给：只有错因没有类型时无法进学情统计，按不合法处理。
  if ((errorReason === null) !== (category === null)) {
    throw new Error('MISTAKE_ERROR_INFERENCE_INVALID')
  }
  return { errorReason, errorType: errorReason === null ? null : (category as InferredErrorType) }
}

function isInferredErrorType(value: unknown): value is InferredErrorType {
  return typeof value === 'string' && (INFERRED_ERROR_TYPES as readonly string[]).includes(value)
}
