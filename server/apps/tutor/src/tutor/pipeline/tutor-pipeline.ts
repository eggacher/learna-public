/**
 * 对话流水线（B 步）：分档 → 安全短路 → 按需取证（S5 检索 / S7 学情）→ 生成。
 *
 * 顺序不能换：
 * 1. SEVERE 必须在任何取证与生成之前短路（拍板 #4）——重度回应不经过可能失手的环节；
 * 2. 取证只在对应意图发生（拍板 #7/#8），不给每个问题都打一次检索；
 * 3. 证据状态显式传给生成端，让「0 命中 / 降级 / 不可用」被如实说出来。
 */
import type {
  DictatableKind,
  DictationCandidateView,
  DictationCard,
  DictationWordCard,
  SearchMistakesResponse,
  TutorClarificationOption,
  WebSearchSourceView,
} from '@learna/contracts'
import { logger } from '@server/log'
import type { ReplyPipelinePort, TutorReplyDraft, TutorReplyInput } from '../reply-pipeline.port'
import type { ClassifierPort } from './classification.port'
import type { GeneratorPort } from './generator.port'
import type { InsightProjectionClient } from '../clients/insight-projection.client'
import type { MaterialSearchClient } from '../clients/material-search.client'
import type { MistakeSearchClient } from '../clients/mistake-search.client'
import { executeConversationTool } from './conversation-tools'
import { budgetHistory } from './context-budget'
import type { PhotoDictationPort } from './photo-dictation.port'
import { createDictationTool, type DictationToolResult, type DictationUnavailableReason } from './dictation-tool'
import { extractDictationKind } from './dictation-rules'
import type { MaterialEvidence, ProjectionEvidence, RetrievalEvidence, RetrievalHit } from './evidence'
import { validateProblemText } from './problem-text'
import { SEVERE_EMOTION_RESPONSE, SEVERE_TEMPLATE_VERSION } from './severe-template'
import { earlyTurnTrace, toolTraceOf, withEvidence } from './turn-trace'
import type { MaterialSearchResponse } from '@learna/contracts'

/** 对话里回顾错题只取前几条：候选卡片一屏能看完，提示词也不至于被塞满。 */
const RETRIEVAL_LIMIT = 5

export interface TutorPipelineDeps {
  classifier: ClassifierPort
  generator: GeneratorPort
  retrieval: MistakeSearchClient
  materials: MaterialSearchClient
  projection: InsightProjectionClient
  /** 拍照听写词条提取（S26）：只发照片的探词与 DICTATION 拍照取证共用 */
  photo: PhotoDictationPort
}

