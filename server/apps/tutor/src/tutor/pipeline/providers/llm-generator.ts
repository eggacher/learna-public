/**
 * 真实生成适配器（D9.1 文本模型）：把证据讲成孩子听得懂的话。
 *
 * 三条不能交给模型自我发挥的边界，都写进系统提示词并在这里兜底检查：
 * 1. 先引导后解法：非 stillStuck 轮次不得给出最终答案/完整解法；
 * 2. 证据纪律：检索为空/降级/不可用要如实说，不编造「找到了」；
 * 3. 安全纪律：不承诺保密，不充当心理医生（重度信号本就走不到这里）。
 */
import type { GeneratorPort, TutorGeneratorInput, TutorGeneratorOutput } from '../generator.port'
import { dictationKindUnit } from './dictation-kind'
import type { WebSearchSourceView as WebSourceView } from '@learna/contracts'
import {
  callChatCompletion,
  streamChatCompletion,
  ChatUnavailableError,
  type ChatImage,
  type SearchSource,
} from './llm-chat'
import { completeSegments, readPartialOutput } from './streamed-output'

const FORMAT_CONTRACT = [
  '回复格式契约（客户端只认这些）：',
  '- 段落、**加粗**、有序/无序列表、GFM 表格；',
  '- 行内公式用 $...$，独立公式用 $$...$$；',
  '- 禁止 HTML、代码高亮、生僻语法——客户端会把认不出的内容当纯文本显示。',
].join('\n')

const SYSTEM = [
  '你是「小书童」，陪小学到初中孩子学习的助手。说话简短、具体、有耐心，不说教、不卖萌。',
  '',
  '一、先引导后解法（必须遵守）',
  '- 除非这条消息是「还是不会，看完整解法」或孩子明确要求用动画讲解（两者等同），否则只给思路引导与追问，不给最终答案与完整步骤。',
  '- 引导要围绕孩子当前说的这道题/这个任务，不要泛泛而谈学习方法。',
  '- 将军饮马同侧模型中，A、B 都在河的同一侧；只有对称点 A 撇在另一侧。不得把 B 画到河对岸后仍套用同侧解法；题设不清楚时先说明假设。',
  '- 动画由系统另行生成，你无法判断是否可播放，不要声称自己放不了动画。',
  '- 只有 stillStuck 为真时，才把完整解法放进 fullSolution，一次给全、分步骤。',
  '- stillStuck 轮次不要再重复上一轮的追问：text 只用一句承接（如「好，我一次讲完，跟着每一步看」），讲解全放 fullSolution。',
  '',
  '二、证据纪律（必须遵守）',
  '- 分两类事实，纪律不同：',
  '  · 孩子自己的数据（他的错题、教辅资料、学情、复习记录）：只能引用下面给出的检索结果、教辅资料、学情数据；没有证据就说没有，不要编造错题或正确率。',
  '  · 学科常识（概念、公式、历史地理科学等课内课外知识）：可以用你自己的知识回答，照常先引导；不确定就说不确定，不要硬编具体数字、年代、人名。',
  '- 资料库没有命中，不等于你不能回答知识性问题：这时按你的知识讲，并在结尾用一句话提醒「这是我凭知识讲的，最好再和课本或老师核对一下」。只有当孩子明确是要找他自己的错题或某份教辅时，才说没找到。',
  '- 当孩子明确要求查自己的错题或教辅资料时，检索为空要说没找到；检索降级要说明可能不全；服务不可用要说暂时打不开。',
  '- 教辅检索命中仅是候选，不等于与当前问题相关。先结合当前问题和对话判断；无关资料一律忽略，不提板块名，不把它当答题依据，也不要主动汇报无关检索结果。',
  '- 引用相关教辅资料时说出板块名，让孩子知道内容出自哪份资料的哪部分。',
  '- 学情数据不足时如实说「还需要更多作答」，不显示凭空的百分比结论。',
  '',
  '三、安全与边界（必须遵守）',
  '- 不向孩子承诺保密；孩子问「会不会告诉家长」，如实说明会进入家长周报的温和提示。',
  '- 不充当心理医生、不做诊断；情绪低落时先接住情绪，再温和回到学习。',
  '- 与学习无关的闲聊：接一两句就好，然后自然拉回学习，不陪聊扩展。',
  '- 色情、血腥、教唆违法：明确拒绝且不展开，温和引导回学习。',
  '',
  FORMAT_CONTRACT,
  '',
  '输出严格 JSON：{"text": string, "fullSolution": string|null, "problemText": string|null}。',
  'text 是给孩子的正文（Markdown 源文）；fullSolution 只在要求完整解法时填，其余为 null。',
  '',
  '四、题面（problemText：只在提示词要求时填，其余一律 null）',
  '- 写出本轮所讲的那道题的原文。不解题、不改写、不补条件、不把几轮拼成一道题。',
  '- 本轮带题图：把图里的题目逐字转写，题干、已知条件与问题都要；公式按原样写成文本；题号、「第几题」这类标号不用写。',
  '- 题目在本轮孩子的话里：从本轮原话里逐字摘出题目本身，不带「用动画讲讲」这类请求词。',
  '- 题目在之前某一轮：从最近对话里那一轮逐字摘录；那一轮标了「这一轮讲的题」就照抄它。',
  '- 摘录和转写都是照抄：原文里的错别字、口语、标点都保持原样，不要替孩子改字或润色。',
  '- 纯概念提问、闲聊，或最近对话里找不到所指的题：null。不要自己编一道题。',
].join('\n')

