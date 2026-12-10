/**
 * 题目语义切片（R 小步）。
 *
 * 规则来自卡片：按结构与意义边界拆，不按字数硬截，也不把整页多题混成一个文档。
 * - 短题整题一块；
 * - 有小问（（1）（2）/①②/1. 2.）时，题干独立成块，每个小问一块，并指回题干；
 * - 仍超预算时，按句号/分号边界继续切，绝不从句子中间截断；
 * - 共用条件（"已知……"、单位、图表说明）作为条件块单独保留，并挂到题干下；
 * - 错因与解析都切成独立于题干的块（卡片：长解析与错因要切进去，并标记为解析块，防止被当成题干），
 *   错因用契约里预留的 ERROR_CAUSE，与完整解析 EXPLANATION 分开。
 *
 * 切片不调用模型：优先用已有的标点与小问结构；模型只用于 embedding。
 */
import { createHash } from 'node:crypto'

/** 切片策略版本：策略一改就换版本，新旧块不混查（卡片要求）。 */
export const CHUNK_STRATEGY_VERSION = 'semantic-v1'

/** 单块正文预算（字符）。卡片要求由样例定，这里取一个保守值并在文档里记录依据。 */
export const CHUNK_MAX_CHARS = 220

/** 与契约的 MistakeChunkType 同一套；ERROR_CAUSE 是批改侧判出的错因，EXPLANATION 是完整解析。 */
export type ChunkType = 'STEM' | 'SUB_QUESTION' | 'CONDITION' | 'STEP' | 'ANSWER' | 'EXPLANATION' | 'ERROR_CAUSE'

export interface SemanticChunk {
  /** 题内顺序，从 0 开始 */
  index: number
  type: ChunkType
  text: string
  /** 父块的 index（不是 id）：子问指回题干，便于回取共用条件 */
  parentIndex: number | null
  textHash: string
}

export interface ChunkInput {
  question: string
  studentAnswer?: string | null
  explanation?: string | null
  /**
   * 这次作答错在哪一步（批改侧判定理由）。
   * 它是新增的输入，老数据这一栏为空、切片结果与原先完全一致，所以不升 CHUNK_STRATEGY_VERSION；
   * 错因从无到有的存量题（回填）由回填单独重建索引。
   */
  errorReason?: string | null
  /** 图表题：纯文本不足以表达，检索命中时要提示看原图 */
  hasDiagram?: boolean
}

/** 小问起始标记：中文括号、英文括号、圈号、行首数字点。 */
const SUB_QUESTION_START =
  /(?:^|\n)\s*(?:[（(]\s*\d+\s*[)）]|[①-⑩]|\d+\s*[.、]\s*(?=\S))/g

const CONDITION_HINT = /(?:已知|条件|注意|单位|要求|如图|下图|图中)/

export function textHashOf(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 32)
}

/** 规范化：去首尾空白、压缩连续空白与换行，保留全角符号与数字（它们影响题意）。 */
export function normalizeChunkText(text: string): string {
  return text.replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ').replace(/\n{2,}/g, '\n').trim()
}

/**
 * 按句读边界切分，只在句子之间下刀。
 * 中文题目的边界基本是 。；！？ 与换行；英文题目补充 . ; ? !
 */
export function splitBySentence(text: string, budget = CHUNK_MAX_CHARS): string[] {
  if (text.length <= budget) return text ? [text] : []

  const pieces = text
    .split(/(?<=[。；！？!?;])|(?<=\n)/)
    .map((piece) => piece.trim())
    .filter(Boolean)

  const chunks: string[] = []
  let current = ''
  for (const piece of pieces) {
    // 单句仍超预算：只能在标点/空格处退让，绝不切在字中间
    if (piece.length > budget) {
      if (current) {
        chunks.push(current)
        current = ''
      }
      chunks.push(...forceSplit(piece, budget))
      continue
    }
    if (current.length + piece.length > budget) {
      chunks.push(current)
      current = piece
    } else {
      current += piece
    }
  }
  if (current) chunks.push(current)
  return chunks
}

/** 兜底：优先在逗号/顿号/空格处断开；实在没有边界才按长度切（并记录，便于发现劣化）。 */
function forceSplit(piece: string, budget: number): string[] {
  const result: string[] = []
  let rest = piece
  while (rest.length > budget) {
    const window = rest.slice(0, budget)
    const lastBreak = Math.max(
      window.lastIndexOf('，'),
      window.lastIndexOf('、'),
      window.lastIndexOf(','),
      window.lastIndexOf(' '),
    )
    const cut = lastBreak > budget * 0.5 ? lastBreak + 1 : budget
    result.push(rest.slice(0, cut).trim())
    rest = rest.slice(cut)
  }
  if (rest.trim()) result.push(rest.trim())
  return result
}

