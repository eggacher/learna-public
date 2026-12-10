/**
 * 两段式抽取的 LLM HTTP 调用层：结构侦察、单元抽取、全文退化抽取共用同一
 * chat 请求器（OpenAI 兼容 chat/completions，方舟与 DeepSeek 官方同协议）。
 * 为什么独立成文件：openai-extraction.ts 只留编排装配（侦察 → 定位 → 并行 → 合并），
 * 请求构造、SSE 聚合、逐段校验是协议细节，混在一起会突破 200 行阅读极限。
 */
import { logger } from '@server/log'
import { saveObservation, type JsonValue } from '@server/llm'
import {
  isRecord,
  requireDraft,
  requireEntryPayload,
  requireString,
  type ExtractionDraft,
} from '../extraction.port'

// 为什么 600s：单元抽取输入是单板块文本、输出千级 token，一两分钟内完成；
// 全文退化路径输出仍可达 2 万+ token（66 页范文合集实测 300s 不够），
// 10 分钟是家长端异步任务（不盯等）的兜底上限
const TIMEOUT_MS = 600_000

/** 一次 chat 调用的连接参数与消息内容。 */
export interface ChatCallOptions {
  /** 观测用途标记：extract-outline / extract-section / extract-whole（由三个入口函数填） */
  purpose?: string
  apiKey: string
  baseUrl: string
  model: string
  system: string
  user: string
}

/** 一次调用的产出：聚合文本 + 输出用量（观测输出预算用，completion 未知时为 null）。 */
export interface ChatResult {
  content: string
  completionTokens: number | null
  maxTokens: number
}

/** 结构侦察的结果：单元锚点清单（label/firstLine 必须抄原文，定位靠它们）。 */
export interface MaterialOutline {
  title: string
  /** 学科原样透传，字面量校验交给合并后的 requireDraft 统一兜底 */
  subject: unknown
  structured: boolean
  sections: { label: string; firstLine: string }[]
}

const OUTLINE_SYSTEM_PROMPT = [
  '你是教辅资料结构侦察员。输入是一份资料的纯文本（可能来自 OCR，有少量噪声、错字、断行）。',
  '你的任务：判断资料的结构并报告单元清单。只侦察结构，不抽取具体内容。',
  '要求：',
  '- title：给资料起一个简短标题（如「沪教牛津版四上知识清单」）；没有明显标题时按内容概括。',
  '- subject：CHINESE（语文）/ MATH（数学）/ ENGLISH（英语），判断不了给 UNKNOWN。',
  '- structured：资料是否由清晰命名的单元/章节/板块构成（如「Unit 1 Where do people live?」「第一单元习作指导」「好开头·设问式」）。',
  '- structured=true 时 sections 逐单元报告，顺序与资料中出现顺序一致：',
  '  - label：抄该单元标题的原文，一字不改（含标点），它是后续定位的锚点；',
  '  - firstLine：抄该单元正文第一句的开头 20~30 字原文，一字不改（副锚点，标题被噪声污染时的兜底）。',
  '- structured=false（纯词表、散文等没有明显结构的资料）：sections 返回空数组。',
  '- 不许编造：找不到明确的单元划分就 structured=false，宁缺毋滥。',
  '只输出 JSON：{"title":"...","subject":"CHINESE|MATH|ENGLISH|UNKNOWN","structured":true|false,"sections":[{"label":"...","firstLine":"..."}]}',
].join('\n')

const SECTION_SYSTEM_PROMPT = [
  '你是教辅资料结构化抽取助手。输入是一份资料中单个单元/板块的纯文本（可能来自 OCR，有少量噪声、错字、断行）。',
  '你的任务：把该板块的全部可提取内容整理成条目列表。',
  '- 条目分五类（kind）：',
  '  WORD{word,meaning,sentence?}——单个单词/词语（如 city 城市、层峦叠嶂·描写山水的词）;',
  '  PHRASE{phrase,meaning}——短语词组（如 all kinds of 各种各样的）;',
  '  SENTENCE{sentence,translation}——经典句型/例句（原文+中文翻译）;',
  '  POINT{heading,points[]}——语法讲解、语音规则、写作技巧等知识点，讲解逐条拆进 points;',
  '  PASSAGE{title,content,comment?}——完整篇章：范文开头/段落/整篇作文、写作提纲，',
  '  content 保留全文（含 OCR 错字按语义修正），comment 放老师简评。',
  '- 「重点单词」「常考短语」「经典句型」「核心语法」这类原文小标题不是板块，是板块内部的',
  '  分类——把所属内容按 kind 归类后放进条目列表。',
  '- 不遗漏：原文里的每个可提取内容都要变成条目；不确定归类时优先 POINT。',
  '- 修正 OCR 噪声：明显引号错字、断行错乱按语义还原；拿不准的原样保留。',
  '只输出 JSON：{"entries":[{"kind":"WORD|PHRASE|SENTENCE|POINT|PASSAGE","payload":{...}}]}',
].join('\n')