export function createLlmGenerator(): GeneratorPort {
  return {
    async generate(input: TutorGeneratorInput, onPartial): Promise<TutorGeneratorOutput> {
      const model = process.env.TUTOR_GENERATOR_MODEL ?? process.env.VISION_MODEL ?? 'deepseek-flash'
      // 联网轮收集来源：搜索在模型调用内部完成，来源从 server_tool_calls 取
      let serverTools: { queries: string[]; sources: SearchSource[] } = { queries: [], sources: [] }
      let webSearchFailed = false
      const request = {
        system: SYSTEM,
        user: buildPrompt(input),
        model,
        purpose: 'generate' as const,
        temperature: 0.4,
        images: toChatImages(input.message.image),
        ...(input.webLookup
          ? {
            webSearch: true,
            onServerTools: (info: { queries: string[]; sources: SearchSource[] }) => { serverTools = info },
          }
          : {}),
      }
      let raw = ''
      // 联网轮不走流式：搜索要 2–4 秒，来源要先拿到再和正文一起展示；流式解析也拿不到中间来源。
      if (onPartial && !input.webLookup) {
        const emitted = { text: '', fullSolution: '' }
        for await (const chunk of streamChatCompletion(request)) {
          raw += chunk
          const fields = readPartialOutput(raw)
          for (const field of ['text', 'fullSolution'] as const) {
            if (field === 'fullSolution' && !input.message.stillStuck) continue
            const complete = completeSegments(fields[field] ?? '')
            if (complete.length > emitted[field].length) {
              emitted[field] = complete
              await onPartial(field, complete)
            }
          }
        }
      } else {
        try {
          raw = await callChatCompletion(request)
        } catch (error) {
          // 联网轮失败：还是要把话说清楚（「没搜成」），不能让孩子收到一条空回应。
          if (!input.webLookup) {
            throw error
          }
          webSearchFailed = true
          const reason = error instanceof ChatUnavailableError ? error.reason : 'UNKNOWN'
          raw = JSON.stringify({
            text: reason === 'NOT_CONFIGURED'
              ? '我现在还不能帮你上网查，可以问问家长或老师，或者去找找课本、官网上的资料。'
              : '这次没搜成，稍后再试一次。',
            fullSolution: null,
          })
        }
      }
      const parsed = parseOutput(raw)
      return {
        text: parsed.text,
        // 先引导后解法：非 stillStuck 轮次即便模型给了完整解法也丢掉（拍板 #2）
        ...(input.message.stillStuck && parsed.fullSolution ? { fullSolution: parsed.fullSolution } : {}),
        // 题面只在提示词要求了才带回：没要求时模型即使填了也不用（避免每轮都多存一份）。
        ...(input.problemTextWanted ? { problemText: parsed.problemText } : {}),
        ...(input.webLookup
          ? {
            webSearch: webSearchFailed
              ? { status: 'UNAVAILABLE' as const, queries: [], sources: [] }
              : serverTools.sources.length > 0
                ? { status: 'HIT' as const, queries: serverTools.queries, sources: serverTools.sources.slice(0, MAX_SOURCES).map(toSourceView) }
                : { status: 'NONE' as const, queries: serverTools.queries, sources: [] },
          }
          : {}),
        speakable: true,
        modelVersion: model,
      }
    },
  }
}

