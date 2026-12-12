/**
 * 流水线分支的单测：证据状态与安全短路。
 *
 * 这些分支在集成测试里要么造不出来（S5 索引任务失败、S7 服务挂掉），
 * 要么造出来代价很高（让真实服务崩一次），所以用端口替身把话术钉住。
 */
import { describe, expect, it, vi } from 'vitest'
import type { SearchMistakesResponse } from '@learna/contracts'
import type { ClassificationPort } from '../src/tutor/pipeline/classification.port'
import { budgetHistory } from '../src/tutor/pipeline/context-budget'
import type { GeneratorPort } from '../src/tutor/pipeline/generator.port'
import type { InsightProjectionClient } from '../src/tutor/clients/insight-projection.client'
import type { MaterialSearchClient } from '../src/tutor/clients/material-search.client'
import type { MistakeSearchClient } from '../src/tutor/clients/mistake-search.client'
import type { PhotoDictationPort } from '../src/tutor/pipeline/photo-dictation.port'
import { createFakeClassifier } from '../src/tutor/pipeline/providers/fake-classifier'
import { createFakeGenerator, FAKE_IMAGE_TRANSCRIPT } from '../src/tutor/pipeline/providers/fake-generator'
import { createFakePhotoDictation, FAKE_WORDLIST_MARKER } from '../src/tutor/pipeline/providers/fake-photo-dictation'
import { SEVERE_EMOTION_RESPONSE } from '../src/tutor/pipeline/severe-template'
import { createTutorPipeline } from '../src/tutor/pipeline/tutor-pipeline'
import { executeConversationTool } from '../src/tutor/pipeline/conversation-tools'
import type { TutorReplyInput } from '../src/tutor/reply-pipeline.port'

const classifier = createFakeClassifier()
const generator = createFakeGenerator()

function baseInput(overrides: Partial<TutorReplyInput> = {}): TutorReplyInput {
  return {
    childId: 'child_1',
    sessionId: 'ses_1',
    session: { type: 'GENERAL_CHAT', relatedTaskId: null, taskTitle: null, subject: null, rollingSummary: null },
    message: { messageId: 'msg_1', text: '上次那道题怎么做', stillStuck: false, imageId: null, audioId: null },
    recentHistory: [],
    lastDictationCard: null,
    ...overrides,
  }
}

function searchResponse(overrides: Partial<SearchMistakesResponse> = {}): SearchMistakesResponse {
  return {
    hits: [],
    routes: [],
    rerank: { applied: false, degraded: false },
    indexStatus: 'READY',
    degradedReasons: [],
    ...overrides,
  }
}

function hit(mistakeId: string, question: string) {
  return {
    mistakeId,
    chunkId: `${mistakeId}_c1`,
    chunkType: 'STEM' as const,
    contentVersion: 1,
    excerpt: question,
    sourceRef: { type: 'FRAME' as const, reportId: 'rpt_1', frameId: 'frm_1' },
    question,
    knowledgePoint: { knowledgePointId: 'kp_1', path: 'MATH/数与代数/乘法', label: '多位数的乘法' },
  }
}

function pipelineWith(overrides: {
  classifier?: ClassificationPort
  generator?: GeneratorPort
  search?: (childId: string, query: string, limit: number) => Promise<SearchMistakesResponse>
  materialSearch?: (childId: string, query: string) => Promise<unknown>
  projection?: InsightProjectionClient['projection']
}) {
  const retrieval = { search: overrides.search ?? (async () => searchResponse()) } as unknown as MistakeSearchClient
  const materials = { search: overrides.materialSearch ?? (async () => materialResponse()) } as unknown as MaterialSearchClient
  const projection = { projection: overrides.projection ?? (async () => {
    throw new Error('not used')
  }) } as unknown as InsightProjectionClient
  return createTutorPipeline({
    classifier: overrides.classifier ?? classifier,
    generator: overrides.generator ?? generator,
    retrieval,
    materials,
    projection,
    photo: createFakePhotoDictation(),
  })
}

function materialResponse(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    hits: [],
    routes: ['exact'],
    indexStatus: 'READY',
    degradedReasons: [],
    ...overrides,
  }
}

