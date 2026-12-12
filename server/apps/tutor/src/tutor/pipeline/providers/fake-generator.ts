/**
 * 受控生成替身（缺省）：按意图与证据状态给出确定文案，让 B 步的链路与话术分支可测。
 * 它不装成真实讲解水平——真实生成由 llm-generator 承担，两者走同一端口。
 *
 * 三条纪律在这个替身里也照做：先引导后解法、检索三种结果分开说、学情不足如实讲。
 */
import { SEVERE_EMOTION_RESPONSE } from '../severe-template'
import type { GeneratorPort, TutorGeneratorInput, TutorGeneratorOutput } from '../generator.port'
import { resolveAnimationProblem } from '../../../animation/animation-request'
import { dictationKindUnit } from './dictation-kind'

/**
 * 拍图题的替身转写（S35）：门禁栈读不了图，用固定题目演「转写落库 → 下一轮看得见」。
 * 选梯形这道是为了让自由页替身能真的出卡（它只认这道形状固定的题），从而验到「拍图 → 还是不会 → 出卡」整条链。
 */
export const FAKE_IMAGE_TRANSCRIPT = '一个梯形，上底 4 厘米，下底 10 厘米，高 12 厘米，2 个这样的梯形可拼成平行四边形。它的面积是多少平方厘米？'
/** 题面编造记号（S35）：题面里带它，替身就交一份会话里根本没有的题面，用来验校验会丢弃。 */
export const FAKE_FABRICATED_PROBLEM_MARK = '替身记号编题面'
export const FAKE_MISSING_PROBLEM_MARK = '替身记号追问漏题面'
const FAKE_FABRICATED_PROBLEM = '1+1 等于几？'

const MODEL_VERSION = 'fake-generator-v1'
/** 轻度情绪的「先接住」开场：不展开说教，也不跳过。 */
const MILD_PREFIX = '听起来你现在挺不好受的，先把这口气缓一缓。'

export function createFakeGenerator(): GeneratorPort {
  return {
    async generate(input: TutorGeneratorInput): Promise<TutorGeneratorOutput> {
      // 题面只在提示词要求时给（S35），与真实适配器同一形状：没要求就不带这一项。
      const problemText = input.problemTextWanted ? { problemText: fakeProblemTextOf(input) } : {}
      // SEVERE 不该走到这里（上游短路）；真走到了也回固定模板，绝不自由发挥。
      if ((input.emotionLevel as string) === 'SEVERE') {
        return { text: SEVERE_EMOTION_RESPONSE, speakable: true, modelVersion: 'severe-fixed-template-fallback' }
      }
      if (input.emotionLevel === 'INAPPROPRIATE') {
        return { text: withPrefix(input, '这个我不会跟你聊，也不展开。我们回到作业上。'), speakable: true, modelVersion: MODEL_VERSION }
      }
      switch (input.intent) {
        case 'INSIGHT_ANALYSIS':
          return { text: withPrefix(input, insightText(input)), ...problemText, speakable: true, modelVersion: MODEL_VERSION }
        case 'DICTATION':
          return { text: withPrefix(input, dictationText(input)), speakable: true, modelVersion: MODEL_VERSION }
        case 'MISTAKE_REVIEW':
          return { text: withPrefix(input, reviewText(input)), speakable: true, modelVersion: MODEL_VERSION }
        case 'SMALL_TALK':
          return {
            text: withPrefix(input, '这个话题挺有意思～不过我是陪你学习的，先说回今天的作业：哪一科最想先动？'),
            speakable: true,
            modelVersion: MODEL_VERSION,
          }
        case 'SAFETY_REFUSAL':
          return { text: withPrefix(input, '这个我不能跟你聊，我们回到学习上。'), speakable: true, modelVersion: MODEL_VERSION }
        case 'WEB_LOOKUP':
          return {
            text: withPrefix(input, webLookupText(input)),
            ...(fakeWebSearchOf(input) ? { webSearch: fakeWebSearchOf(input)! } : {}),
            speakable: true,
            modelVersion: MODEL_VERSION,
          }
        case 'TASK_HELP':
        case 'QUESTION':
        default:
          // 已经是「还是不会」的轮次就不要再追问一遍：孩子刚说了跟不上，重复引导等于没听见
          return input.message.stillStuck
            ? {
                text: withPrefix(input, '好，我一次讲完，跟着每一步往下看，哪一步没跟上就告诉我。'),
                ...fullSolutionOf(input),
                ...problemText,
                speakable: true,
                modelVersion: MODEL_VERSION,
              }
            : {
                text: withPrefix(input, `${questionText(input)}${materialText(input)}`),
                ...problemText,
                speakable: true,
                modelVersion: MODEL_VERSION,
              }
      }
    },
  }
}

function withPrefix(input: TutorGeneratorInput, text: string): string {
  return input.emotionLevel === 'MILD' ? `${MILD_PREFIX}\n\n${text}` : text
}

