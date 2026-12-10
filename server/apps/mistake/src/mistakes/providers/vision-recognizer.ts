/**
 * 单题识别适配器（D4 拍板：复用 S2/S4 已在用的视觉模型，不引入百度 OCR）。
 *
 * 输出被严格校验：模型返回不合法就报错，不拿半成品当识别结果。
 * 识别只产出题干/作答/是否有图，不判定对错 —— 拍题收录不依赖批改结论。
 */
import { ProblemError } from '@server/http'
import { observeCall, type JsonValue } from '@server/llm'
import { normalizeLatexDelimiters } from '../latex-text'

export interface RecognizedQuestion {
  question: string
  studentAnswer: string | null
  subject: 'MATH' | 'CHINESE' | 'ENGLISH' | null
  hasDiagram: boolean
  confidence: number | null
}

const PROMPT = [
  '这是一张学习照片，里面是一道题目。请只提取题目信息，不要判断对错、不要给答案。',
  '返回严格 JSON：{"question": string, "studentAnswer": string|null, "subject": "CHINESE"|"MATH"|"ENGLISH"|null, "hasDiagram": boolean, "confidence": number}',
  'question：完整题干，包含全部条件、单位与括号内说明；有图表时在题干末尾补一句「（含图）」。',
  'studentAnswer：孩子在图上写的作答原文；没有作答或看不清填空 null，不要编造。',
  // 与批改侧同一口径：前端只渲染定界符内的公式，裸 LaTeX 会把 \frac 原文露给孩子
  '数学表达式使用 LaTeX，以 $...$ 包围行内公式、$$...$$ 包围独立公式；分数使用 \\frac，带分数写作 1\\frac{1}{2}。',
  'subject：能判断就填 CHINESE（语文）、MATH（数学）、ENGLISH（英语），判断不了填 null。',
  'hasDiagram：题目是否依赖图形/图表才能作答。',
  'confidence：0 到 1，表示你对题干识别准确度的把握。',
].join('\n')

export async function recognizeQuestion(input: {
  image: Buffer
  contentType: string
}): Promise<RecognizedQuestion> {
  const key = process.env.VISION_API_KEY
  if (!key) {
    throw new ProblemError(503, 'MISTAKE_RECOGNITION_NOT_CONFIGURED', '拍题识别暂不可用')
  }

  const model = process.env.VISION_MODEL ?? 'deepseek-flash'
  // S19 P0：识别调用落一条 LlmCall；图片按拍板 #2 只存 MIME 与字节数，绝不存 base64
  const fetched = await observeCall(
    {
      purpose: 'recognize',
      provider: 'deepseek',
      model,
      requestPayload: { system: null, user: PROMPT, params: { temperature: 0 } },
      imageRefs: [{ mimeType: input.contentType, bytes: input.image.length }],
    },
    async () => {
      const response = await fetch(
        `${(process.env.VISION_BASE_URL ?? 'https://api.deepseek.com').replace(/\/$/, '')}/chat/completions`,
        {
          method: 'POST',
          headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
          signal: AbortSignal.timeout(90_000),
          body: JSON.stringify({
            model,
            messages: [
              {
                role: 'user',
                content: [
                  { type: 'text', text: PROMPT },
                  {
                    type: 'image_url',
                    image_url: { url: `data:${input.contentType};base64,${input.image.toString('base64')}` },
                  },
                ],
              },
            ],
            temperature: 0,
          }),
        },
      ).catch(() => {
        throw new ProblemError(502, 'MISTAKE_RECOGNITION_UNAVAILABLE', '识别服务暂不可用，请稍后重试')
      })
      // 错误响应也记下来（状态码 + 正文），排查时不必再猜供应商回了什么
      const payload = (await response.json().catch(() => null)) as JsonValue
      return { value: { ok: response.ok, payload }, httpStatus: response.status, responsePayload: payload }
    },
  )

  if (!fetched.ok) {
    throw new ProblemError(502, 'MISTAKE_RECOGNITION_UNAVAILABLE', '识别服务暂不可用，请稍后重试')
  }
  const body = fetched.payload as { choices?: { message?: { content?: unknown } }[] } | null
  return parseRecognized(body?.choices?.[0]?.message?.content)
}

/** 严格校验：字段缺失或类型不对都回 502，由前端提示「识别失败，请重拍或手动填写」。 */
export function parseRecognized(content: unknown): RecognizedQuestion {
  const invalid = new ProblemError(502, 'MISTAKE_RECOGNITION_INVALID', '识别结果格式错误，请重试')
  if (typeof content !== 'string') throw invalid

  const trimmed = content.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim()
  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    throw invalid
  }
  if (!parsed || typeof parsed !== 'object') throw invalid

  const record = parsed as Record<string, unknown>
  const question = typeof record.question === 'string' ? record.question.trim() : ''
  if (!question) throw invalid

  const studentAnswer =
    typeof record.studentAnswer === 'string' && record.studentAnswer.trim()
      ? record.studentAnswer.trim()
      : null
  const subject =
    record.subject === 'MATH' || record.subject === 'CHINESE' || record.subject === 'ENGLISH'
      ? record.subject
      : null
  // 缺失或格式错误不能悄悄当成无图，否则会把未知写成已确认。
  if (typeof record.hasDiagram !== 'boolean') throw invalid
  const hasDiagram = record.hasDiagram
  const confidence =
    typeof record.confidence === 'number' && record.confidence >= 0 && record.confidence <= 1
      ? record.confidence
      : null

  // 模型偶尔漏定界符：落库前补一次，草稿页也就能直接渲染出公式
  return {
    question: normalizeLatexDelimiters(question),
    studentAnswer: studentAnswer === null ? null : normalizeLatexDelimiters(studentAnswer),
    subject,
    hasDiagram,
    confidence,
  }
}
