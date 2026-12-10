/**
 * 真实抽取适配器（两段式）：结构侦察 → 锚点定位 → 逐单元并行抽取 → 合并草稿。
 *
 * 为什么两段：单次全文抽取的输出 token 与整份资料页数成正比，长资料会撞模型
 * 输出预算被模型「完整收尾」式静默截断（S17 事故：66 页 8 单元只抽出 3 个，
 * JSON 还是闭合的，校验全过）；两段式后每次调用的输出只与单个单元的体量成正比，
 * 输出预算从瓶颈方程里消失，页数不再构成丢内容风险。
 * 供应商可换是拍板结论：豆包方舟与 DeepSeek 官方同协议，换供应商只动
 * EXTRACTION_* 环境变量，不改代码。
 *
 * 退化路径（受控妥协）：无结构资料（侦察 structured=false）与全锚定位失败走
 * 单次全文抽取（改造前的现状行为）；单元自身超长的截断告警见 extraction-calls 日志。
 */
import { logger } from '@server/log'
import {
  requireDraft,
  type ExtractionDraft,
  type ExtractionInput,
  type ExtractionPort,
} from '../extraction.port'
import { locateSectionRanges } from './section-anchors'
import { extractOutline, extractSectionEntries, extractWholeTextDraft, type ChatCallOptions } from './extraction-calls'

// 超长资料截断：抽取是确认页草稿不是存档，丢尾部比烧钱强；仅全文退化路径可能触达
const MAX_CHARS = 60_000

export interface OpenAiExtractionOptions {
  apiKey?: string
  baseUrl?: string
  model?: string
}

export function createOpenAiExtraction(options: OpenAiExtractionOptions = {}): ExtractionPort {
  const apiKey = options.apiKey ?? process.env.EXTRACTION_API_KEY
  const baseUrl = (options.baseUrl ?? process.env.EXTRACTION_BASE_URL ?? '').replace(/\/$/, '')
  const model = options.model ?? process.env.EXTRACTION_MODEL ?? ''
  const provider = model ? `openai:${model}` : 'openai'

  return {
    provider,
    async extract(input: ExtractionInput): Promise<ExtractionDraft> {
      if (!apiKey || !baseUrl || !model) throw new Error('MATERIAL_EXTRACTION_NOT_CONFIGURED')
      const chatOptions: Omit<ChatCallOptions, 'system' | 'user'> = { apiKey, baseUrl, model }

      // 第一段：结构侦察。输出只有单元锚点清单（几百 token），永不撞输出预算
      const outline = await withRetryOnce('侦察', () => extractOutline({ ...chatOptions, user: outlineUser(input) }))
      if (!outline.structured || outline.sections.length === 0) {
        return extractWholeTextWithGuard(input, chatOptions)
      }
      // 锚点定位：单元标题原文在全文最后一次出现即正文起点（LLM 报不出可靠位置）
      const ranges = locateSectionRanges(input.text, outline.sections)
      // 全锚失败退化为单一全文段：与无结构资料同一出路（现状行为）
      if (ranges.length === 1 && !ranges[0]?.anchorMatched) {
        return extractWholeTextWithGuard(input, chatOptions)
      }

      // 第二段：逐单元并行抽取。任一单元失败整体抛错（worker 重领幂等重跑，不部分落库）
      const concurrency = normalizedConcurrency()
      const entriesList = await runWithConcurrency(ranges, concurrency, async (range) => {
        const sectionText = input.text.slice(range.start, range.end)
        return withRetryOnce(`unit ${range.label.slice(0, 20)}`, async () => {
          const result = await extractSectionEntries({
            ...chatOptions,
            user: sectionUser(input.hint, range.label, sectionText),
          })
          logUnitBudget(range.label, sectionText.length, result.completionTokens, result.maxTokens)
          return result.entries
        })
      })

      // 合并后整体过 requireDraft：label trim/默认名兜底与 subject 字面量校验统一出口
      return requireDraft({
        title: outline.title,
        subject: outline.subject,
        sections: ranges.map((range, index) => ({ label: range.label, entries: entriesList[index] ?? [] })),
      })
    },
  }
}

