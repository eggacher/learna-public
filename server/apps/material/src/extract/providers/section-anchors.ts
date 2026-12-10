/**
 * 单元锚点定位（两段式抽取的第一段产物 → 正文文本段）。
 *
 * 为什么不信 LLM 报的位置：侦察调用拿到的是纯文本，LLM 报不出可靠的页码/字符偏移
 * （只会编造）；而单元标题原文必然出现在正文里（目录里也有一份），`lastIndexOf`
 * 取最后一次出现即正文起点，对 LLM 幻觉免疫。
 * 纯函数、无 LLM、无 IO：定位规则有六条边界（见 locateSectionRanges），独立成文件配单测。
 */

/** 侦察调用给出的单元锚点：label 抄原文标题，firstLine 抄该单元正文开头 20~30 字。 */
export interface SectionAnchor {
  label: string
  firstLine: string
}

/** 一个可抽取的文本段：全文 [start, end)，anchorMatched=false 表示由兜底/退化规则定位。 */
export interface SectionRange {
  label: string
  start: number
  end: number
  anchorMatched: boolean
}

/** 去空白副本：normalized 是去掉全部空白字符后的文本，originalIndexAt[i] 是 normalized[i] 在原文中的下标。 */
interface WhitespaceFreeText {
  normalized: string
  originalIndexAt: number[]
}

/** 构建去空白副本与回映射表：标题断行、OCR 混入空格不应破坏定位。 */
function buildWhitespaceFreeText(text: string): WhitespaceFreeText {
  const normalizedChars: string[] = []
  const originalIndexAt: number[] = []
  for (let index = 0; index < text.length; index++) {
    if (/\s/.test(text[index] ?? '')) continue
    normalizedChars.push(text[index] as string)
    originalIndexAt.push(index)
  }
  return { normalized: normalizedChars.join(''), originalIndexAt }
}

/** lastIndexOf 的空串防御：'' 会返回 haystack 长度造成误判，这里统一返回 -1。 */
function lastIndexOfLiteral(haystack: string, needle: string): number {
  if (needle === '') return -1
  return haystack.lastIndexOf(needle)
}

/** 去空白空间里的 lastIndexOf：命中下标经映射表还原为原文下标；找不到返回 -1。 */
function lastIndexOfWhitespaceFree(haystack: WhitespaceFreeText, needle: string): number {
  const normalizedNeedle = buildWhitespaceFreeText(needle).normalized
  if (normalizedNeedle === '') return -1
  const matchAt = haystack.normalized.lastIndexOf(normalizedNeedle)
  if (matchAt < 0) return -1
  return haystack.originalIndexAt[matchAt] ?? -1
}

/**
 * 定位单个锚点：firstLine 原文 → firstLine 去空白 → label 原文 → label 去空白，四级递降。
 * firstLine 优先于 label：它的语义是「单元正文第一句」，命中必在正文；而 label 与
 * 目录行相似度极高（目录本身就是标题列表），正文标题格式漂移时 label 只能命中目录
 * 造成段错位（真机验收踩过：第四单元段落在目录区只有 389 字符，正文混进第三单元段）
 */
function locateAnchor(text: string, whitespaceFree: WhitespaceFreeText, anchor: SectionAnchor): number {
  const firstLineDirect = lastIndexOfLiteral(text, anchor.firstLine)
  if (firstLineDirect >= 0) return firstLineDirect
  const firstLineWhitespaceFree = lastIndexOfWhitespaceFree(whitespaceFree, anchor.firstLine)
  if (firstLineWhitespaceFree >= 0) return firstLineWhitespaceFree
  const labelDirect = lastIndexOfLiteral(text, anchor.label)
  if (labelDirect >= 0) return labelDirect
  return lastIndexOfWhitespaceFree(whitespaceFree, anchor.label)
}

/**
 * 按「锚点在全文最后一次出现的位置」切分正文为可抽取文本段。
 *
 * 六条规则：
 * 1. 每个锚点独立定位：firstLine 原文 `lastIndexOf`（语义即正文，优先）→ 去空白归一化 → label 原文 → label 去空白。
 * 2. 定位后按 start 升序排序（LLM 报的单元顺序可能与正文顺序相反），段 i = [start_i, start_{i+1})，末段到文末。
 * 3. 非首锚定位失败：不出段（内容物理上落在前一段文本里，前一段抽取自然覆盖），anchorMatched=false 的语义由调用方 warn。
 * 4. 首锚失败：start 取 0（目录区约几百字符混入首段，可接受的受控妥协）。
 * 5. 全部锚点失败（含空锚点列表）：返回覆盖全文的单一 range，调用方退化为单次全文抽取。
 * 6. 定位后为空段（与相邻锚点同位，start >= end）：丢弃。
 */
export function locateSectionRanges(text: string, anchors: SectionAnchor[]): SectionRange[] {
  const whitespaceFree = buildWhitespaceFreeText(text)

  const located = anchors.map((anchor) => ({
    anchor,
    start: locateAnchor(text, whitespaceFree, anchor),
  }))
  const hasAnyMatch = located.some((entry) => entry.start >= 0)
  // 全锚失败：退化单一全文段，调用方走单次全文抽取（现有行为的兜底）
  if (!hasAnyMatch) {
    return [
      {
        label: anchors[0]?.label ?? '',
        start: 0,
        end: text.length,
        anchorMatched: false,
      },
    ]
  }

  // 候选段起点：首锚失败取 0（无前段覆盖它）；其余锚定位失败直接出局（内容物理落在前段）
  const candidates = located
    .filter((entry, index) => index === 0 || entry.start >= 0)
    .map((entry, index) => ({
      ...entry,
      effectiveStart: index === 0 && entry.start < 0 ? 0 : entry.start,
    }))
  candidates.sort((left, right) => left.effectiveStart - right.effectiveStart)

  const ranges: SectionRange[] = []
  for (let index = 0; index < candidates.length; index++) {
    const current = candidates[index] as (typeof candidates)[number]
    const next = candidates[index + 1]
    const end = next ? next.effectiveStart : text.length
    // 空段丢弃：两个锚点命中同一位置时先到者没有内容
    if (current.effectiveStart >= end) continue
    ranges.push({
      label: current.anchor.label,
      start: current.effectiveStart,
      end,
      anchorMatched: current.start >= 0,
    })
  }
  return ranges
}