// 全文退化路径沿用改造前的提示词原样：无结构资料走单次全文抽取是现状行为，
// 退化不该顺手改变行为（改动越小，回归风险越小）
const WHOLE_TEXT_SYSTEM_PROMPT = [
  '你是教辅资料结构化助手。输入是一份资料的纯文本（可能来自 OCR，有少量噪声、错字、断行）。',
  '你的任务：识别资料的结构，输出标题、学科与板块化的条目草稿。',
  '要求：',
  '- title：给资料起一个简短标题（如「沪教牛津版四上知识清单」）；没有明显标题时按内容概括。',
  '- subject：CHINESE（语文）/ MATH（数学）/ ENGLISH（英语），判断不了给 UNKNOWN。',
  '- section：资料原文的结构单元（如「Unit 1 Where do people live?」「现在完成时」「好开头·设问式」），',
  '  label 尽量抄原文标题，不要自创；原文没有明显结构时按内容分 1~3 个板块。',
  '- 条目分五类（kind）：',
  '  WORD{word,meaning,sentence?}——单个单词/词语（如 city 城市、层峦叠嶂·描写山水的词）;',
  '  PHRASE{phrase,meaning}——短语词组（如 all kinds of 各种各样的）;',
  '  SENTENCE{sentence,translation}——经典句型/例句（原文+中文翻译）;',
  '  POINT{heading,points[]}——语法讲解、语音规则、写作技巧等知识点，讲解逐条拆进 points;',
  '  PASSAGE{title,content,comment?}——完整篇章：范文开头/段落/整篇作文、写作提纲，',
  '  content 保留全文（含 OCR 错字按语义修正），comment 放老师简评。',
  '- 「重点单词」「常考短语」「经典句型」「核心语法」这类原文小标题不是板块，它们是板块内部',
  '  的分类——把所属内容按 kind 归类后放进外层板块（如 Unit 1）。',
  '- 修正 OCR 噪声：明显引号错字、断行错乱按语义还原；拿不准的原样保留。',
  '- 不遗漏：原文里的每个可提取内容都要进某个板块；不确定归类时优先 POINT。',
  '只输出 JSON：{"title":"...","subject":"CHINESE|MATH|ENGLISH|UNKNOWN","sections":[{"label":"...","entries":[{"kind":"WORD|PHRASE|SENTENCE|POINT|PASSAGE","payload":{...}}]}]}',
].join('\n')