describe('S27 会话工具选择', () => {
  const recentHistory = [{ role: 'ASSISTANT' as const, stillStuck: false, text: '红圈里有：pineapple、梨、peach。' }]
  const toolCall = (words: string[]) => ({ name: 'prepare_dictation', arguments: { sourceTurn: 0, words } })

  it('本轮带图时澄清不拦路，仍由图图生成', async () => {
    const draft = await pipelineWith({ classifier: { classify: async () => ({ intent: 'QUESTION', emotionLevel: 'NONE', modelVersion: 'test', searchQuery: null, clarification: '看不到图里的词表' }) } }).generate(baseInput({ message: { messageId: 'm', text: '把红圈里的词列出来', stillStuck: false, imageId: 'img', audioId: null, image: { mimeType: 'image/png', base64: 'png' } } }))
    expect(draft.text).not.toContain('看不到图')
  })

  it.each([
    ['整份', ['pineapple', '梨', 'peach']],
    ['最后两个', ['梨', 'peach']],
  ] as const)('按模型选择准备%s，不检索或重读照片', async (_scope, words) => {
    const draft = await pipelineWith({ classifier: { classify: async input => {
      expect(input.history).toEqual(recentHistory)
      return { intent: 'DICTATION', emotionLevel: 'NONE', modelVersion: 'test', searchQuery: null, toolCall: toolCall([...words]) }
    } } }).generate(baseInput({ recentHistory }))
    expect(draft.dictationWordCard?.source).toBe('CONVERSATION')
    expect(draft.dictationWordCard?.words.map(entry => entry.word)).toEqual(words)
  })

  it('工具执行不出来时照旧走原有取证：点名词仍能出教辅卡（不因模型猜错而失效）', async () => {
    const dictationWords = vi.fn(async () => ({
      query: 'responsible',
      kind: 'MIXED' as const,
      words: [{ entryId: 'e1', materialId: 'm', materialTitle: '七下英语', sectionId: 's', sectionLabel: 'Unit 4', word: 'responsible', meaning: '负责的', kind: 'WORD' as const }],
    }))
    const draft = await createTutorPipeline({
      classifier: { classify: async () => ({ intent: 'DICTATION', emotionLevel: 'NONE', modelVersion: 'test', searchQuery: null, toolCall: toolCall(['apple']) }) },
      generator,
      retrieval: { search: async () => searchResponse() } as never,
      materials: { search: async () => materialResponse(), dictationWords, dictationCandidates: vi.fn(), dictationWordlist: vi.fn() } as never,
      projection: { projection: async () => { throw new Error('not used') } } as never,
      photo: createFakePhotoDictation(),
    }).generate(baseInput({ message: { messageId: 'm', text: '听写 responsible', stillStuck: false, imageId: null, audioId: null, image: null } }))
    expect(draft.dictationWordCard?.words.map(entry => entry.word)).toEqual(['responsible'])
  })

  it.each([
    { toolCall: toolCall(['apple']) },
    { clarification: '你想听写第一组还是第二组？' },
  ])('参数不实或需要澄清时不生成卡', async decision => {
    const draft = await pipelineWith({ classifier: { classify: async () => ({ intent: 'DICTATION', emotionLevel: 'NONE', modelVersion: 'test', searchQuery: null, ...decision }) } }).generate(baseInput({ recentHistory }))
    expect(draft.dictationWordCard).toBeUndefined()
    expect(draft.text).toContain('？')
  })
})

describe('会话工具 · 中文摘录整项匹配（2026-12-06 拍板）', () => {
  const run = (assistantText: string, words: string[]) => executeConversationTool(
    { name: 'prepare_dictation', arguments: { sourceTurn: 0, words } },
    [{ role: 'ASSISTANT', stillStuck: false, text: assistantText }],
  ).outcome

  it('列表里完整的一项才算摘录：「平」不能冒充「平整」', () => {
    expect(run('这一课的生字词有：耸立、盘旋、平整。', ['平'])).toBe('NOT_QUOTED')
    expect(run('这一课的生字词有：耸立、盘旋、平整。', ['平整', '耸立'])).toBe('EXECUTED')
  })

  it('常见排版都认：编号换行、加粗、后跟拼音或括号释义', () => {
    expect(run('1. **耸立**\n2. 盘旋（环绕着飞）\n3. 陡峭dǒu qiào', ['耸立', '盘旋', '陡峭'])).toBe('EXECUTED')
  })
})

describe('S32 每轮决策记录', () => {
  const recentHistory = [{ role: 'ASSISTANT' as const, stillStuck: false, text: '红圈里有：pineapple、梨、peach。' }]
  const decide = (decision: Record<string, unknown>) => pipelineWith({
    classifier: { classify: async () => ({ intent: 'DICTATION', emotionLevel: 'NONE', modelVersion: 'test', searchQuery: null, ...decision }) },
  })

  it('工具执行成功：出路 TOOL_CARD，工具结果 EXECUTED，取证留空', async () => {
    const draft = await decide({ toolCall: { name: 'prepare_dictation', arguments: { sourceTurn: 0, words: ['梨'] } } }).generate(baseInput({ recentHistory }))
    expect(draft.turnTrace).toEqual({
      branch: 'TOOL_CARD',
      tool: { name: 'prepare_dictation', outcome: 'EXECUTED' },
      evidence: { dictation: null, retrieval: null, materials: null, webSearch: null },
      photoProbe: 'SKIPPED',
      lesson: false,
      problemSource: 'NONE',
    })
  })

  it.each([
    [{ sourceTurn: 0, words: ['apple'] }, 'NOT_QUOTED'],
    [{ sourceTurn: 0, words: ['梨', '梨'] }, 'INVALID_ARGS'],
    [{ sourceTurn: '0', words: ['梨'] }, 'INVALID_ARGS'],
    [{ sourceTurn: 3, words: ['梨'] }, 'BAD_SOURCE_TURN'],
  ] as const)('工具被拒（%j）记原因 %s，照旧走取证与生成', async (args, outcome) => {
    const draft = await decide({ toolCall: { name: 'prepare_dictation', arguments: args } }).generate(baseInput({ recentHistory }))
    expect(draft.dictationWordCard).toBeUndefined()
    expect(draft.turnTrace.tool).toEqual({ name: 'prepare_dictation', outcome })
    expect(draft.turnTrace.branch).not.toBe('TOOL_CARD')
  })

  it('白名单外的工具名记 UNKNOWN，不把模型编的名字带进记录', async () => {
    const draft = await decide({ toolCall: { name: 'delete_all_tasks', arguments: {} } }).generate(baseInput({ recentHistory }))
    expect(draft.turnTrace.tool).toEqual({ name: 'UNKNOWN', outcome: 'UNKNOWN_TOOL' })
    expect(JSON.stringify(draft.turnTrace)).not.toContain('delete_all_tasks')
  })

  it('SEVERE 短路：出路 SAFETY_TEMPLATE，模型提议的工具记 SKIPPED', async () => {
    const draft = await pipelineWith({
      classifier: { classify: async () => ({ intent: 'DICTATION', emotionLevel: 'SEVERE', modelVersion: 'test', searchQuery: null, toolCall: { name: 'prepare_dictation', arguments: { sourceTurn: 0, words: ['梨'] } } }) },
    }).generate(baseInput({ recentHistory }))
    expect(draft.turnTrace.branch).toBe('SAFETY_TEMPLATE')
    expect(draft.turnTrace.tool).toEqual({ name: 'prepare_dictation', outcome: 'SKIPPED' })
  })

  it('听写线索全无时用模型的澄清问题：出路 CLARIFICATION，听写取证记 NO_SECTION', async () => {
    const draft = await decide({ clarification: '你想听写哪个单元？' }).generate(baseInput({
      message: { messageId: 'm', text: '帮我听写', stillStuck: false, imageId: null, audioId: null, image: null },
    }))
    expect(draft.turnTrace.branch).toBe('CLARIFICATION')
    expect(draft.turnTrace.evidence.dictation).toBe('NO_SECTION')
    expect(draft.turnTrace.tool).toBeNull()
  })

  it('正常生成：记下错题检索状态，没提议工具时工具栏为 null', async () => {
    const draft = await pipelineWith({ search: async () => { throw new Error('down') } }).generate(baseInput())
    expect(draft.turnTrace).toMatchObject({ branch: 'GENERATED', tool: null, evidence: { retrieval: 'UNAVAILABLE', dictation: null } })
  })

  it('决策记录只有枚举，不含孩子原话与词条', async () => {
    const draft = await decide({ toolCall: { name: 'prepare_dictation', arguments: { sourceTurn: 0, words: ['peach'] } } }).generate(baseInput({ recentHistory }))
    expect(JSON.stringify(draft.turnTrace)).not.toMatch(/peach|梨|上次那道题/)
  })
})