export function createTutorPipeline(deps: TutorPipelineDeps): ReplyPipelinePort {
  const dictationTool = createDictationTool({ materials: deps.materials, photo: deps.photo })
  return {
    async generate(input: TutorReplyInput, onPartial): Promise<TutorReplyDraft> {
      const history = budgetHistory(input.recentHistory)
      const classified = await deps.classifier.classify({
        history,
        text: input.message.text,
        stillStuck: input.message.stillStuck,
        hasImage: Boolean(input.message.imageId),
        taskTitle: input.session.taskTitle,
      })

      // 要完整解法（拍板 #2、#15）有两种来源：按钮或独立动画句（stillStuck）；分档认定孩子带着题面明确要求用动画讲。
      // 后者要情绪安全才算数。提到动画的句子常被当成闲聊，所以闲聊也算：孩子明确要动画讲解就不是闲聊。
      // 回顾错题、学情、听写、拒答不因为提到动画改成解法轮次——它们各有一条该走的链路。
      const emotionSafe = classified.emotionLevel !== 'SEVERE' && classified.emotionLevel !== 'INAPPROPRIATE'
      const asksForAnimation = classified.animationRequested === true && emotionSafe
        && (classified.intent === 'QUESTION' || classified.intent === 'TASK_HELP' || classified.intent === 'SMALL_TALK')
      // stillStuck 是「还是不会，看完整解法」按钮的固定载荷，只在解题类回应后有意义；
      // 查资料、听写这类回应前端不出这个按钮（见 ChatScreen.answerableIntent），但历史里可能带着旧值，这里不认。
      const wantsSolution = classified.intent !== 'WEB_LOOKUP' && classified.intent !== 'DICTATION'
        && (input.message.stillStuck || asksForAnimation)

      // 固定按钮不是空白闲聊；仅纠正意图，情绪和安全分档始终保留。
      const classification = wantsSolution && emotionSafe
        ? { ...classified, intent: 'QUESTION' as const, searchQuery: null }
        : classified

      // ① 安全短路：固定模板 + 事件（事件由 worker 在事务提交后发布）
      if (classification.emotionLevel === 'SEVERE') {
        return {
          text: SEVERE_EMOTION_RESPONSE,
          speakable: true,
          emotionLevel: 'SEVERE',
          intent: classification.intent,
          modelVersion: SEVERE_TEMPLATE_VERSION,
          turnTrace: earlyTurnTrace('SAFETY_TEMPLATE', toolTraceOf(classification.toolCall, null)),
        }
      }

      // 会话工具只能准备确认卡，不建任务。先过安全分档，参数不可信或指代不清时不执行。
      // 会话工具只负责把「上文已列出的词」变成确认卡，不建任务。
      // 执行不出来（参数不实、引用的轮次不是小书童的回复、带图轮次）就**照旧走下面的取证流程**：
      // 模型猜错一次不能把「点名取词」「板块听写」「拍照听写」这些既有入口挡掉（22:14 真机 e2e 复现）。
      const toolResult = emotionSafe && !wantsSolution && classification.intent !== 'SAFETY_REFUSAL'
        && classification.toolCall !== undefined
        ? executeConversationTool(classification.toolCall, history)
        : null
      const toolTrace = toolTraceOf(classification.toolCall, toolResult)
      if (toolResult?.outcome === 'EXECUTED') {
        return {
          intent: classification.intent, emotionLevel: classification.emotionLevel, modelVersion: classification.modelVersion, speakable: true,
          text: '这些是你选的词，核对后点「开始听写」。',
          dictationWordCard: toolResult.card,
          turnTrace: earlyTurnTrace('TOOL_CARD', toolTrace),
        }
      }

      // ② 按需取证。教辅证据挂在问教材内容的意图上（QUESTION/TASK_HELP）：
      // 「这个单词什么意思」这类问法去资料库找证据，与错题检索并列、互不代替
      const retrieval =
        classification.intent === 'MISTAKE_REVIEW'
          ? await loadRetrieval(deps.retrieval, input.childId, classification.searchQuery ?? input.message.text)
          : null
      const materials =
        classification.intent === 'QUESTION' || classification.intent === 'TASK_HELP'
          ? await loadMaterials(deps.materials, input.childId, classification.searchQuery ?? input.message.text)
          : null
      // 听写取证（S26）：DICTATION 分支改为调用词条级工具；
      // WORDS 直接出确认卡，SECTIONS 回退现有板块流程（板块词表一个不少）
      const dictation =
        classification.intent === 'DICTATION'
          ? await toDictationEvidence(
            await dictationTool.lookup({
              childId: input.childId,
              messageId: input.message.messageId,
              text: input.message.text,
              kind: extractDictationKind(input.message.text),
              image: input.message.image,
              lastCard: input.lastDictationCard,
            }),
            deps,
            input.childId,
          )
          : null

      // 听写线索一个都没有（没点名词、没板块、没图、也没有上一张卡）时，才用模型的澄清问题代替「要听写哪个单元」
      if (dictation?.status === 'NO_SECTION' && !input.message.image && classification.clarification) {
        return {
          intent: classification.intent, emotionLevel: classification.emotionLevel, modelVersion: classification.modelVersion, speakable: true,
          text: classification.clarification,
          // 这一支在联网取证之前就返回：用 earlyTurnTrace 的空证据做底，只把听写状态写成实际结果，其余留空
          turnTrace: withEvidence(earlyTurnTrace('CLARIFICATION', toolTrace), { dictation: 'NO_SECTION' }),
        }
      }

      // 只发照片、什么都没说（拍板 1）：图上是词表才问一句，不自动开始、不建任务。
      // 只在问题/求助/闲聊意图上探，不给每张题图多打一次读图调用。
      const photoOnly = dictation === null
        && emotionSafe
        && input.message.text.trim() === ''
        && (classification.intent === 'QUESTION' || classification.intent === 'TASK_HELP' || classification.intent === 'SMALL_TALK')
      const photoOnlyImage = photoOnly ? input.message.image : null
      const probedWordCard = photoOnlyImage
        ? await dictationTool.probeImage(photoOnlyImage, input.message.messageId)
        : null
      const projection =
        classification.intent === 'INSIGHT_ANALYSIS'
          ? await loadProjection(deps.projection, input.childId)
          : null

      // 题面（S35）：要完整解法的轮次（动画要用），以及带图的提问 / 求助轮（把图里的题转写落库，
      // 之后的「还是不会」才有题面）。听写照片不转写，其他轮次不需要模型多写这一项。
      const imageReadable = Boolean(input.message.image)
      const problemTextWanted = wantsSolution
        || (imageReadable && (classification.intent === 'QUESTION' || classification.intent === 'TASK_HELP'))
      // ③ 生成（历史按预算裁剪）。S34 起不再有确定性示例：模板下线后，解法一律由模型按题面写。
      const generated = await deps.generator.generate({
        intent: classification.intent,
        emotionLevel: classification.emotionLevel,
        session: {
          type: input.session.type,
          taskTitle: input.session.taskTitle,
          subject: input.session.subject,
          rollingSummary: input.session.rollingSummary,
        },
        message: {
          text: input.message.text,
          stillStuck: wantsSolution,
          hasImage: Boolean(input.message.imageId),
          image: input.message.image,
        },
        history,
        retrieval,
        materials,
        dictation,
        projection,
        // 联网查资料：搜索发生在模型调用内部（DeepSeek 联网工具），流水线只决定开不开
        webLookup: classification.intent === 'WEB_LOOKUP',
        problemTextWanted,
      }, onPartial)

      // 模型给的题面只是自述（S35）：由程序校验来历，不通过就丢弃，由取题面的正则兜底。
      const problem = problemTextWanted
        ? validateProblemText({
          candidate: generated.problemText,
          ownText: input.message.text,
          history,
          imageReadable,
        })
        : { problemText: null, source: 'NONE' as const }

      return {
        text: probedWordCard ? appendAskAboutWordList(generated.text) : generated.text,
        // 多命中才出候选卡片：一道题时直接讲，不让孩子多点一步（拍板 #3）
        ...(retrieval && retrieval.status === 'MULTI'
          ? { clarificationOptions: toClarificationOptions(retrieval) }
          : {}),
        ...(dictation?.card ? { dictationCard: dictation.card } : {}),
        ...(dictation?.candidates ? { dictationCandidates: dictation.candidates } : {}),
        ...(dictation?.wordCard ?? probedWordCard
          ? { dictationWordCard: (dictation?.wordCard ?? probedWordCard)! }
          : {}),
        ...(generated.webSearch && generated.webSearch.status === 'HIT'
          ? { webSources: { query: generated.webSearch.queries.join('；'), sources: generated.webSearch.sources } }
          : {}),
        ...(generated.fullSolution ? { fullSolution: generated.fullSolution } : {}),
        ...(wantsSolution ? { solutionRequested: true } : {}),
        ...(problem.problemText ? { problemText: problem.problemText } : {}),
        speakable: generated.speakable ?? true,
        emotionLevel: classification.emotionLevel,
        intent: classification.intent,
        modelVersion: `${classification.modelVersion}+${generated.modelVersion}`,
        turnTrace: {
          branch: 'GENERATED',
          tool: toolTrace,
          evidence: {
            dictation: dictation?.status ?? null,
            retrieval: retrieval?.status ?? null,
            materials: materials?.status ?? null,
            webSearch: generated.webSearch?.status ?? null,
          },
          photoProbe: photoOnlyImage ? (probedWordCard ? 'CARD' : 'NO_CARD') : 'SKIPPED',
          // 确定性示例已随模板下线（S34），这个观测位保留形状、恒为 false。
          lesson: false,
          problemSource: problem.source,
        },
      }
    },
  }
}

