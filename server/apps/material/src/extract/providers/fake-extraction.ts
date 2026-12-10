/**
 * 门禁用确定性抽取替身（EXTRACTION_PROVIDER=fake）：不调网络、不烧钱，
 * 用纯文本规则产出结构相同的草稿——门禁验的是「文本进、草稿出、校验过」，
 * 抽取质量由离线评测与样张验收负责（纪律：LLM 质量不进门禁）。
 *
 * 确定性规则（稳定可断言）：
 * - 「# xxx」或「第X单元/Unit X」开头 → 新板块；
 * - 「词：释义」或「词:释义」（全/半角冒号）→ WORD；
 * - 其余非空行 → POINT（整行进 points）。
 */
import type {
  ExtractionDraft,
  ExtractionInput,
  ExtractionPort,
} from '../extraction.port'

const SECTION_HEAD_RE = /^(#\s*.+|第[一二三四五六七八九十\d]+[单元课讲章].*|Unit\s*\d+.*)$/i
const WORD_LINE_RE = /^([^：:]{1,40})[：:]([^：:]{1,80})$/

export function createFakeExtraction(): ExtractionPort {
  return {
    provider: 'fake',
    async extract(input: ExtractionInput): Promise<ExtractionDraft> {
      const sections: ExtractionDraft['sections'] = []
      let current: ExtractionDraft['sections'][number] | null = null
      let title = ''

      for (const rawLine of input.text.split(/\r?\n/)) {
        const line = rawLine.trim()
        if (line === '') continue

        if (SECTION_HEAD_RE.test(line)) {
          current = { label: line.replace(/^#\s*/, ''), entries: [] }
          sections.push(current)
          continue
        }
        if (title === '' && !SECTION_HEAD_RE.test(line)) {
          title = line.slice(0, 30)
        }

        const wordMatch = WORD_LINE_RE.exec(line)
        if (wordMatch) {
          current ??= { label: '未分组', entries: [] }
          if (!sections.includes(current)) sections.push(current)
          current.entries.push({
            kind: 'WORD',
            payload: { word: wordMatch[1].trim(), meaning: wordMatch[2].trim() },
          })
          continue
        }

        current ??= { label: '未分组', entries: [] }
        if (!sections.includes(current)) sections.push(current)
        current.entries.push({ kind: 'POINT', payload: { heading: line.slice(0, 20), points: [line] } })
      }

      return {
        title: title || '教辅资料',
        subject: 'UNKNOWN',
        sections,
      }
    },
  }
}
