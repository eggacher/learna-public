/**
 * 从原话切出孩子点名的中文词条（2026-12-06 用户拍板「按分隔符切」）：
 * 「听写 耸立 盘旋」「帮我听写耸立、盘旋」→ [耸立, 盘旋]。
 * 中文没有词界，只认「听写」之后用空格、顿号、逗号、分号、和/与/及隔开的汉字串，2–8 个字才算词；
 * 「听写耸立盘旋」这种连写不切（切错比不切更糟），仍走追问。英文点名词由 extractNamedWords 负责。
 */

/** 标点与空白分隔符。 */
const LIST_SEPARATOR = /[\s,，、;；：:]+/

/** 连词分隔：「耸立和盘旋」要切，「和蔼」「及时」不能切，所以单独处理。 */
const CONJUNCTION = /[和与及]/

/** 「听写」后面这一段才是词表；前面多是「老师让我们」「帮我」之类的铺垫。 */
const DICTATION_VERB = /听写|默写/g

/** 词条前后常粘着的口头成分：剥掉后再判是不是词。 */
const LEADING_FILLERS = /^(?:一下|一遍|下面|这几个|以下|的)+/
const TRAILING_FILLERS = /(?:这几个词|这些词|几个词|词语|生字|单词|词组|短语|句子|句型|吧|呢|啊|吗|一下)+$/

/** 剥完还带这些字的就不是词条，而是句子成分（「帮我准备一下」「这几个」）。 */
const NON_ENTRY_CHARACTER = /[我你他她这那吗呢吧啊么帮请听写]/

const CHINESE_ENTRY = /^[\u4e00-\u9fff]{2,8}$/

/** 板块名先剔掉（与 dictation-rules 的板块口径一致）：「听写第三课 耸立」里的「第三课」不是要听的词。 */
const SECTION_FRAGMENT = /(?:unit|lesson|module)\s*\d+|第[一二三四五六七八九十\d]+[单元课讲]/gi

/** 连词两边都至少两个字才按连词切；否则连词是词的一部分。 */
function splitByConjunction(piece: string): string[] {
  const parts = piece.split(CONJUNCTION)
  return parts.length > 1 && parts.every((part) => part.trim().length >= 2) ? parts : [piece]
}

function cleanSegment(segment: string): string {
  return segment.trim().replace(LEADING_FILLERS, '').replace(TRAILING_FILLERS, '')
}

export function extractNamedChineseWords(text: string): string[] {
  const withoutSection = text.replace(SECTION_FRAGMENT, ' ')
  const verbs = [...withoutSection.matchAll(DICTATION_VERB)]
  const lastVerb = verbs.at(-1)
  if (lastVerb?.index === undefined) {
    return []
  }
  const afterVerb = withoutSection.slice(lastVerb.index + lastVerb[0].length)
  const segments = afterVerb.split(LIST_SEPARATOR).flatMap(splitByConjunction)
  // 只有一段说明「听写」后面没有任何分隔：要么是连写（耸立盘旋），要么是「这些词语」这类指代，都不切
  if (segments.filter((segment) => segment.trim()).length < 2 && !/^[\s：:]/.test(afterVerb)) {
    return []
  }
  const words: string[] = []
  for (const segment of segments) {
    const word = cleanSegment(segment)
    if (CHINESE_ENTRY.test(word) && !NON_ENTRY_CHARACTER.test(word) && !words.includes(word)) {
      words.push(word)
    }
  }
  return words
}
