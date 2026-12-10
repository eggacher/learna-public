/**
 * 模板注册表（S18 拍板 #9）：题型识别与模板快道的唯一入口。
 *
 * 识别与参数抽取分两层：先正则（零成本、可单测，fake 档只靠它），
 * 抽不出再由上层问 LLM（B 步端口）——正则命中才进快道，抽不出参数绝不硬凑。
 */
import { createHash } from 'node:crypto'
import { buildChickenRabbitScript, CHICKEN_RABBIT_MODEL, validateChickenRabbitParams, type ChickenRabbitParams } from './templates/chicken-rabbit'
import { buildGeneralHorseScript, GENERAL_HORSE_MODEL } from './templates/general-horse'
import type { SceneScript } from '@learna/contracts'
import { buildFractionTelescopeScript, extractFractionTelescopeParams, FRACTION_TELESCOPE_MODEL } from './templates/fraction-telescope'

export type TemplateModel = typeof CHICKEN_RABBIT_MODEL | typeof GENERAL_HORSE_MODEL | typeof FRACTION_TELESCOPE_MODEL

export interface TemplateEntry {
  model: TemplateModel
  /** 题型识别：命中返回 true（正则层，宁可漏不要错——漏了还有自动生成兜着） */
  matches(problemText: string): boolean
  /** 从题面抽参数：抽不出返回 null（上层落自动道或放弃，不编数值） */
  tryExtractParams(problemText: string): Record<string, number> | null
  /** 组装脚本（入参已过校验） */
  buildScript(params: Record<string, number>, problemText: string, fingerprint: string): SceneScript
}

const chickenRabbit: TemplateEntry = {
  model: CHICKEN_RABBIT_MODEL,
  matches: (text) => /鸡/.test(text) && (/兔/.test(text) || /同笼/.test(text)),
  tryExtractParams: (text) => extractChickenRabbitParams(text),
  buildScript: (params, problemText, fingerprint) =>
    buildChickenRabbitScript(validateOrThrow(params), problemText, fingerprint),
}

const generalHorse: TemplateEntry = {
  model: GENERAL_HORSE_MODEL,
  // 将军饮马变体多：饮马/喝水 + 河边 + 最短，命其二即认（宁漏勿错）
  matches: (text) => {
    const hits = [
      /将军/.test(text),
      /饮马/.test(text),
      /河/.test(text) && /(喝|饮)/.test(text),
      /最短/.test(text),
    ].filter(Boolean).length
    return hits >= 2
  },
  // 视觉结构恒定，无需从题面抽数值
  tryExtractParams: () => ({}),
  buildScript: (_params, problemText, fingerprint) => buildGeneralHorseScript(problemText, fingerprint),
}

const fractionTelescope: TemplateEntry = {
  model: FRACTION_TELESCOPE_MODEL,
  matches: (text) => extractFractionTelescopeParams(text) !== null,
  tryExtractParams: (text) => {
    const params = extractFractionTelescopeParams(text)
    return params ? { start: params.start, end: params.end } : null
  },
  buildScript: (params, problemText, fingerprint) => buildFractionTelescopeScript(
    { start: params.start, end: params.end },
    problemText,
    fingerprint,
  ),
}

const TEMPLATES: TemplateEntry[] = [chickenRabbit, generalHorse, fractionTelescope]

export function findTemplateByModel(model: string): TemplateEntry | null {
  return TEMPLATES.find((template) => template.model === model) ?? null
}

export function detectTemplate(problemText: string): TemplateEntry | null {
  return TEMPLATES.find((template) => template.matches(problemText)) ?? null
}

/** 题型+题面指纹（拍板 #10 的缓存键）：归一化空白后 sha256，同题全网一份产物。 */
export function sceneFingerprint(model: string, problemText: string): string {
  return createHash('sha256').update(`${model}\n${normalizeProblemText(problemText)}`).digest('hex')
}

function normalizeProblemText(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

function validateOrThrow(params: Record<string, number>): ChickenRabbitParams {
  const candidate = { heads: params.heads, legs: params.legs }
  const validated = validateChickenRabbitParams(candidate)
  if (!validated.ok) throw new Error(`CHICKEN_RABBIT_PARAMS_INVALID: ${validated.reason}`)
  return validated.value
}

/** 鸡兔同笼抽参数：常见题面语序的穷举，全部失配返回 null。 */
function extractChickenRabbitParams(text: string): Record<string, number> | null {
  const patterns: RegExp[] = [
    /(\d+)\s*个头[^。]*?(\d+)\s*(?:只|个)脚/,
    /头(?:数)?[有是为]?\s*(\d+)[^。]*?脚(?:数)?[有是为]?\s*(\d+)/,
    /(\d+)\s*个头[，,]\s*(\d+)\s*只脚/,
  ]
  for (const pattern of patterns) {
    const match = text.match(pattern)
    if (!match) continue
    const heads = Number(match[1])
    const legs = Number(match[2])
    if (validateChickenRabbitParams({ heads, legs }).ok) {
      return { heads, legs }
    }
  }
  return null
}