/** 发起一次流式 chat 调用并聚合出完整 JSON 文本与输出用量；网络/协议错误统一成 MATERIAL_EXTRACTION_UNAVAILABLE。 */
export async function chatJson(options: ChatCallOptions): Promise<ChatResult> {
  const maxTokens = normalizedMaxTokens()
  const startedAt = Date.now()
  // S19 P0：每次抽取调用落一条 LlmCall——prompt、用量、状态与真实 HTTP 码都记下来，
  // 「抽少了一个单元」这类事故不必再靠翻日志猜；密钥不进记录。
  // 与 tutor 的 llm-chat 同一写法：手工计时后 saveObservation，非 2xx 记 ERROR 而不是 OK。
  // provider 跟着端点走：换供应商只改 env，记录里仍能看出这批调用打的是谁
  const provider = options.baseUrl.includes('ark.cn-beijing') ? 'ark' : 'deepseek'
  const details = {
    purpose: options.purpose ?? 'extract',
    provider,
    model: options.model,
    requestPayload: {
      system: options.system,
      user: options.user.slice(0, 20_000),
      params: { maxTokens, stream: true, responseFormat: 'json_object' },
    },
  }

  let response: Response
  try {
    response = await fetch(`${options.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${options.apiKey}`, 'content-type': 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      body: JSON.stringify({
        model: options.model,
        // 为什么显式设输出预算：S17 事故根因——不设时方舟取模型默认值（约 4k~8k），
        // 模型感知预算装不下完整抽取会主动「完整收尾」静默丢内容；显式钉大并观测用量后才可控
        max_tokens: maxTokens,
        // 为什么带 usage：流式响应的用量在最后一帧（choices 空数组、usage 有值），
        // 不开 include_usage 就拿不到 completion_tokens，输出预算问题永远不可见
        stream_options: { include_usage: true },
        // 为什么带 thinking 开关：方舟套餐模型默认深度思考，抽取是格式转换任务，
        // 实测关思考耗时减半且草稿质量不变；DeepSeek 官方端点不认识此扩展字段时
        // 置 EXTRACTION_THINKING=enabled 即可去掉，换供应商不动代码只动环境变量。
        ...(process.env.EXTRACTION_THINKING !== 'enabled' && { thinking: { type: 'disabled' } }),
        // 为什么流式：非流式大输出（万 token 级）会被方舟网关在 ~5 分钟排断连接
        // （fetch failed），流式逐块保持连接活跃；这里只聚合 SSE，不改输出契约
        stream: true,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: options.system },
          { role: 'user', content: options.user },
        ],
      }),
    })
  } catch (cause) {
    // 保留原始错误线索（超时/断网/协议错）：failureCodeOf 取首词，附因不破坏错误码归类
    const reason = cause instanceof Error ? cause.message : String(cause)
    await saveObservation({
      ...details,
      status: cause instanceof Error && (cause.name === 'TimeoutError' || cause.name === 'AbortError') ? 'TIMEOUT' : 'ERROR',
      latencyMs: Date.now() - startedAt,
      errorSummary: reason.slice(0, 500),
    })
    throw new Error(`MATERIAL_EXTRACTION_UNAVAILABLE (${reason})`)
  }

  if (!response.ok) {
    // HTTP 状态与响应体首段进错误消息，排查限流/鉴权问题时日志才有线索
    const detail = (await response.text()).slice(0, 200)
    await saveObservation({
      ...details,
      status: 'ERROR',
      latencyMs: Date.now() - startedAt,
      httpStatus: response.status,
      errorSummary: `HTTP_${response.status}`,
      responsePayload: { detail } as JsonValue,
    })
    throw new Error(`MATERIAL_EXTRACTION_UNAVAILABLE (HTTP ${response.status}: ${detail})`)
  }

  const aggregated = await aggregateSseContent(response)
  await saveObservation({
    ...details,
    status: 'OK',
    latencyMs: Date.now() - startedAt,
    httpStatus: response.status,
    completionTokens: aggregated.completionTokens ?? undefined,
    // 完整输出不整段入库：抽取正文可达万 token 级，只留前 2000 字符作证据
    responsePayload: { contentPreview: aggregated.content.slice(0, 2_000) } as JsonValue,
  })
  return { content: aggregated.content, completionTokens: aggregated.completionTokens, maxTokens }
}

/** 输出预算：EXTRACTION_MAX_TOKENS 默认 8192；非法配置（0/负数/非数字）回落默认，配置事故不变成抽取事故。 */
function normalizedMaxTokens(): number {
  const raw = Number(process.env.EXTRACTION_MAX_TOKENS ?? 8192)
  if (!Number.isFinite(raw) || raw < 1) return 8192
  return Math.floor(raw)
}

/** 结构侦察：报告资料的单元锚点清单，不抽取内容。 */
export async function extractOutline(options: Omit<ChatCallOptions, 'system'>): Promise<MaterialOutline> {
  const result = await chatJson({ ...options, purpose: 'extract-outline', system: OUTLINE_SYSTEM_PROMPT })
  const parsed = parseJsonContent(result.content)
  if (!isRecord(parsed)) throw new Error('MATERIAL_EXTRACTION_BAD_RESPONSE: 侦察响应必须是 JSON 对象')
  if (typeof parsed.structured !== 'boolean') {
    throw new Error('MATERIAL_EXTRACTION_BAD_RESPONSE: structured 必须是布尔值')
  }
  if (!Array.isArray(parsed.sections)) {
    throw new Error('MATERIAL_EXTRACTION_BAD_RESPONSE: sections 必须是数组')
  }
  const sections = parsed.sections.map((section, index) => {
    if (!isRecord(section)) throw new Error(`MATERIAL_EXTRACTION_BAD_RESPONSE: sections[${index}] 必须是对象`)
    // firstLine 允许缺省/空串：单元极短（如单词表只有标题行）时模型给不出正文开头，
    // 定位还有 label 原文与空白归一化两级可用
    const firstLine = typeof section.firstLine === 'string' ? section.firstLine : ''
    return { label: requireString(section.label, `sections[${index}].label`), firstLine }
  })
  return { title: requireString(parsed.title, 'title'), subject: parsed.subject, structured: parsed.structured, sections }
}