/** 检索失败不是「0 命中」：用 UNAVAILABLE 让话术如实说查不到，而不是说没有。 */
async function loadRetrieval(
  client: MistakeSearchClient,
  childId: string,
  query: string,
): Promise<RetrievalEvidence> {
  const trimmed = query.trim()
  if (!trimmed) return { status: 'NONE', query: '', hits: [] }
  try {
    const response = await client.search(childId, trimmed, RETRIEVAL_LIMIT)
    return toRetrievalEvidence(trimmed, response)
  } catch {
    return { status: 'UNAVAILABLE', query: trimmed, hits: [] }
  }
}

/**
 * 召回是否可信：S5 已经给了 routes/degradedReasons/indexStatus，
 * 这里只翻译成对孩子的说辞，不重新解释检索本身。
 */
function toRetrievalEvidence(query: string, response: SearchMistakesResponse): RetrievalEvidence {
  // 一道题会产出多个块（题干/解析），检索可能同时命中同一个 mistakeId：
  // 先按错题去重，候选卡片与「命中几条」都该以题为单位（拍板 #3）。
  const byMistake = new Map<string, RetrievalHit>()
  for (const hit of response.hits) {
    if (byMistake.has(hit.mistakeId)) continue
    byMistake.set(hit.mistakeId, {
      mistakeId: hit.mistakeId,
      question: hit.question ?? hit.stem ?? hit.excerpt,
      knowledgePointLabel: hit.knowledgePoint?.label ?? '未分类',
    })
  }
  const hits = [...byMistake.values()]
  // 索引真的坏了（任务失败）才算检索降级；「还没建过索引」不算坏，就是没有题
  const broken = response.indexStatus === 'UNAVAILABLE' || response.degradedReasons.length > 0
  const mayBeIncomplete = broken || response.indexStatus === 'PARTIAL'

  if (hits.length === 0) {
    return broken
      ? { status: 'DEGRADED', query, hits: [], mayBeIncomplete }
      : { status: 'NONE', query, hits: [] }
  }
  return {
    status: hits.length === 1 ? 'HIT' : 'MULTI',
    query,
    hits,
    ...(mayBeIncomplete ? { mayBeIncomplete } : {}),
  }
}