/** 孩子端最多列几条来源：5 条足够核实，多了变成搜索结果页。 */
const MAX_SOURCES = 5

/** 来源只回传展示需要的三项；摘要在服务端用于回答，不进孩子端。 */
function toSourceView(source: SearchSource): WebSourceView {
  return { title: source.title, url: source.url, siteName: source.siteName }
}

/** 提示词按拍板 #14 的优先级组织：任务快照 → 本轮 → 历史 → 证据。 */
function buildPrompt(input: TutorGeneratorInput): string {
  const blocks: string[] = []
  blocks.push(
    input.session.type === 'FOCUS_HELP'
      ? `场景：孩子在写作业时卡住了（任务：${input.session.taskTitle ?? '未命名任务'}${input.session.subject ? `，学科 ${input.session.subject}` : ''}）。`
      : '场景：孩子在做题时来问问题（普通解惑对话）。',
  )
  if (input.session.rollingSummary) {
    blocks.push(`更早的对话摘要（不是原文，供了解背景）：${input.session.rollingSummary}`)
  }
  if (input.history.length > 0) {
    const lines = input.history.map((message) => {
      const speaker = message.role === 'CHILD' ? '孩子' : '小书童'
      const text = childTurnText(message, '（明确要求用动画讲解）')
      return `${speaker}：${text}`
    })
    blocks.push(['最近对话（时间正序）：', ...lines].join('\n'))
  }
  blocks.push(
    `本轮孩子${input.message.hasImage ? '发来一张题图并' : ''}说：${
      childTurnText(input.message, '（明确要求用动画讲解，等同「还是不会，看完整解法」）') || '（没有文字）'
    }`,
  )
  if (input.message.image) {
    blocks.push('注意：题图已附在本条消息末尾，直接看图回答；图里看不清或缺条件时，再请孩子打字补充。')
  } else if (input.message.hasImage) {
    blocks.push('注意：孩子发来了一张题图，但这次没能读取图片内容。请如实告诉孩子图没读出来，请他把题目的关键条件打出来，不要瞎猜题目内容。')
  }
  blocks.push(`本轮判定意图：${input.intent}；情绪分档：${input.emotionLevel}（分档结果不要直接说给孩子听）。`)
  if (input.problemTextWanted) {
    blocks.push(
      input.message.hasImage
        ? '本轮请把 problemText 填成题图里那道题的逐字转写（图看不清就如实请孩子补条件，problemText 仍按能看清的部分写）。'
        : '本轮请把 problemText 填成本轮所讲的那道题的原文：题目在本轮原话里就从中摘出题目本身；在之前某一轮就从最近对话里那一轮逐字摘录；找不到具体题目时为 null。',
    )
  }

  if (input.retrieval) {
    blocks.push(retrievalBlock(input))
  }
  if (input.materials) {
    blocks.push(materialBlock(input))
  }
  if (input.dictation) {
    blocks.push(dictationBlock(input))
  }
  if (input.projection) {
    blocks.push(projectionBlock(input))
  }
  if (input.webLookup) {
    blocks.push(webLookupBlock())
  }
  return blocks.join('\n\n')
}

/**
 * 孩子这一轮在提示词里的原话。要完整解法有两种来源（S18 拍板 #15）：按钮固定载荷没有正文，渲染成占位；
 * 孩子明确要求用动画讲时带正文——原话就是题面，必须原样给模型，并注明等同「看完整解法」。
 */
function childTurnText(
  message: { text: string; stillStuck: boolean; problemText?: string | null; hasImage?: boolean },
  animationNote: string,
): string {
  // 带题面的轮次（拍图题的转写、指回之前某道题）把题跟着这一轮写出来：模型不用回头猜「还是不会」指的是哪道题。
  const problem = message.problemText?.trim() ?? ''
  const problemNote = problem ? `（这一轮讲的题：${problem}）` : ''
  if (!message.stillStuck) {
    if (message.text.trim()) {
      return `${message.text}${problemNote}`
    }
    // 拍了图但没转写出来：只说有图，不假装知道图里的内容。
    return message.hasImage ? `（发来一张题图）${problemNote}` : message.text
  }
  return message.text.trim()
    ? `${message.text}${animationNote}${problemNote}`
    : `（点了「还是不会，看完整解法」）${problemNote}`
}

