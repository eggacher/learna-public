/**
 * 真实知识点分类适配器（D2 拍板：只允许挂到已有节点）。
 *
 * 做法是把候选节点清单交给模型做「选择题」而不是「填空题」：
 * 模型只能从给定 path 里挑一个，或回答 null。这样不会产生同义词节点，
 * 也不会把「认不出」伪装成分类成功。
 *
 * 文本模型走 OpenAI 兼容 chat 接口，与 S2/S4 同一套凭据与基址。
 */
import { observeCall, type JsonValue } from '@server/llm'
import type { Classification, ClassificationDiagnostic, ClassificationInput, ClassificationPort } from '../classification.port'
import { KNOWLEDGE_POINT_SKELETON, knowledgePointPath } from '../knowledge-point-skeleton'

const TIMEOUT_MS = 30_000

/** 与视觉调用共用一套额外参数（如关闭思考），避免文本分类白白等待推理。 */
function extraParams(): Record<string, unknown> {
  try {
    const raw = process.env.VISION_EXTRA_PARAMS?.trim()
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {}
  } catch {
    // 配错不应拖着分类一起掉：退化为默认请求。
    return {}
  }
}

/** 分类器身份与 classifyDetailed 落库的 model 同源：换模型重启后 worker 靠它重置旧 MODEL_NULL 终态。 */
export function llmClassifierIdentity(): string {
  return process.env.MISTAKE_CLASSIFIER_MODEL ?? process.env.VISION_MODEL ?? 'deepseek-flash'
}

export function createLlmClassifier(): ClassificationPort {
  async function classifyDetailed(input: ClassificationInput): Promise<ClassificationDiagnostic> {
      const model = llmClassifierIdentity()
      const key = process.env.VISION_API_KEY
      // 没配模型就明确报错，不能静默退回「分类失败」，否则线上会表现为大量莫名的失败。
      if (!key) throw new Error('MISTAKE_CLASSIFIER_NOT_CONFIGURED')

      const candidates = KNOWLEDGE_POINT_SKELETON.filter(
        (node) =>
          (!input.subject || node.subject === input.subject) &&
          // 年级段只做候选筛选：同一节点可同时属于多个年级段（D3）。
          (!input.gradeBand || node.gradeBands.includes(input.gradeBand)),
      )
      if (candidates.length === 0) return { classification: null, reason: 'NO_CANDIDATES', response: null, model }

      // 清单直接给完整路径（路径已含学科），不要让模型自己拼「学科+路径」，
      // 否则它会输出 MATH/MATH/... 这种双前缀。
      const catalog = candidates.map((node) => knowledgePointPath(node)).join('\n')
      const prompt = [
        '你是 K12 知识点分类器。请把题目归到下面清单里的某一个知识点。',
        '清单每一行就是一个完整路径（学科/大类/主题/知识点）。',
        '只能原样复制清单中的一行，不得修改、拼接或创造新节点；确实无法归类时 path 返回 null。',
        '根据题目实际考查的知识点选择，不要只因题目所属章节相近就强行归类；清单没有合适知识点时返回 null。',
        '',
        catalog,
        '',
        `题目：${input.question}`,
        input.candidateHint ? `批改侧给的候选名称（仅供参考，不作准）：${input.candidateHint}` : '',
        '',
        '返回严格 JSON：{"path": string|null, "confidence": number}',
      ]
        .filter(Boolean)
        .join('\n')

      // S19 P0：每次分类落一条 LlmCall（只记 prompt 文本与状态，密钥不进记录）。
      // 观测旁路不改变业务语义：fetch 失败照旧抛 MISTAKE_CLASSIFIER_UNAVAILABLE。
      const fetched = await observeCall(
        {
          purpose: 'classify',
          provider: 'deepseek',
          model,
          requestPayload: { system: null, user: prompt, params: { temperature: 0 } },
        },
        async () => {
          const response = await fetch(
            `${(process.env.VISION_BASE_URL ?? 'https://api.deepseek.com').replace(/\/$/, '')}/chat/completions`,
            {
              method: 'POST',
              headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
              signal: AbortSignal.timeout(TIMEOUT_MS),
              body: JSON.stringify({
                model,
                messages: [{ role: 'user', content: prompt }],
                temperature: 0,
                ...extraParams(),
              }),
            },
          ).catch(() => {
            throw new Error('MISTAKE_CLASSIFIER_UNAVAILABLE')
          })
          const payload = (await response.json().catch(() => null)) as JsonValue
          return {
            value: { ok: response.ok, status: response.status, payload },
            httpStatus: response.status,
            responsePayload: payload,
          }
        },
      )
      const response = {
        ok: fetched.ok,
        status: fetched.status,
        json: async (): Promise<JsonValue> => fetched.payload,
      }
      if (!response.ok) {
        if (response.status === 401 || response.status === 403) {
          // 凭据失效或模型无权限属于账户级故障，不能让积压题目逐个反复请求。
          return { classification: null, reason: 'CLASSIFIER_AUTH_FAILED', response: null, model }
        }
        if (response.status === 429) {
          // 额度耗尽与短期限流都需要全局退避，不能让每道待分类题分别撞限额。
          const body: unknown = await response.json().catch(() => null)
          const error = body && typeof body === 'object' ? (body as Record<string, unknown>).error : null
          const code = error && typeof error === 'object' ? (error as Record<string, unknown>).code : null
          return { classification: null, reason: code === 'AccountQuotaExceeded' ? 'CLASSIFIER_QUOTA_EXHAUSTED' : 'CLASSIFIER_RATE_LIMITED', response: null, model }
        }
        throw new Error('MISTAKE_CLASSIFIER_UNAVAILABLE')
      }

      const body = (await response.json()) as { choices?: { message?: { content?: unknown } }[] }
      const raw = body.choices?.[0]?.message?.content
      const classification = toClassification(raw)
      let reason: string | null = null
      if (!classification) {
        if (typeof raw !== 'string') {
          reason = 'MISSING_CONTENT'
        } else {
          try {
            const parsed = JSON.parse(raw.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim()) as { path?: unknown }
            reason = parsed?.path === null ? 'MODEL_NULL' : 'OUT_OF_CATALOG'
          } catch {
            reason = 'INVALID_JSON'
          }
        }
      }
      return { classification, reason, response: typeof raw === 'string' ? raw.slice(0, 4096) : null, model }
  }
  return {
    identity: llmClassifierIdentity(),
    classifyDetailed,
    async classify(input) {
      return (await classifyDetailed(input)).classification
    },
  }
}

/** 严格校验：只接受清单内已存在的 path，其余一律视为分类失败。 */
export function toClassification(content: unknown): Classification | null {
  if (typeof content !== 'string') return null
  const trimmed = content.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim()

  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object') return null

  const path = (parsed as Record<string, unknown>).path
  if (typeof path !== 'string' || !path.trim()) return null

  const node = KNOWLEDGE_POINT_SKELETON.find((item) => knowledgePointPath(item) === path.trim())
  // 模型返回清单外的 path 一律拒绝：这是「只挂已有节点」的执行点。
  if (!node) return null

  return {
    subject: node.subject,
    category: node.category,
    topic: node.topic,
    label: node.label,
    classifierVersion: `llm-${process.env.MISTAKE_CLASSIFIER_MODEL ?? process.env.VISION_MODEL ?? 'default'}-v1`,
  }
}