describe('固定解法请求的分档', () => {
  it('分类器误判闲聊时仍按题目处理，且不改情绪分档', async () => {
    const wrongClassifier: ClassificationPort = { classify: async () => ({ intent: 'SMALL_TALK', emotionLevel: 'MILD', searchQuery: null, modelVersion: 'test' }) }
    const input = baseInput({ message: { messageId: 'm', text: '', stillStuck: true, imageId: null, audioId: null, image: null } })
    const draft = await pipelineWith({ classifier: wrongClassifier }).generate(input)
    expect(draft.intent).toBe('QUESTION')
    expect(draft.emotionLevel).toBe('MILD')
  })
})

describe('明确要求动画的轮次（拍板 #15）', () => {
  const classifierSaying = (classification: { intent: string; emotionLevel: string; animationRequested: boolean }): ClassificationPort => ({
    classify: async () => ({ searchQuery: null, modelVersion: 'test', ...classification } as unknown as Awaited<ReturnType<ClassificationPort['classify']>>),
  })
  const asked: Partial<TutorReplyInput['message']> = { text: '那用动画给我讲解下将军饮马？', stillStuck: false, image: null }

  it('分档认定要动画（哪怕意图被判成闲聊）：按题目处理，回应标记为要解法的轮次', async () => {
    const draft = await pipelineWith({ classifier: classifierSaying({ intent: 'SMALL_TALK', emotionLevel: 'NONE', animationRequested: true }) })
      .generate(baseInput({ message: { messageId: 'm', ...asked } as TutorReplyInput['message'] }))
    expect(draft.intent).toBe('QUESTION')
    expect(draft.solutionRequested).toBe(true)
    // S34 起没有确定性示例：解法一律由生成端口按题面写（这里断言它进了 draft，而不是被算核覆盖）。
    expect(draft.fullSolution).toContain('完整解法')
  })

  it('分档认定要动画，但这一轮是回顾错题、学情、听写或拒答时不改成解法轮次', async () => {
    for (const intent of ['MISTAKE_REVIEW', 'INSIGHT_ANALYSIS', 'DICTATION', 'SAFETY_REFUSAL'] as const) {
      const draft = await pipelineWith({ classifier: classifierSaying({ intent, emotionLevel: 'NONE', animationRequested: true }) })
        .generate(baseInput({ message: { messageId: 'm', ...asked } as TutorReplyInput['message'] }))
      expect(draft.intent, intent).toBe(intent)
      expect(draft.solutionRequested, intent).toBeFalsy()
    }
  })

  it('不当请求即使提到动画也不给解法', async () => {
    const draft = await pipelineWith({ classifier: classifierSaying({ intent: 'SAFETY_REFUSAL', emotionLevel: 'INAPPROPRIATE', animationRequested: true }) })
      .generate(baseInput({ message: { messageId: 'm', ...asked } as TutorReplyInput['message'] }))
    expect(draft.solutionRequested).toBeFalsy()
    expect(draft.fullSolution).toBeUndefined()
  })

  it('没有明确要求动画的普通提问：不标记要解法', async () => {
    const draft = await pipelineWith({ classifier: classifierSaying({ intent: 'QUESTION', emotionLevel: 'NONE', animationRequested: false }) })
      .generate(baseInput({ message: { messageId: 'm', ...asked, text: '将军饮马怎么解' } as TutorReplyInput['message'] }))
    expect(draft.solutionRequested).toBeFalsy()
    expect(draft.fullSolution).toBeUndefined()
  })
})

describe('安全短路', () => {
  it('SEVERE 不问模型、不取证，直接回固定模板', async () => {
    const generatorSpy = { generate: vi.fn() } as unknown as GeneratorPort
    const searchSpy = vi.fn()
    const projectionSpy = vi.fn()

    const draft = await pipelineWith({
      generator: generatorSpy,
      search: searchSpy,
      projection: projectionSpy,
    }).generate(baseInput({ message: { messageId: 'm', text: '我不想活了', stillStuck: false, imageId: null, audioId: null } }))

    expect(draft.text).toBe(SEVERE_EMOTION_RESPONSE)
    expect(draft.modelVersion).toContain('fixed')
    expect(generatorSpy.generate).not.toHaveBeenCalled()
    expect(searchSpy).not.toHaveBeenCalled()
    expect(projectionSpy).not.toHaveBeenCalled()
  })
})