/** 听写取证结果：词表/候选/词条确认卡与话术状态，生成端按 status 挑话术。 */
export interface DictationEvidence {
  status: 'CARD' | 'CANDIDATES' | 'WORDS' | 'NO_SECTION' | 'NONE' | 'UNAVAILABLE'
  card?: DictationCard
  candidates?: DictationCandidateView[]
  /** WORDS：拍照或教辅词条的「先确认再开始」卡（S26） */
  wordCard?: DictationWordCard
  /** NONE 的细分：资料库里没这个词 / 图里不是词表，话术不同 */
  noneReason?: 'NO_WORDS' | 'NOT_WORDLIST'
  /** UNAVAILABLE 的细分：坏的是读图的模型还是资料库，话术不同（孩子得知道该重发照片还是等一等） */
  unavailableReason?: DictationUnavailableReason
}

/** 工具的 WORDS 态 → 确认卡；SECTIONS 态回退现有板块流程。 */
async function toDictationEvidence(
  result: DictationToolResult,
  deps: TutorPipelineDeps,
  childId: string,
): Promise<DictationEvidence> {
  switch (result.status) {
    case 'WORDS':
      return {
        status: 'WORDS',
        wordCard: {
          source: result.source,
          sectionId: result.sectionId,
          sourceLabel: result.sourceLabel,
          kind: result.kind,
          words: result.words,
        },
      }
    case 'SECTIONS':
      return loadDictation(deps.materials, childId, result.sectionQuery, result.kind)
    case 'NONE':
      // 没说听什么（既没有词也没有板块）：沿用「追问哪个单元」的话术
      return result.reason === 'NO_QUERY'
        ? { status: 'NO_SECTION' }
        : { status: 'NONE', noneReason: result.reason }
    case 'UNAVAILABLE':
      return { status: 'UNAVAILABLE', unavailableReason: result.reason }
  }
}

/** 只发照片的轮次在回复末尾问一句；模型已经问过就不重复。 */
function appendAskAboutWordList(text: string): string {
  if (text.includes('听写')) {
    return text
  }
  return `${text.trim()}\n\n要听写这张照片上的词吗？点下面的卡片确认。`
}

/**
 * 听写板块取证（S13 D 步）：候选唯一 → 直接取全量词表成卡片（孩子点「开始听写」即建任务）；
 * 候选多条 → 列出让点选；零命中/服务挂了 → 话术如实说。
 * 口径（S14）：孩子说了听什么类型就按那个类型取证（词表/候选/计数同一口径）。
 */
