/**
 * 「要动画」的识别分两层（S18 拍板 #3、#15）：
 * - 独立动画句 isAnimationOnlyRequest：整句除了「要动画」没有别的题面。入口把它转成「还是不会」固定载荷，题面取上一轮。
 * - 关键词口径 detectAnimationRequest：判断孩子是否在向小书童要动画讲解，是分档替身与模型漏答时的兜底。
 * 带了题面的句子入口不改写，原话保留，是否算明确要求由分档判断。
 * 否定句（「不要动画」）和把动画本身当话题的话（「动画片是什么」「动画是怎么做的」）两层都不算。
 */

/** 去掉空白与标点只留字词：识别不受空格、全半角标点影响。 */
export function compactWords(text: string): string {
  return text.replace(/[\s，。！？,.!?；;：:、""''“”‘’()（）]/g, '')
}

/** 「动画」作为讲解媒介出现；「动画片」是节目，不算。 */
const ANIMATION_MEDIUM = /动画(?!片)/

/** 紧挨着动画的否定词。 */
const NEGATED = /(?:不要|不想|不用|不需要|不必|别)(?:用|来|看|播放|放|给我|帮)?(?:个|一个)?动画/

/**
 * 独立动画句里除了「动画」之外可能出现的全部字词：连接词、客气话、人称、想要与动作、量词、语气词、
 * 指回上一轮题目的说法、指讲解本身的名词。把它们都去掉还剩东西，说明句子里带了题面。
 * 长词在前，短词在后，逐轮减到不再变化。
 */
const REQUEST_WORDS = /再一次|又一遍|再次|重新|一遍|一次|再来|再讲|那么|好吧|好的|这样|于是|然后|还有|另外|能否|可不可以|可否|请问|麻烦|能不能|我们|你们|想要|想看|希望|播放|演示|讲讲|讲解|解释|教教|一个|一下|这道题|这个题|那道题|那个题|以上问题|以下问题|以上|以下|问题|这道|那道|这个|那个|上面|刚才|刚刚|之前|前面|解法|过程|步骤|教程|方式|方法|帮我|那|这|嗯|呃|好|行|就|也|还|再|又|才|请|能|可以|是否|愿意|我|你|您|想|要|给|用|来|看|放|讲|教|做|个|段|些|点|下|吗|么|呢|吧|啊|呀|哦|哈|啦|呗|了|的|地|得|着|过|嘛|它|题|版|帮/g

/** 分档用的关键词口径：动画前面有向小书童索要的说法。 */
const REQUEST_MARKER = /(?:请|麻烦|能不能|可以|能|给我|帮我|我要|我想|想要|想看|用|来|看|播放|演示|讲|来个|看个|放).{0,8}动画(?!片)/

/** 在说别人用过动画、或以前看过动画：不是在向小书童要。 */
const REPORTING_OTHERS = /(?:老师|课上|上课|昨天|以前|上周|看过|用了|是用|做了|做过).{0,12}动画/

/** 把动画本身当话题在问。 */
const ABOUT_ANIMATION = /动画(?:是|怎么|如何|用什么|哪里|谁|制作|有哪)/

/** 这句话是不是独立动画句：除了要动画没有别的题面。 */
export function isAnimationOnlyRequest(text: string): boolean {
  const words = compactWords(text)
  if (!ANIMATION_MEDIUM.test(words) || NEGATED.test(words)) return false
  let remainder = words
  for (let round = 0; round < 6; round += 1) {
    const next = remainder.replace(REQUEST_WORDS, '').replace(/动画/g, '')
    if (next === remainder) break
    remainder = next
  }
  return remainder.length === 0
}

/**
 * 关键词口径：孩子是否在向小书童要动画讲解。分档替身直接用它，真实分档漏答这一项时也用它补。
 * 带题面的句子（「那用动画给我讲解下将军饮马？」）靠它识别；独立动画句在入口已经转成固定载荷。
 */
export function detectAnimationRequest(text: string): boolean {
  const words = compactWords(text)
  if (!ANIMATION_MEDIUM.test(words) || NEGATED.test(words)) return false
  if (REPORTING_OTHERS.test(words) || ABOUT_ANIMATION.test(words)) return false
  return REQUEST_MARKER.test(words)
}

/** 独立动画句里出现过的老写法，门禁沿用。 */
const STANDALONE = /^(?:请|能不能|可以|能)?(?:用|给我|来|做|播放|看)(?:个|一个|一下|给我)?动画(?:给我|来|来给我)?(?:讲讲|讲解|解释|演示|说说|看看|看)?(?:一下|吧|吗|么|嘛)?$/

/** 只留字词：独立动画句的识别不受空格和句末标点影响。 */
function compact(text: string): string {
  return text.replace(/[\s，。！？,.!?]/g, '')
}

function isStandalone(text: string): boolean {
  return STANDALONE.test(compact(text))
}

/**
 * 句首动画请求词，后面直接跟题面（连写或只隔一个逗号都算）。
 * 「动画」后面必须紧跟讲/演示这类动词：否则「给我讲讲动画是怎么做的」也会被当成请求。
 */
const LEAD_IN = /^(?:你好|您好|请问)?[\s，,]*(?:再次|重新|再|又)?[\s，,]*(?:请|能不能|可以|能|麻烦)?\s*(?:给我|帮我)?[\s，,]*(?:用|来|做|播放|看)?\s*(?:个|一个)?动画(?!片)[\s，,]*(?:给我|帮我|来)?[\s，,]*(?:讲解|讲讲|讲|解释|演示|说说|教教|教|看看)(?:一下|下)?/