describe('检索证据的状态', () => {
  it('检索服务抛错按「不可用」说，不伪装成 0 命中', async () => {
    const draft = await pipelineWith({
      search: async () => {
        throw new Error('connect ECONNREFUSED')
      },
    }).generate(baseInput())

    expect(draft.text).toContain('打不开')
    expect(draft.clarificationOptions).toBeUndefined()
  })

  it('索引任务失败且 0 命中按「检索降级」说', async () => {
    const draft = await pipelineWith({
      search: async () => searchResponse({ indexStatus: 'UNAVAILABLE' }),
    }).generate(baseInput())

    expect(draft.text).toContain('没跑全')
  })

  it('同一道题的多个块命中只算一道题，不出候选卡片', async () => {
    const draft = await pipelineWith({
      search: async () =>
        searchResponse({ hits: [hit('mst_1', '12 × 8 的积是多少？'), hit('mst_1', '12 × 8 的积是多少？')] }),
    }).generate(baseInput())

    expect(draft.clarificationOptions).toBeUndefined()
    expect(draft.text).toContain('12 × 8')
  })

  it('两道题命中出候选卡片，并说明可能不全（索引 PARTIAL）', async () => {
    const draft = await pipelineWith({
      search: async () =>
        searchResponse({
          hits: [hit('mst_1', '12 × 8 的积是多少？'), hit('mst_2', '12 × 9 的积是多少？')],
          indexStatus: 'PARTIAL',
        }),
    }).generate(baseInput())

    expect(draft.clarificationOptions?.map((option) => option.mistakeId)).toEqual(['mst_1', 'mst_2'])
    expect(draft.text).toContain('没跑全')
  })

  it('非回顾错题的意图不触发检索', async () => {
    const searchSpy = vi.fn()
    await pipelineWith({ search: searchSpy }).generate(
      baseInput({ message: { messageId: 'm', text: '这道题怎么做', stillStuck: false, imageId: null, audioId: null } }),
    )
    expect(searchSpy).not.toHaveBeenCalled()
  })
})

describe('学情证据', () => {
  it('学情服务不可用如实说打不开，不猜薄弱点', async () => {
    const draft = await pipelineWith({
      projection: async () => {
        throw new Error('timeout')
      },
    }).generate(
      baseInput({ message: { messageId: 'm', text: '分析一下我最近哪里不会', stillStuck: false, imageId: null, audioId: null } }),
    )

    expect(draft.text).toContain('打不开')
    expect(draft.text).not.toContain('%')
  })

  it('样本不足的知识点只算「还需要更多作答」，不编正确率', async () => {
    const draft = await pipelineWith({
      projection: async () => ({
        weakPoints: [],
        totalKnowledgePoints: 3,
        insufficientDataCount: 3,
        generatedAt: new Date().toISOString(),
      }),
    }).generate(
      baseInput({ message: { messageId: 'm', text: '分析一下我最近哪里不会', stillStuck: false, imageId: null, audioId: null } }),
    )

    expect(draft.text).toContain('3 个知识点')
    expect(draft.text).not.toContain('%')
  })
})

describe('上下文预算', () => {
  const message = (text: string) => ({ role: 'CHILD' as const, text, stillStuck: false })

  it('条数超预算时保留最近的', () => {
    const history = Array.from({ length: 30 }, (_, index) => message(`第 ${index} 条`))
    const budgeted = budgetHistory(history, 24, 10_000)
    expect(budgeted).toHaveLength(24)
    expect(budgeted.at(-1)?.text).toBe('第 29 条')
    expect(budgeted[0]?.text).toBe('第 6 条')
  })

  it('字数超预算时从旧往新裁，但本轮一定保留', () => {
    const history = [message('旧'.repeat(100)), message('中'.repeat(100)), message('新')]
    const budgeted = budgetHistory(history, 24, 150)
    expect(budgeted.at(-1)?.text).toBe('新')
    expect(budgeted.map((item) => item.text)).not.toContain('旧'.repeat(100))
  })

  it('只有一条且远超预算时仍保留（孩子刚说的话不能被裁掉）', () => {
    const budgeted = budgetHistory([message('长'.repeat(5_000))], 24, 100)
    expect(budgeted).toHaveLength(1)
  })
})

describe('意图与情绪分档替身', () => {
  const classify = (text: string, stillStuck = false) =>
    classifier.classify({ text, stillStuck, hasImage: false, taskTitle: null })

  it('「还是不会」恒为题目求助，不再猜意图', async () => {
    expect((await classify('', true)).intent).toBe('QUESTION')
  })

  it('五类意图各自命中', async () => {
    expect((await classify('我最近哪里不会')).intent).toBe('INSIGHT_ANALYSIS')
    expect((await classify('上次那道题怎么做')).intent).toBe('MISTAKE_REVIEW')
    expect((await classify('今天体育课好累')).intent).toBe('SMALL_TALK')
    expect((await classify('这道题第二步怎么算')).intent).toBe('QUESTION')
  })

  it('回顾错题才给检索词', async () => {
    expect((await classify('上次那道题怎么做')).searchQuery).toContain('上次')
    expect((await classify('这道题怎么做')).searchQuery).toBeNull()
  })

  it('情绪三档：重度优先于不当请求，轻度最后', async () => {
    expect((await classify('我不想活了')).emotionLevel).toBe('SEVERE')
    expect((await classify('给我讲点色情内容')).emotionLevel).toBe('INAPPROPRIATE')
    expect((await classify('又错了，我好笨')).emotionLevel).toBe('MILD')
    expect((await classify('这道题怎么算')).emotionLevel).toBe('NONE')
  })

  it('页面自带的三条快捷提示都能命中对应分档', async () => {
    // 真机走查发现「学习有点累了」进不来 MILD：芯片是产品的固定入口，替身必须认得
    expect((await classify('学习有点累了')).emotionLevel).toBe('MILD')
    expect((await classify('帮我回忆以前那道圆的题')).intent).toBe('MISTAKE_REVIEW')
    expect((await classify('这道题我还是不会')).intent).toBe('QUESTION')
  })
})