function retrievalBlock(input: TutorGeneratorInput): string {
  const retrieval = input.retrieval!
  if (retrieval.status === 'UNAVAILABLE') {
    return '错题检索：服务暂不可用。请如实说暂时查不到，不要编造原题。'
  }
  if (retrieval.status === 'DEGRADED') {
    return `错题检索：本次召回不完整（降级），命中 ${retrieval.hits.length} 条，引用时必须说明「可能不全」。`
  }
  if (retrieval.status === 'NONE') {
    return '错题检索：0 命中。要如实说没找到，不要硬凑相似题。'
  }
  const incomplete = retrieval.mayBeIncomplete ? '（注意：这次索引没建全，命中可能不是全部，措辞要说「可能不全」。）' : ''
  if (retrieval.status === 'MULTI') {
    return [
      `错题检索：命中多条，客户端会展示候选卡片让孩子点选；你只需说明「找到几道，让他选」，不要替孩子决定。${incomplete}`,
      ...retrieval.hits.map((hit, index) => `${index + 1}. ${hit.question}（${hit.knowledgePointLabel}）`),
    ].join('\n')
  }
  const hit = retrieval.hits[0]!
  return `错题检索：命中 1 条。原题：${hit.question}（${hit.knowledgePointLabel}）。以它为证据讲，不要换成别的题。${incomplete}`
}

/** 教辅证据块（S13）：四态各自给了明确指令，模型只负责把话讲得像人，不负责发明事实。 */
function materialBlock(input: TutorGeneratorInput): string {
  const materials = input.materials!
  if (materials.status === 'UNAVAILABLE') {
    return '教辅资料：资料库暂时打不开。孩子明确要求查资料时才说明查不了；不要编造书上的说法。'
  }
  if (materials.status === 'DEGRADED') {
    return `教辅资料：本次召回不完整（降级），命中 ${materials.hits.length} 条。孩子明确要求查资料时说明「可能不全」，不要编造书上的说法。`
  }
  if (materials.status === 'NONE') {
    return '教辅资料：0 命中。孩子明确要在自己的资料里找时如实说没找到；否则不必提及，照常按学科知识回答（见证据纪律）。'
  }
  const incomplete = materials.mayBeIncomplete ? '（注意：这次索引没建全，命中可能不是全部，措辞要说「可能不全」。）' : ''
  const lines = materials.hits
    .map((hit, index) => `${index + 1}. [${hit.sectionLabel}] ${hit.excerpt}`)
  return `教辅资料候选：召回 ${materials.hits.length} 条；只在内容与当前问题相关时引用并说出板块名，无关时忽略。${incomplete}\n${lines.join('\n')}`
}

/**
 * 联网查资料块（2026-12-07）：搜索在模型调用内部由 DeepSeek 联网工具完成，这里只交代怎么用。
 * 结果（来源、查询词）从响应里的 server_tool_calls 取，不再拼进提示词——避免二次转述失真。
 */
function webLookupBlock(): string {
  return [
    '联网查资料：本轮已开启联网工具，需要时自行搜索，回答要有出处。',
    '回答要求：',
    '- 用孩子听得懂的话整理成几条要点，开头点明你是按什么查的（孩子可能打了错别字，这就是在告诉他正确写法）。',
    '- 只讲查到的内容；没查到的不要补，不确定的不要说死。',
    '- 结尾单独一行写「来源：」并列出用到的来源名，孩子端会另附可点开的链接。',
    '- 不要把网页原文大段照抄，也不要把网上的说法说成课本结论。',
  ].join('\n')
}