/** 判断题目是否含小问结构，并给出每个小问的起始位置。 */
function locateSubQuestions(question: string): { start: number; end: number }[] {
  const matches = [...question.matchAll(SUB_QUESTION_START)]
  if (matches.length < 2) return []
  return matches.map((match, order) => ({
    start: match.index ?? 0,
    end: order + 1 < matches.length ? (matches[order + 1].index ?? question.length) : question.length,
  }))
}

/**
 * 主入口：产出按语义边界切好的块列表。
 * 顺序约定：题干 → 条件 → 小问，父块永远在子块之前，便于回取时按 index 拼回。
 */
export function chunkQuestion(input: ChunkInput): SemanticChunk[] {
  const question = normalizeChunkText(input.question ?? '')
  const chunks: SemanticChunk[] = []
  if (!question) return chunks

  const push = (type: ChunkType, text: string, parentIndex: number | null) => {
    const normalized = normalizeChunkText(text)
    if (!normalized) return
    chunks.push({
      index: chunks.length,
      type,
      text: normalized,
      parentIndex,
      textHash: textHashOf(normalized),
    })
  }

  const subQuestions = locateSubQuestions(question)

  // 短题或没有小问结构：整题一块（这本身就是按语义边界切）
  if (subQuestions.length === 0 && question.length <= CHUNK_MAX_CHARS) {
    push('STEM', question, null)
    pushExtras(input, push, 0)
    return chunks
  }

  // 有结构：先切出共用题干
  const stemText = subQuestions.length > 0 ? question.slice(0, subQuestions[0].start).trim() : question
  const conditionLines = stemText.split('\n').filter((line) => CONDITION_HINT.test(line))
  const mainStem = conditionLines.length > 0 && stemText.length > CHUNK_MAX_CHARS
    ? stemText.split('\n').filter((line) => !CONDITION_HINT.test(line)).join('\n')
    : stemText

  const stemParts = splitBySentence(mainStem)
  stemParts.forEach((part, order) => push('STEM', part, order === 0 ? null : 0))
  const stemIndex = chunks.length > 0 ? 0 : null

  if (stemParts.length > 0 && conditionLines.length > 0) {
    push('CONDITION', conditionLines.join('\n'), stemIndex)
  }

  if (subQuestions.length > 0) {
    for (const range of subQuestions) {
      const section = question.slice(range.start, range.end).trim()
      // 一个小问本身仍可能超预算（含多个步骤），继续按句子切，并都挂到题干下
      splitBySentence(section).forEach((part) => push('SUB_QUESTION', part, stemIndex))
    }
  } else {
    // 无小问但超长：按句子切，后续块挂到首块
    splitBySentence(question).forEach((part, order) => {
      if (order === 0 && chunks.length > 0) return
      push('STEM', part, order === 0 ? null : 0)
    })
  }

  pushExtras(input, push, stemIndex ?? 0)
  return chunks
}

/** 作答、错因与解析单独成块：它们是「孩子怎么错的」的证据，不与题干混在一起。 */
function pushExtras(
  input: ChunkInput,
  push: (type: ChunkType, text: string, parentIndex: number | null) => void,
  parentIndex: number,
): void {
  const answer = normalizeChunkText(input.studentAnswer ?? '')
  if (answer) push('ANSWER', answer, parentIndex)
  // 错因在前、解析在后：先看「哪一步错了」，再看完整解法，与详情页的阅读顺序一致。
  const errorReason = normalizeChunkText(input.errorReason ?? '')
  if (errorReason) {
    for (const part of splitBySentence(errorReason)) push('ERROR_CAUSE', part, parentIndex)
  }
  const explanation = normalizeChunkText(input.explanation ?? '')
  if (explanation) {
    for (const part of splitBySentence(explanation)) push('EXPLANATION', part, parentIndex)
  }
}

/**
 * embedding 输入：块正文 + 必要的题干上下文 + 知识点路径 + 块类型。
 * 卡片要求：上下文要带够，但完整原作答不作标准答案；图形题明确标注需看原图。
 */
export function embeddingInputOf(
  chunk: SemanticChunk,
  context: { knowledgePointPath: string; stem: string | null; hasDiagram: boolean },
): string {
  const lines = [
    `知识点：${context.knowledgePointPath}`,
    `片段类型：${chunk.type}`,
  ]
  if (chunk.type !== 'STEM' && context.stem) {
    lines.push(`共用题干：${context.stem.slice(0, CHUNK_MAX_CHARS)}`)
  }
  lines.push(`内容：${chunk.text}`)
  if (context.hasDiagram) lines.push('说明：本题含图，纯文本不足以表达图形，必要时需看原图。')
  return lines.join('\n')
}