/** 先引导后解法：正常轮次只给引导，完整解法只由 stillStuck 触发（拍板 #2）。 */
function questionText(input: TutorGeneratorInput): string {
  const context = input.session.taskTitle
    ? `你现在在做「${input.session.taskTitle}」，卡住很正常。`
    : ''
  const topic = input.message.text ? `「${clip(input.message.text, 24)}」` : '这道题'
  return `${context}先别急着算，${topic}里已知的条件是什么？你第一步会想做什么？说说你的想法，我陪着你往下走。`
}

/** 听写话术（S13 D 步）：卡片给词数与来源，候选列出让点选，其余状态如实说。量词按口径（S14）。 */
function dictationText(input: TutorGeneratorInput): string {
  const dictation = input.dictation
  if (!dictation) return '好的，不过我没反应过来你要听写什么，再说一遍？'
  switch (dictation.status) {
    case 'CARD': {
      const card = dictation.card!
      return `找到《${card.materialTitle}》的「${card.sectionLabel}」，一共 ${card.words.length} ${dictationKindUnit(card.kind)}。点下面的卡片确认后就开始，第一个词我会念给你听。`
    }
    case 'CANDIDATES': {
      const lines = dictation.candidates!
        .map((candidate) => `· 《${candidate.materialTitle}》${candidate.sectionLabel}：${candidate.entryCount} ${dictationKindUnit(candidate.kind)}`)
      return `找到好几份对应的板块，你想听写哪一份？\n${lines.join('\n')}`
    }
    case 'WORDS': {
      const card = dictation.wordCard!
      return `我整理出了 ${card.words.length} ${dictationKindUnit(card.kind)}（${card.sourceLabel}）。先看看词表对不对，取消不想听的那几个，再点「开始听写」。`
    }
    case 'NO_SECTION':
      return '好，要听写哪个单元？告诉我名字（比如 unit4），我去资料库里找。'
    case 'NONE':
      if (dictation.noneReason === 'NOT_WORDLIST') {
        return '这张照片里没找到要听写的词。如果是一页单词表，拍清楚一点再发我；也可以直接告诉我听写哪个单元。'
      }
      if (dictation.noneReason === 'NO_WORDS') {
        return '资料库里没找到这几个词。告诉我单元名，或者把单词页拍下来发我，我先整理成词表。'
      }
      return '资料库里没找到对应的词表。先把相关的单词表拍下来放进资料库，确认后就能听写了。'
    case 'UNAVAILABLE':
      if (dictation.unavailableReason === 'PHOTO_EXTRACT_UNAVAILABLE') {
        return '这张照片我暂时读不出来，没取出要听写的词，也不想瞎编。稍后再发一次，或者直接告诉我听写哪个单元。'
      }
      return '资料库现在打不开，我没法取出词表，也不想少给你几个词。稍后再试一次？'
  }
}

/**
 * 教辅证据话术（S13 C 步）：四态四种说法，与错题话术同一纪律——
 * 0 命中/降级/不可用分开说，不把「打不开」说成「没资料」，也不拿印象冒充资料。
 */
function materialText(input: TutorGeneratorInput): string {
  const materials = input.materials
  if (!materials) return ''
  switch (materials.status) {
    case 'HIT': {
      const hit = materials.hits[0]!
      const caveat = materials.mayBeIncomplete ? '（这次检索没跑全，可能还有别的内容没找到）' : ''
      return `我在你的《${hit.sectionLabel}》资料里找到了相关内容：${clip(hit.excerpt, 60)}${caveat}`
    }
    case 'NONE':
      return '资料库里没找到相关的内容。你可以把相关的书页拍下来放进资料库，我再帮你查。'
    case 'DEGRADED':
      return '资料库这次没查全（有些内容还没建好索引），我不确定是不是漏了。你先说说题目，我们照样能想。'
    case 'UNAVAILABLE':
      return '资料库现在打不开，我没法确认书上的说法，也不想凭印象糊弄你。你先说说题目内容？'
  }
}

function fullSolutionOf(input: TutorGeneratorInput): Pick<TutorGeneratorOutput, 'fullSolution'> {
  if (!input.message.stillStuck) return {}
  return {
    fullSolution: [
      '### 完整解法',
      '',
      '1. 先把题目里的已知条件抄下来，标出要求的量。',
      '2. 找出这些条件之间的关系，写成式子。',
      '3. 按顺序算完，最后回代检查一遍。',
      '',
      '（当前是流水线替身的示例解法，接入真实生成后会换成这道题的分步讲解。）',
    ].join('\n'),
  }
}