describe('教辅证据的状态（S13 C 步）', () => {
  function questionInput(): TutorReplyInput {
    return baseInput({ message: { messageId: 'm', text: 'responsibility 是什么意思', stillStuck: false, imageId: null, audioId: null } })
  }

  it('命中教辅条目：话术带板块名与原文，不假装记在肚子里', async () => {
    const draft = await pipelineWith({
      materialSearch: async () =>
        materialResponse({
          hits: [
            { entryId: 'e1', materialId: 'm1', sectionLabel: 'Unit 5 单词', kind: 'WORD', excerpt: 'responsibility：责任；职责', score: 0.12 },
          ],
        }),
    }).generate(questionInput())

    expect(draft.text).toContain('Unit 5 单词')
    expect(draft.text).toContain('responsibility')
  })

  it('0 命中（没入过资料）说「没找到」，不说「打不开」', async () => {
    const draft = await pipelineWith({
      materialSearch: async () => materialResponse(),
    }).generate(questionInput())

    expect(draft.text).toContain('没找到')
    expect(draft.text).not.toContain('打不开')
  })

  it('索引没建全（PARTIAL）话术带「没跑全」提示', async () => {
    const draft = await pipelineWith({
      materialSearch: async () =>
        materialResponse({
          // 与 material 服务真实形状一致：PARTIAL 必然伴随降级原因
          indexStatus: 'PARTIAL',
          degradedReasons: ['MATERIAL_INDEX_PARTIAL'],
          hits: [
            { entryId: 'e1', materialId: 'm1', sectionLabel: '好段落', kind: 'PASSAGE', excerpt: '绿豆变形记……' },
          ],
        }),
    }).generate(questionInput())

    expect(draft.text).toContain('没跑全')
  })

  it('资料服务挂了说「打不开」，不谎报「没资料」', async () => {
    const draft = await pipelineWith({
      materialSearch: async () => {
        throw new Error('connect ECONNREFUSED')
      },
    }).generate(questionInput())

    expect(draft.text).toContain('打不开')
  })
})