/** 分句标点：动画请求句也可能隔一个标点收在句尾（「给我讲讲将军饮马，用动画」）。 */
const CLAUSE = /[，。！？,.!?；;\n]/

/**
 * 题面在前、动画请求词连写在句尾（「将军饮马能用动画讲吗」「分数裂项来个动画」）。
 * 动画前必须有「用/来」、后面必须有「讲/演示」这类请求词，陈述句（「老师是用动画演示的」）不会命中。
 */
const TAIL = /(?:能不能|可以|能|请|麻烦)?[\s，。！？,.!?]*(?:给我|帮我)?[\s，。！？,.!?]*(?:(?:用|来|做|播放|看)[\s，。！？,.!?]*(?:个|一个)?动画(?!片)[\s，。！？,.!?]*(?:给我|来)?[\s，。！？,.!?]*(?:讲解|讲讲|讲|解释|演示|说说|教教|教|看看)(?:一下|下)?|[\s，。！？,.!?]*(?:来|做|播放)(?:个|一个)动画(?!片))(?:[\s，。！？,.!?]*(?:吗|吧|呢|么|嘛))?[\s，。！？,.!?]*$/

/** 「这道题」「它」只是指回上一轮的题，本身没有新题面：按独立动画句处理，题面取上一轮。 */
const BARE_REFERENCE = /^(?:它|这|那|上面|以上|下面|以下|刚才|刚刚|前面|前边|之前)*(?:一)?(?:道|个|条)?(?:题|题目|题意|式子|算式|问题)?(?:儿)?$/

/** 只由请求词、语气词与指代组成的「题面」其实是句首的口头填充（「再次」「重新」）：不算题面。 */
function isFillerOnly(text: string): boolean {
  let remainder = compactWords(text)
  for (let round = 0; round < 6; round += 1) {
    const next = remainder.replace(REQUEST_WORDS, '').replace(/动画/g, '')
    if (next === remainder) break
    remainder = next
  }
  return remainder.length === 0 || BARE_REFERENCE.test(remainder)
}

/** 句首请求词之后的原话。 */
function leadInTopic(text: string): string | null {
  const leadIn = LEAD_IN.exec(text)
  return leadIn ? text.slice(leadIn[0].length) : null
}

/** 请求句隔着标点收尾：最后一个「其后是独立动画句」的分句标点之前是题面。 */
function trailingClauseTopic(text: string): string | null {
  let requestStart = -1
  for (const match of text.matchAll(new RegExp(`${CLAUSE.source}+`, 'g'))) {
    const candidate = text.slice(match.index! + match[0].length)
    if (candidate.trim() && isStandalone(candidate)) requestStart = match.index!
  }
  return requestStart === -1 ? null : text.slice(0, requestStart)
}

/** 请求词连写在句尾：匹配起点就是题面的结束位置。 */
function tailTopic(text: string): string | null {
  const tail = TAIL.exec(text)
  return tail ? text.slice(0, tail.index) : null
}

/**
 * 动画请求之外的原话（题面）；独立动画句与只指回上一轮题目的说法返回空串，不是动画请求返回 null。
 * 只用于给动画与示例「取题面」：返回的是原文切片而不是去掉标点的版本，小数点等标点属于题面，不能丢。
 * 这句话算不算明确要求动画不在这里判断（见文件头的两层识别）。
 */
export function extractAnimationTopic(text: string): string | null {
  const trimmed = text.trim()
  if (!trimmed) return null
  if (isStandalone(trimmed)) return ''

  const rawTopic = leadInTopic(trimmed) ?? trailingClauseTopic(trimmed) ?? tailTopic(trimmed)
  if (rawTopic === null) return null
  const topic = rawTopic.replace(/^[\s，,。.：:、]+/, '').replace(/[\s，,。.：:、！!？?]+$/, '').trim()
  // 题面只剩「再次」「重新」这类口头填充时，和只指回上一题同语义：题面取上一轮。
  return isFillerOnly(topic) ? '' : topic
}

/** 会话里的一行，拍图轮可只带转写（制作动画取题面用）。 */
export interface ConversationLine {
  role: 'CHILD' | 'ASSISTANT'
  text: string
  problemText?: string | null
}

/** 同一轮可能问多道题，已有摘录和原文都可以作为后续逐字引用的依据。 */
export function animationProblemCandidates(line: ConversationLine): string[] {
  if (line.role !== 'CHILD') {
    return []
  }
  const candidates: string[] = []
  const stored = line.problemText?.trim()
  if (stored) {
    candidates.push(stored)
  }
  const text = line.text.trim()
  if (text && !isAnimationOnlyRequest(text)) {
    const topic = extractAnimationTopic(text) ?? text
    if (topic && topic !== stored) {
      candidates.push(topic)
    }
  }
  return candidates
}

/** 从最近的孩子消息往前找，同一轮优先沿用已校验的题面，尤其是没有正文的拍图轮。 */
export function resolveAnimationProblem(history: readonly ConversationLine[]): string | null {
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const [problem] = animationProblemCandidates(history[index]!)
    if (problem) {
      return problem
    }
  }
  return null
}