/** 单元抽取的产出：条目 + 输出用量（编排层据此打完成日志与预算告警）。 */
export interface SectionExtraction {
  entries: ExtractionDraft['sections'][number]['entries']
  completionTokens: number | null
  maxTokens: number
}

/** 单元抽取：把单个板块文本整理成五类条目，逐条过 requireEntryPayload 严格校验。 */
export async function extractSectionEntries(options: Omit<ChatCallOptions, 'system'>): Promise<SectionExtraction> {
  const result = await chatJson({ ...options, purpose: 'extract-section', system: SECTION_SYSTEM_PROMPT })
  const parsed = parseJsonContent(result.content)
  if (!isRecord(parsed) || !Array.isArray(parsed.entries)) {
    throw new Error('MATERIAL_EXTRACTION_BAD_RESPONSE: entries 必须是数组')
  }
  // 条目级容错：LLM 单条噪声（缺字段/空 points）跳过不失败整份——整份失败的代价是
  // 用户重跑几分钟 + 烧钱，确认页少一条可编辑内容的代价更小；warn 留痕不静默，
  // 顶层结构错误（非 JSON/entries 非数组）仍整体抛
  const entries: ExtractionDraft['sections'][number]['entries'] = []
  for (const [index, entry] of parsed.entries.entries()) {
    if (!isRecord(entry)) {
      logger.warn(`[extraction] entries[${index}] 跳过：不是对象`)
      continue
    }
    try {
      entries.push(requireEntryPayload(entry.kind, entry.payload))
    } catch (error) {
      logger.warn(`[extraction] entries[${index}] 跳过无效条目：${error instanceof Error ? error.message : error}`)
    }
  }
  return { entries, completionTokens: result.completionTokens, maxTokens: result.maxTokens }
}

/** 全文退化抽取：单次调用产出完整草稿与输出用量（无结构资料/全锚定位失败的现状行为）。 */
export async function extractWholeTextDraft(options: Omit<ChatCallOptions, 'system'>): Promise<{ draft: ExtractionDraft; completionTokens: number | null; maxTokens: number }> {
  const result = await chatJson({ ...options, purpose: 'extract-whole', system: WHOLE_TEXT_SYSTEM_PROMPT })
  return { draft: requireDraft(parseJsonContent(result.content)), completionTokens: result.completionTokens, maxTokens: result.maxTokens }
}

/** 聚合的 JSON 文本 → 对象：解析失败时打日志留排障证据（流中断 vs 非 JSON 输出）。 */
function parseJsonContent(content: string): unknown {
  if (content === '') throw new Error('MATERIAL_EXTRACTION_BAD_RESPONSE')
  try {
    return JSON.parse(content) as unknown
  } catch {
    // 大资料排障证据：聚合长度与首尾片段，分清「流中断在半截 JSON」还是「输出根本不是 JSON」
    logger.warn(
      `[extraction] 抽取输出解析失败：聚合 ${content.length} 字符，头部=${content.slice(0, 80)}，尾部=${content.slice(-80)}`,
    )
    throw new Error('MATERIAL_EXTRACTION_BAD_RESPONSE')
  }
}

/** 聚合流式响应：拼接 delta 片段直到 [DONE]，顺带提取末帧 usage 的 completion_tokens。 */
async function aggregateSseContent(response: Response): Promise<{ content: string; completionTokens: number | null }> {
  if (!response.body) throw new Error('MATERIAL_EXTRACTION_UNAVAILABLE (空响应体)')
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let content = ''
  let completionTokens: number | null = null
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    for (;;) {
      const newlineIndex = buffer.indexOf('\n')
      if (newlineIndex < 0) break
      const line = buffer.slice(0, newlineIndex).trim()
      buffer = buffer.slice(newlineIndex + 1)
      if (!line.startsWith('data:')) continue
      const payload = line.slice(5).trim()
      if (payload === '[DONE]') return { content, completionTokens }
      try {
        // usage 帧的 choices 是空数组（delta 取不到值），content 与 usage 互不干扰
        const parsed = JSON.parse(payload) as { choices?: { delta?: { content?: unknown } }[]; usage?: { completion_tokens?: unknown } | null }
        const delta = parsed.choices?.[0]?.delta?.content
        if (typeof delta === 'string') content += delta
        if (parsed.usage && typeof parsed.usage.completion_tokens === 'number') {
          completionTokens = parsed.usage.completion_tokens
        }
      } catch {
        // 非 JSON 行（部分网关的注释/心跳）跳过，不中断聚合
      }
    }
  }
  return { content, completionTokens }
}