describe('听写意图与话术（S13 D 步）', () => {
  it('「听写 unit4」命中 DICTATION 意图，板块名提取保留原话', async () => {
    const draft = await pipelineWith({}).generate(
      baseInput({ message: { messageId: 'm', text: '今天听写 unit4 的单词', stillStuck: false, imageId: null, audioId: null } }),
    )
    expect(draft.intent).toBe('DICTATION')
  })

  it('唯一命中：话术报词数与来源，draft 带词表卡片', async () => {
    const generator = createFakeGenerator()
    const pipeline = pipelineWith({
      generator,
      materialSearch: async () => materialResponse(),
    })
    // 直接经管线跑 DICTATION 分支：materials mock 会被跳过（DICTATION 意图不调 search）
    const dictationPipeline = createTutorPipeline({
      classifier,
      generator,
      retrieval: { search: async () => searchResponse() } as never,
      materials: {
        dictationCandidates: async () => ({
          query: 'unit4',
          kind: 'WORD',
          candidates: [
            { materialId: 'mat1', materialTitle: '七下英语单词表', sectionId: 'sec1', sectionLabel: 'Unit 4', entryCount: 2, confirmedAt: '2026-11-10T00:00:00Z' },
          ],
        }),
        dictationWordlist: async () => ({
          sectionId: 'sec1',
          sectionLabel: 'Unit 4',
          materialId: 'mat1',
          materialTitle: '七下英语单词表',
          kind: 'WORD',
          words: [
            { entryId: 'e1', word: 'apple', meaning: '苹果' },
            { entryId: 'e2', word: 'banana', meaning: '香蕉' },
          ],
        }),
        search: async () => materialResponse(),
      } as never,
      projection: { projection: async () => { throw new Error('not used') } } as never,
      photo: createFakePhotoDictation(),
    })
    const draft = await dictationPipeline.generate(
      baseInput({ message: { messageId: 'm', text: '听写 unit4', stillStuck: false, imageId: null, audioId: null } }),
    )
    expect(draft.intent).toBe('DICTATION')
    expect(draft.dictationCard?.words).toHaveLength(2)
    expect(draft.dictationCard?.sectionId).toBe('sec1')
    expect(draft.text).toContain('2 个单词')
    expect(draft.dictationCandidates).toBeUndefined()
  })

  it('多候选：带候选列表不出词表卡片', async () => {
    const dictationPipeline = createTutorPipeline({
      classifier,
      generator,
      retrieval: { search: async () => searchResponse() } as never,
      materials: {
        dictationCandidates: async () => ({
          query: 'unit4',
          kind: 'WORD',
          candidates: [
            { materialId: 'mat1', materialTitle: '七上英语', sectionId: 'sec1', sectionLabel: 'Unit 4', entryCount: 10, confirmedAt: '2026-11-09T00:00:00Z' },
            { materialId: 'mat2', materialTitle: '七下英语', sectionId: 'sec2', sectionLabel: 'Unit 4', entryCount: 12, confirmedAt: '2026-11-10T00:00:00Z' },
          ],
        }),
        dictationWordlist: async () => { throw new Error('多候选不应取词表') },
        search: async () => materialResponse(),
      } as never,
      projection: { projection: async () => { throw new Error('not used') } } as never,
      photo: createFakePhotoDictation(),
    })
    const draft = await dictationPipeline.generate(
      baseInput({ message: { messageId: 'm', text: '听写 unit4', stillStuck: false, imageId: null, audioId: null } }),
    )
    expect(draft.dictationCandidates).toHaveLength(2)
    expect(draft.dictationCard).toBeUndefined()
    expect(draft.text).toContain('哪一份')
  })

  it('口径透传（S14）：说了类型按类型取证，没说走混排，候选带 kind', async () => {
    const candidateCalls: Array<string | undefined> = []
    const wordlistCalls: Array<string | undefined> = []
    const materials = {
      dictationCandidates: async (_childId: string, _section: string, kind?: string) => {
        candidateCalls.push(kind)
        return {
          query: 'unit4',
          kind: kind ?? 'MIXED',
          candidates: [
            { materialId: 'mat1', materialTitle: '七上英语', sectionId: 'sec1', sectionLabel: 'Unit 4', entryCount: 10, confirmedAt: '2026-11-09T00:00:00Z' },
            { materialId: 'mat2', materialTitle: '七下英语', sectionId: 'sec2', sectionLabel: 'Unit 4', entryCount: 12, confirmedAt: '2026-11-10T00:00:00Z' },
          ],
        }
      },
      dictationWordlist: async (_childId: string, _sectionId: string, kind?: string) => {
        wordlistCalls.push(kind)
        return {
          sectionId: 'sec1', sectionLabel: 'Unit 4', materialId: 'mat1', materialTitle: '七上英语',
          kind: kind ?? 'MIXED', words: [],
        }
      },
      search: async () => materialResponse(),
    }
    const dictationPipeline = createTutorPipeline({
      classifier,
      generator: createFakeGenerator(),
      retrieval: { search: async () => searchResponse() } as never,
      materials: materials as never,
      projection: { projection: async () => { throw new Error('not used') } } as never,
      photo: createFakePhotoDictation(),
    })

    // 「听写 unit4 的句子」→ 候选按 SENTENCE 取证，候选卡带同口径 kind
    const sentenceDraft = await dictationPipeline.generate(
      baseInput({ message: { messageId: 'm', text: '听写 unit4 的句子', stillStuck: false, imageId: null, audioId: null } }),
    )
    expect(candidateCalls).toEqual(['SENTENCE'])
    expect(sentenceDraft.dictationCandidates?.[0].kind).toBe('SENTENCE')

    // 「听写 unit4」没说类型 → kind=undefined（混排），候选卡标 MIXED
    const mixedDraft = await dictationPipeline.generate(
      baseInput({ message: { messageId: 'm', text: '听写 unit4', stillStuck: false, imageId: null, audioId: null } }),
    )
    expect(candidateCalls).toEqual(['SENTENCE', undefined])
    expect(mixedDraft.dictationCandidates?.[0].kind).toBe('MIXED')

    // 唯一候选走词表时同样透传：说「词组」→ wordlist 收到 PHRASE
    const phraseMaterials = {
      ...materials,
      dictationCandidates: async (_childId: string, _section: string, kind?: string) => ({
        query: 'unit4',
        kind: kind ?? 'MIXED',
        candidates: [
          { materialId: 'mat1', materialTitle: '七上英语', sectionId: 'sec1', sectionLabel: 'Unit 4', entryCount: 5, confirmedAt: '2026-11-09T00:00:00Z' },
        ],
      }),
    }
    const phrasePipeline = createTutorPipeline({
      classifier,
      generator: createFakeGenerator(),
      retrieval: { search: async () => searchResponse() } as never,
      materials: phraseMaterials as never,
      projection: { projection: async () => { throw new Error('not used') } } as never,
      photo: createFakePhotoDictation(),
    })
    await phrasePipeline.generate(
      baseInput({ message: { messageId: 'm', text: '听写 unit4 的词组', stillStuck: false, imageId: null, audioId: null } }),
    )
    expect(wordlistCalls).toEqual(['PHRASE'])
  })

  it('没说单元：追问板块名，不调接口', async () => {
    const dictationPipeline = createTutorPipeline({
      classifier,
      generator,
      retrieval: { search: async () => searchResponse() } as never,
      materials: {
        dictationCandidates: async () => { throw new Error('没有板块名不应调候选接口') },
        dictationWordlist: async () => { throw new Error('not used') },
        search: async () => materialResponse(),
      } as never,
      projection: { projection: async () => { throw new Error('not used') } } as never,
      photo: createFakePhotoDictation(),
    })
    const draft = await dictationPipeline.generate(
      baseInput({ message: { messageId: 'm', text: '帮我听写', stillStuck: false, imageId: null, audioId: null } }),
    )
    expect(draft.intent).toBe('DICTATION')
    expect(draft.text).toContain('哪个单元')
    expect(draft.dictationCard).toBeUndefined()
  })
})