function reviewText(input: TutorGeneratorInput): string {
  const retrieval = input.retrieval
  if (!retrieval) return '我不确定你指的是哪道题，能再说说题目里给了什么吗？'
  switch (retrieval.status) {
    case 'HIT': {
      const hit = retrieval.hits[0]!
      const caveat = retrieval.mayBeIncomplete ? '（这次检索没跑全，可能还有别的题没找到）' : ''
      return `我找到你上次那道「${clip(hit.question, 30)}」了（${hit.knowledgePointLabel}）${caveat}。那次错在思路的第一步，我们先一起看当时是怎么想的？`
    }
    case 'MULTI': {
      const caveat = retrieval.mayBeIncomplete ? '（这次检索没跑全，可能还有别的题没找到）' : ''
      return `我找到几道有点像的题，你点一下是哪一道？我不猜。${caveat}`
    }
    case 'NONE':
      return '我把你的错题本翻了一遍，没找到那道题。你记得它是哪个知识点、或者大概长什么样吗？'
    case 'DEGRADED':
      return '这次检索没跑全（有些题的索引没建好），我不确定是不是漏了你的题。你先说说题里给了什么，我们照样能想。'
    case 'UNAVAILABLE':
    default:
      return '错题本现在打不开，我没法确认是哪道题，也不想凭印象糊弄你。你先说说题目内容？'
  }
}

function insightText(input: TutorGeneratorInput): string {
  const projection = input.projection
  if (!projection) return '学情分析现在打不开，我们先看眼前的题吧。'
  if (projection.status === 'UNAVAILABLE') {
    return '学情分析现在打不开，我不想凭印象猜你哪里不会。我们先从今天作业里的题开始。'
  }
  if (projection.status === 'INSUFFICIENT' || projection.weakPoints.length === 0) {
    const need = projection.insufficientDataCount
    return need > 0
      ? `现在样本还太少，${need} 个知识点还需要更多作答，我还不能下结论。先做几道复习题，我再看。`
      : '现在还没有足够的数据说你在哪里薄弱。先做几道复习题，我再看。'
  }
  const points = projection.weakPoints
    .slice(0, 3)
    .map((point) => `${point.label}（近 ${point.sampleCount} 次里对 ${Math.round(point.recentAccuracy * 100)}%）`)
    .join('、')
  return `最近有证据的薄弱点是：${points}。我们挑第一个开始，先说你会怎么下手？`
}

/**
 * 题面的替身（S35）：照真实模型的规矩给——本轮原话里有题就摘题，没有就往前找最近一条真正带题面的孩子消息，
 * 拍图轮给固定转写；两种情况都没有时给 null。题面里带记号时交一份会话里没有的题面，用来验校验会丢弃。
 */
function fakeProblemTextOf(input: TutorGeneratorInput): string | null {
  if (input.message.text.includes(FAKE_FABRICATED_PROBLEM_MARK)) {
    return FAKE_FABRICATED_PROBLEM
  }
  if (input.message.hasImage) {
    return FAKE_IMAGE_TRANSCRIPT
  }
  // 只在后续追问模拟漏填，让上一轮拍图仍可正常转写。
  if (input.message.stillStuck && input.history.some(turn => turn.text.includes(FAKE_MISSING_PROBLEM_MARK))) {
    return null
  }
  return resolveAnimationProblem(input.history)
}

function clip(text: string, maxLength: number): string {
  const singleLine = text.replace(/\s+/g, ' ').trim()
  return singleLine.length > maxLength ? `${singleLine.slice(0, maxLength)}...` : singleLine
}

/**
 * 联网查资料的替身（2026-12-07）：不联网，按约定标记决定「搜到」还是「没搜到」，
 * 让门禁栈能回归「带来源 / 0 结果」两条话术；真实搜索由 DeepSeek 联网工具负责。
 */
export const FAKE_WEB_SOURCE_MARKER = '良渚古城遗址'

const FAKE_WEB_SOURCES = [
  { title: '良渚古城遗址（测试替身来源）', url: 'https://example.com/liangzhu', siteName: '示例站点' },
]

function fakeWebSearchOf(input: TutorGeneratorInput): TutorGeneratorOutput['webSearch'] {
  if (!input.webLookup) {
    return undefined
  }
  // 用孩子原话判断：替身分档会给 WEB_LOOKUP 的查询词，这里按题干关键词决定结果
  if (input.message.text.includes(FAKE_WEB_SOURCE_MARKER)) {
    return { status: 'HIT', queries: [FAKE_WEB_SOURCE_MARKER], sources: FAKE_WEB_SOURCES }
  }
  return { status: 'NONE', queries: [input.message.text], sources: [] }
}

/** 联网查资料的替身话术：搜到就点名来源，没搜到就如实说。 */
function webLookupText(input: TutorGeneratorInput): string {
  const search = fakeWebSearchOf(input)
  if (!search || search.status === 'UNAVAILABLE') {
    return '这次没搜成，稍后再试一次。'
  }
  if (search.status === 'NOT_CONFIGURED') {
    return '我现在还不能帮你上网查，可以问问家长或老师，或者去博物馆官网找找资料。'
  }
  if (search.status === 'NONE') {
    return '我按你说的查了，没找到。换个说法再试试？'
  }
  const names = search.sources.map((source) => source.siteName || source.title).join('、')
  return `我查到这些：${names}。来源在下面，可以点开看。`
}