/** 退化路径：单次全文抽取。超长截断不再静默（S17 前的静默截断是事故放大器），用量同样观测。 */
async function extractWholeTextWithGuard(
  input: ExtractionInput,
  chatOptions: Omit<ChatCallOptions, 'system' | 'user'>,
): Promise<ExtractionDraft> {
  if (input.text.length > MAX_CHARS) {
    logger.warn(`[extraction] 全文退化抽取输入超长截断 ${input.text.length} -> ${MAX_CHARS} 字符，尾部内容不进草稿`)
  }
  const text = input.text.length > MAX_CHARS ? `${input.text.slice(0, MAX_CHARS)}\n…（后文截断）` : input.text
  const result = await extractWholeTextDraft({ ...chatOptions, user: text })
  logUnitBudget('全文（退化路径）', text.length, result.completionTokens, result.maxTokens)
  return result.draft
}

/**
 * 输出预算观测：每次抽取调用的 completion/max 日志 + 接近上限告警。
 * 为什么 0.95：接近上限时模型会开始压缩或提前收尾，内容已不可信；
 * 这条 warn 是「静默丢内容」的唯一可见信号（S17 事故的制度化防线）。
 */
function logUnitBudget(label: string, inputChars: number, completionTokens: number | null, maxTokens: number): void {
  const shortLabel = label.slice(0, 20)
  logger.info(`[extraction] unit done ${shortLabel} inChars=${inputChars} completion=${completionTokens ?? '未知'}/${maxTokens}`)
  if (completionTokens !== null && completionTokens >= maxTokens * 0.95) {
    logger.warn(`[extraction] unit ${shortLabel} 输出 ${completionTokens} tokens 已达预算上限 ${maxTokens} 的 95%，疑似被截断——该单元内容可能不完整`)
  }
}

/** 侦察调用的用户消息：全文 + 可选提示。 */
function outlineUser(input: ExtractionInput): string {
  const prefix = input.hint ? `资料提示：${input.hint}\n\n` : ''
  return `${prefix}资料文本：\n${input.text}`
}

/** 单元调用的用户消息：单元文本段 + 锚点 label（给模型上下文方向）。 */
function sectionUser(hint: string | undefined, label: string, sectionText: string): string {
  const prefix = hint ? `资料提示：${hint}\n\n` : ''
  return `${prefix}单元「${label}」的文本：\n${sectionText}`
}

/** 并行度取整兜底：env 配错（0/负数/非数字）时回落默认 2，不让配置事故变成抽取事故。 */
function normalizedConcurrency(): number {
  const raw = Number(process.env.EXTRACTION_UNIT_CONCURRENCY ?? 2)
  if (!Number.isFinite(raw) || raw < 1) return 2
  return Math.floor(raw)
}

/**
 * 偶发传输失败的调用级重试：方舟网关对长流会中途排断连接（流中断/半截 JSON），
 * 一次重试把整份资料失败率压到可接受（8 单元 × 单次失败率 ≈ 整份 15% → 重试后 ≈ 1%）；
 * 连续两次失败才向上抛。单元调用几分钱一次，重试成本可忽略。
 */
async function withRetryOnce<T>(name: string, task: () => Promise<T>): Promise<T> {
  try {
    return await task()
  } catch (error) {
    logger.warn(`[extraction] ${name} 首次失败，重试一次：${error instanceof Error ? error.message : error}`)
    return task()
  }
}

/** 有界并行池：按 cursor 发放任务，结果数组保持与输入同序（合并 sections 顺序依赖它）。 */
async function runWithConcurrency<T, R>(items: T[], limit: number, worker: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length)
  let cursor = 0
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (;;) {
      const index = cursor
      cursor += 1
      if (index >= items.length) return
      results[index] = await worker(items[index] as T)
    }
  })
  await Promise.all(runners)
  return results
}