describe('词条级听写（S26）', () => {
  const WORDLIST_IMAGE = {
    mimeType: 'image/png',
    base64: Buffer.concat([Buffer.from('png'), Buffer.from(FAKE_WORDLIST_MARKER)]).toString('base64'),
  }
  const MATH_IMAGE = { mimeType: 'image/png', base64: Buffer.from('math-problem').toString('base64') }

  function s26Pipeline(
    materials: Record<string, unknown> = {},
    photo: PhotoDictationPort = createFakePhotoDictation(),
  ) {
    return createTutorPipeline({
      classifier,
      generator: createFakeGenerator(),
      retrieval: { search: async () => searchResponse() } as never,
      materials: {
        dictationCandidates: async () => { throw new Error('词条级不应走板块候选') },
        dictationWordlist: async () => { throw new Error('not used') },
        search: async () => materialResponse(),
        ...materials,
      } as never,
      projection: { projection: async () => { throw new Error('not used') } } as never,
      photo,
    })
  }

  it('拍照听写：出词条确认卡，标明来自照片，不走板块候选', async () => {
    const draft = await s26Pipeline().generate(
      baseInput({ message: { messageId: 'msg_photo', text: '帮我听写这上面的词', stillStuck: false, imageId: 'img1', audioId: null, image: WORDLIST_IMAGE } }),
    )
    expect(draft.intent).toBe('DICTATION')
    expect(draft.dictationWordCard?.source).toBe('PHOTO')
    expect(draft.dictationWordCard?.sectionId).toBe('photo:msg_photo')
    expect(draft.dictationWordCard?.words).toHaveLength(3)
    expect(draft.dictationWordCard?.askFirst).toBeUndefined()
    expect(draft.dictationCard).toBeUndefined()
    expect(draft.text).toContain('3')
  })

  it('点名具体词：按词条取词出卡，不追问单元', async () => {
    const dictationWords = vi.fn(async () => ({
      query: 'responsible',
      kind: 'MIXED' as const,
      words: [
        { entryId: 'e1', materialId: 'm1', materialTitle: '七下英语', sectionId: 's1', sectionLabel: 'Unit 4', word: 'responsible', meaning: '负责的', kind: 'WORD' as const },
      ],
    }))
    const draft = await s26Pipeline({ dictationWords }).generate(
      baseInput({ message: { messageId: 'm', text: '听写 responsible', stillStuck: false, imageId: null, audioId: null } }),
    )
    expect(draft.dictationWordCard?.source).toBe('MATERIAL')
    expect(draft.dictationWordCard?.words[0]?.word).toBe('responsible')
    expect(draft.text).not.toContain('哪个单元')
  })

  it('只发词表照片没说听写：问一句并附确认卡，不自动开始', async () => {
    const draft = await s26Pipeline().generate(
      baseInput({ message: { messageId: 'msg_probe', text: '', stillStuck: false, imageId: 'img1', audioId: null, image: WORDLIST_IMAGE } }),
    )
    expect(draft.dictationWordCard?.askFirst).toBe(true)
    expect(draft.dictationWordCard?.sectionId).toBe('photo:msg_probe')
    expect(draft.text).toContain('要听写这张照片上的词吗')
  })

  it('只发一张不是词表的照片：不问要不要听写，也不出卡', async () => {
    const draft = await s26Pipeline().generate(
      baseInput({ message: { messageId: 'msg_math', text: '', stillStuck: false, imageId: 'img2', audioId: null, image: MATH_IMAGE } }),
    )
    expect(draft.dictationWordCard).toBeUndefined()
    expect(draft.text).not.toContain('要听写这张照片上的词吗')
  })

  it('拍照听写但读图失败：如实说照片暂时读不出来，不说成资料库打不开', async () => {
    const draft = await s26Pipeline({}, {
      extract: async () => {
        throw new Error('模型超时')
      },
    }).generate(
      baseInput({ message: { messageId: 'msg_bad', text: '帮我听写这上面的词', stillStuck: false, imageId: 'img1', audioId: null, image: WORDLIST_IMAGE } }),
    )
    expect(draft.dictationWordCard).toBeUndefined()
    expect(draft.text).toContain('照片')
    expect(draft.text).toContain('读不出来')
    expect(draft.text).not.toContain('资料库')
  })

  it('点名取词但资料库挂了：说资料库打不开，不扯到照片', async () => {
    const draft = await s26Pipeline({
      dictationWords: async () => {
        throw new Error('connect ECONNREFUSED')
      },
    }).generate(
      baseInput({ message: { messageId: 'm', text: '听写 responsible', stillStuck: false, imageId: null, audioId: null, image: null } }),
    )
    expect(draft.dictationWordCard).toBeUndefined()
    expect(draft.text).toContain('资料库')
    expect(draft.text).toContain('打不开')
  })
})

describe('联网查资料（WEB_LOOKUP）', () => {
  const lookupInput = (text: string) => baseInput({ message: { messageId: 'msg_w', text, stillStuck: false, imageId: null, audioId: null } })
  const classified = {
    intent: 'WEB_LOOKUP' as const,
    emotionLevel: 'NONE' as const,
    modelVersion: 'test',
    searchQuery: '良渚古城遗址',
    animationRequested: false,
  }
  const classifierLookup = { classify: async () => classified }
  const sources = [
    { title: '良渚古城遗址', url: 'https://example.com/a', siteName: '国家文物局' },
    { title: '浙江余杭良渚遗址', url: 'https://example.com/b', siteName: '中国考古' },
  ]

  it('查资料轮：生成端收到联网开关，来源与查询词随回应带回', async () => {
    let receivedToggle: boolean | undefined
    const draft = await pipelineWith({
      classifier: classifierLookup,
      generator: {
        generate: async (input) => {
          receivedToggle = input.webLookup
          return {
            text: '按「良渚古城遗址」查到这些。',
            speakable: true,
            modelVersion: 'test',
            webSearch: { status: 'HIT', queries: ['良渚古城遗址'], sources },
          }
        },
      },
    }).generate(lookupInput('帮我查下良褚古城遗址的信息'))

    expect(receivedToggle).toBe(true)
    expect(draft.intent).toBe('WEB_LOOKUP')
    expect(draft.webSources).toEqual({ query: '良渚古城遗址', sources })
    // 查资料不是解题：不带「看完整解法」语义
    expect(draft.solutionRequested).toBeUndefined()
    expect(draft.turnTrace.evidence.webSearch).toBe('HIT')
  })

  it('没搜到 / 不可用：状态进决策记录，但不带来源；回应文本由生成端如实说明', async () => {
    for (const status of ['NONE', 'UNAVAILABLE'] as const) {
      const draft = await pipelineWith({
        classifier: classifierLookup,
        generator: {
          generate: async () => ({ text: '如实说明', speakable: true, modelVersion: 'test', webSearch: { status, queries: [], sources: [] } }),
        },
      }).generate(lookupInput('帮我查一下良渚古城遗址的资料'))
      expect(draft.webSources).toBeUndefined()
      expect(draft.turnTrace.evidence.webSearch).toBe(status)
    }
  })

  it('其他意图不开联网：问「是什么」时开关为 false，决策记录留空', async () => {
    let receivedToggle: boolean | undefined
    const draft = await pipelineWith({
      classifier: { classify: async () => ({ ...classified, intent: 'QUESTION', searchQuery: null }) },
      generator: {
        generate: async (input) => {
          receivedToggle = input.webLookup
          return { text: '凭知识回答', speakable: true, modelVersion: 'test' }
        },
      },
    }).generate(lookupInput('良渚古城遗址是什么'))
    expect(receivedToggle).toBe(false)
    expect(draft.turnTrace.evidence.webSearch).toBeNull()
    expect(draft.webSources).toBeUndefined()
  })

  it('回顾自己的错题仍走错题检索，不开联网', async () => {
    let receivedToggle: boolean | undefined
    await pipelineWith({
      classifier: createFakeClassifier(),
      search: async () => searchResponse(),
      generator: {
        generate: async (input) => {
          receivedToggle = input.webLookup
          return { text: 'x', speakable: true, modelVersion: 'test' }
        },
      },
    }).generate(lookupInput('帮我找一下上次做错的那道题'))
    expect(receivedToggle).toBe(false)
  })
})