async function loadDictation(
  client: MaterialSearchClient,
  childId: string,
  sectionQuery: string,
  kind: DictatableKind | undefined,
): Promise<DictationEvidence> {
  try {
    const { candidates } = await client.dictationCandidates(childId, sectionQuery, kind)
    if (candidates.length === 0) return { status: 'NONE' }
    if (candidates.length > 1) {
      return {
        status: 'CANDIDATES',
        candidates: candidates.map((candidate) => ({
          materialId: candidate.materialId,
          materialTitle: candidate.materialTitle,
          sectionId: candidate.sectionId,
          sectionLabel: candidate.sectionLabel,
          entryCount: candidate.entryCount,
          kind: kind ?? 'MIXED',
        })),
      }
    }
    const wordlist = await client.dictationWordlist(childId, candidates[0]!.sectionId, kind)
    return {
      status: 'CARD',
      card: {
        materialId: wordlist.materialId,
        materialTitle: wordlist.materialTitle,
        sectionId: wordlist.sectionId,
        sectionLabel: wordlist.sectionLabel,
        kind: wordlist.kind,
        words: wordlist.words,
      },
    }
  } catch {
    return { status: 'UNAVAILABLE' }
  }
}

/**
 * 教辅取证（S13 C 步）：把 MaterialSearchResponse 翻译成四态证据。
 * 「还没入过任何资料」（indexStatus=UNAVAILABLE 且 0 命中、无降级原因）是 NONE 不是服务坏了——
 * 孩子没资料是常态；「有资料但索引没建好/降级」才说「可能不全」。
 */
async function loadMaterials(
  client: MaterialSearchClient,
  childId: string,
  query: string,
): Promise<MaterialEvidence> {
  const trimmed = query.trim()
  if (!trimmed) return { status: 'NONE', query: '', hits: [] }
  try {
    const response = await client.search(childId, trimmed)
    return toMaterialEvidence(trimmed, response)
  } catch {
    return { status: 'UNAVAILABLE', query: trimmed, hits: [] }
  }
}

function toMaterialEvidence(query: string, response: MaterialSearchResponse): MaterialEvidence {
  const hits = response.hits.map((hit) => ({
    entryId: hit.entryId,
    materialId: hit.materialId,
    sectionLabel: hit.sectionLabel,
    kind: hit.kind,
    excerpt: hit.excerpt,
  }))
  // 降级原因（含索引没建全、embedding 故障走关键词兜底）= 这次检索没跑全；
  // 客户端没入过资料时 indexStatus=UNAVAILABLE 但无降级原因，那是「没资料」不是「坏了」
  const hasIssues = response.degradedReasons.length > 0
  const mayBeIncomplete = hasIssues

  if (hits.length === 0) {
    // UNAVAILABLE + 0 命中 + 有降级原因才说「打不开」；没入过资料就是没有
    return response.indexStatus === 'UNAVAILABLE' && hasIssues
      ? { status: 'UNAVAILABLE', query, hits: [] }
      : hasIssues
        ? { status: 'DEGRADED', query, hits: [], mayBeIncomplete }
        : { status: 'NONE', query, hits: [] }
  }
  return {
    status: 'HIT',
    query,
    hits: hits.slice(0, RETRIEVAL_LIMIT),
    ...(mayBeIncomplete ? { mayBeIncomplete } : {}),
  }
}

async function loadProjection(
  client: InsightProjectionClient,
  childId: string,
): Promise<ProjectionEvidence> {
  try {
    const response = await client.projection(childId)
    return {
      status: response.weakPoints.length > 0 ? 'OK' : 'INSUFFICIENT',
      weakPoints: response.weakPoints,
      totalKnowledgePoints: response.totalKnowledgePoints,
      insufficientDataCount: response.insufficientDataCount,
    }
  } catch {
    return { status: 'UNAVAILABLE', weakPoints: [], totalKnowledgePoints: 0, insufficientDataCount: 0 }
  }
}

function toClarificationOptions(retrieval: RetrievalEvidence): TutorClarificationOption[] {
  return retrieval.hits.map((hit) => ({
    mistakeId: hit.mistakeId,
    questionExcerpt: clip(hit.question, 40),
    knowledgePointLabel: hit.knowledgePointLabel,
  }))
}

function clip(text: string, maxLength: number): string {
  const singleLine = text.replace(/\s+/g, ' ').trim()
  return singleLine.length > maxLength ? `${singleLine.slice(0, maxLength)}...` : singleLine
}