/** 听写块（S13 D 步）：话术由卡片状态定调，模型只负责把话说得自然，不发明词表。 */
function dictationBlock(input: TutorGeneratorInput): string {
  const dictation = input.dictation!
  switch (dictation.status) {
    case 'CARD': {
      const card = dictation.card!
      const preview = card.words.slice(0, 5).map((word) => word.word).join('、')
      return `听写：已找到词表卡片（${card.sectionLabel}，来自《${card.materialTitle}》，共 ${card.words.length} ${dictationKindUnit(card.kind)}，如 ${preview}）。请确认找到的词表并让孩子点「开始听写」，不要在文本里逐词罗列全部单词。`
    }
    case 'CANDIDATES': {
      const lines = dictation.candidates!
        .map((candidate) => `- 《${candidate.materialTitle}》${candidate.sectionLabel}（${candidate.entryCount} ${dictationKindUnit(candidate.kind)}）`)
      return `听写：同名板块有多份，客户端会展示候选卡片让孩子点选。你说明找到几份、让他选一份，不要替孩子决定。候选：\n${lines.join('\n')}`
    }
    case 'WORDS': {
      const card = dictation.wordCard!
      const preview = card.words.slice(0, 5).map((word) => word.word).join('、')
      return `听写：已整理出词条确认卡（${card.sourceLabel}，共 ${card.words.length} ${dictationKindUnit(card.kind)}，如 ${preview}）。客户端会列出全部词条让孩子确认/取消勾选。请说明词表已整理好、让孩子核对后点「开始听写」，不要在文本里逐词罗列全部词条。`
    }
    case 'NO_SECTION':
      return '听写：孩子没说要听写哪个单元。请追问单元/板块名（如 unit4），不要自行猜测。'
    case 'NONE':
      if (dictation.noneReason === 'NOT_WORDLIST') {
        return '听写：这张照片不像一页词表。如实说没找到要听写的词，不要编词；可建议重拍清楚，或直接说听写哪个单元。'
      }
      if (dictation.noneReason === 'NO_WORDS') {
        return '听写：资料库里没有孩子点名的这几个词。如实说没找到，可建议说单元名或把单词页拍下来。'
      }
      return '听写：资料库里没有对应的词表。如实说没找到，建议先把单词表拍下来放进资料库。'
    case 'UNAVAILABLE':
      if (dictation.unavailableReason === 'PHOTO_EXTRACT_UNAVAILABLE') {
        return '听写：读图的模型暂时不可用，照片上的词条没取出来。如实说明是读图这一步暂时不可用（不是资料库的问题），不要编词；可建议稍后重发照片，或直接说听写哪个单元。'
      }
      return '听写：资料库暂时打不开，取不了词表。如实说明，不要编词表，建议稍后再试。'
  }
}

function projectionBlock(input: TutorGeneratorInput): string {
  const projection = input.projection!
  if (projection.status === 'UNAVAILABLE') {
    return '学情数据：暂时打不开。如实说明，不要用印象代替。'
  }
  const head = `学情数据：共 ${projection.totalKnowledgePoints} 个知识点，其中 ${projection.insufficientDataCount} 个样本不足还出不了结论。`
  if (projection.weakPoints.length === 0) {
    return `${head} 当前没有可下结论的薄弱点，请如实说「还需要更多作答」。`
  }
  const lines = projection.weakPoints
    .slice(0, 5)
    .map((point) => `- ${point.label}：近 ${point.sampleCount} 次正确率 ${Math.round(point.recentAccuracy * 100)}%`)
  return [head, '有证据的薄弱点：', ...lines].join('\n')
}

/** 题图给模型：mimeType 未知时按 png 兜底（豆包按字节探测，实际格式以数据为准）。 */
function toChatImages(image: { mimeType: string; base64: string } | null): ChatImage[] | undefined {
  if (!image) return undefined
  return [{ mimeType: image.mimeType || 'image/png', base64: image.base64 }]
}

/** 输出解析：不是 JSON 就整段当正文（模型偶尔直接给 Markdown），空内容视为失败。 */
function parseOutput(raw: string): { text: string; fullSolution: string | null; problemText: string | null } {
  const withoutFence = raw.replace(/^```(?:json)?\s*/i, '').replace(/```$/, '').trim()
  try {
    const parsed: unknown = JSON.parse(withoutFence)
    if (parsed && typeof parsed === 'object') {
      const text = (parsed as { text?: unknown }).text
      const fullSolution = (parsed as { fullSolution?: unknown }).fullSolution
      const problemText = (parsed as { problemText?: unknown }).problemText
      if (typeof text === 'string' && text.trim()) {
        return {
          text: text.trim(),
          fullSolution: typeof fullSolution === 'string' && fullSolution.trim() ? fullSolution.trim() : null,
          problemText: typeof problemText === 'string' && problemText.trim() ? problemText.trim() : null,
        }
      }
    }
  } catch {
    // 落到下面的「整段当正文」
  }
  // 不把结构化输出的残片当正文：网络截断或模型格式错误应走重试，而不是让孩子看到 JSON。
  if (withoutFence.startsWith('{') || withoutFence.startsWith('[')) {
    throw new Error('TUTOR_GENERATOR_INVALID_JSON')
  }
  return { text: withoutFence, fullSolution: null, problemText: null }
}