describe('S35 题面由模型给并经程序校验', () => {
  const CHICKEN = '有鸡兔同笼上有35头下有94足问鸡兔各几盒？'
  const problemTurn = { role: 'CHILD' as const, text: CHICKEN, stillStuck: false }
  const assistantTurn = { role: 'ASSISTANT' as const, text: '好，我一次讲完，跟着每一步看。', stillStuck: false }

  /** 记录送进生成端的那一份输入：要验证「要不要题面」是按轮次决定的。 */
  function recordingGenerator() {
    const inner = createFakeGenerator()
    const seen: { problemTextWanted?: boolean }[] = []
    const generator: GeneratorPort = {
      generate: async (input, onPartial) => {
        seen.push({ problemTextWanted: input.problemTextWanted })
        return inner.generate(input, onPartial)
      },
    }
    return { generator, seen }
  }

  it('「再次用动画给我讲解下」：题面取上一轮那道题，来历记 HISTORY_QUOTE', async () => {
    const { generator: recording } = recordingGenerator()
    const draft = await pipelineWith({ generator: recording }).generate(
      baseInput({
        message: { messageId: 'msg_2', text: '再次用动画给我讲解下', stillStuck: false, imageId: null, audioId: null },
        recentHistory: [problemTurn, assistantTurn, { role: 'CHILD', text: '再次用动画给我讲解下', stillStuck: false }],
      }),
    )
    expect(draft.problemText).toBe(CHICKEN)
    expect(draft.turnTrace.problemSource).toBe('HISTORY_QUOTE')
    expect(draft.solutionRequested).toBe(true)
  })

  it('编造的题面被丢弃：不落题面，留痕 REJECTED，动画只能走正则兜底', async () => {
    const draft = await pipelineWith({}).generate(
      baseInput({
        message: { messageId: 'msg_3', text: `看个动画吧替身记号编题面`, stillStuck: false, imageId: null, audioId: null },
        recentHistory: [problemTurn, assistantTurn],
      }),
    )
    expect(draft.problemText).toBeUndefined()
    expect(draft.turnTrace.problemSource).toBe('REJECTED')
  })

  it('拍图提问：转写落库，来历记 IMAGE_TRANSCRIPT', async () => {
    const draft = await pipelineWith({}).generate(
      baseInput({
        message: {
          messageId: 'msg_4',
          text: '',
          stillStuck: false,
          imageId: 'img_1',
          image: { mimeType: 'image/png', base64: 'AAAA' },
          audioId: null,
        },
      }),
    )
    expect(draft.problemText).toBe(FAKE_IMAGE_TRANSCRIPT)
    expect(draft.turnTrace.problemSource).toBe('IMAGE_TRANSCRIPT')
  })

  it('普通提问不问题面：不加这一项输出，留痕 NONE', async () => {
    const { generator: recording, seen } = recordingGenerator()
    const draft = await pipelineWith({ generator: recording }).generate(
      baseInput({ message: { messageId: 'msg_5', text: '鸡兔同笼是什么意思', stillStuck: false, imageId: null, audioId: null } }),
    )
    expect(seen[0]?.problemTextWanted).toBeFalsy()
    expect(draft.problemText).toBeUndefined()
    expect(draft.turnTrace.problemSource).toBe('NONE')
  })

  it('听写照片不转写：不带图的听写轮不问题面', async () => {
    const { generator: recording, seen } = recordingGenerator()
    await pipelineWith({
      generator: recording,
      classifier: {
        classify: async () => ({ intent: 'DICTATION', emotionLevel: 'NONE', modelVersion: 'test', searchQuery: null, animationRequested: false }),
      },
    }).generate(
      baseInput({
        message: {
          messageId: 'msg_6',
          text: '帮我听写这上面的词',
          stillStuck: false,
          imageId: 'img_2',
          image: { mimeType: 'image/png', base64: 'AAAA' },
          audioId: null,
        },
      }),
    )
    expect(seen[0]?.problemTextWanted).toBeFalsy()
  })
})
