/**
 * 落库行 → 对外形状里动画三个字段的单测（S18 拍板 #13/#17）。
 *
 * 走网关的集成测试只看得到终态（替身不花时间，中间态只持续几十毫秒），
 * 所以「进度只在制作中给」「形状不符就丢」「原因分类只在没做成时给」这些边界在这里钉。
 */
import { describe, expect, it } from 'vitest'
import type { AnimationArtifact, ChatMessage } from '../src/generated/client'
import { asAnimationFailReason, asIntent, parseAnimationProgress, toAnimationCard, toMessageView } from '../src/tutor/tutor-view'

/** 一条刚落库的解法消息；视图不读的字段保持缺省值。 */
function solutionRow(overrides: Partial<ChatMessage> = {}): ChatMessage {
  return {
    messageId: '01MVIEWTEST000000000000000',
    sessionId: 'session',
    childId: 'child',
    role: 'ASSISTANT',
    text: '好，我一次讲完。',
    imageRef: null,
    audioRef: null,
    stillStuck: false,
    emotionLevel: 'NONE',
    intent: 'QUESTION',
    clarificationOptions: null,
    dictationCard: null,
    webSources: null,
    fullSolution: '解法',
    animationRef: null,
    animationState: null,
    animationProgress: null,
    animationFailReason: null,
    speakable: null,
    modelVersion: null,
    replyState: 'COMPLETED',
    replyErrorCode: null,
    replyPartialText: null,
    replyPartialSolution: null,
    claimedAt: null,
    claimOwner: null,
    attemptCount: 0,
    requestKey: null,
    requestHash: null,
    traceId: null,
    createdAt: new Date(),
    ...overrides,
  }
}

describe('动画制作进度怎么交给孩子端（拍板 #17）', () => {
  it('制作中：步骤列表随消息返回', () => {
    const steps = [
      { key: 'SOLVE', status: 'DONE', count: 2 },
      { key: 'WRITE', status: 'RUNNING' },
    ]
    const view = toMessageView(solutionRow({ animationState: 'GENERATING', animationProgress: { steps } }))
    expect(view.animationState).toBe('GENERATING')
    expect(view.animationProgress).toEqual({ steps })
  })

  it('进度形状不符就当没有：步骤码或状态不认识、个数不是正整数、带了别的字段', () => {
    expect(parseAnimationProgress(null)).toBeNull()
    expect(parseAnimationProgress('ACTING')).toBeNull()
    expect(parseAnimationProgress([{ key: 'SOLVE', status: 'DONE' }])).toBeNull()
    // S34 之前的历史行是 { phase } 形状：解析不出步骤列表，按没有进度处理
    expect(parseAnimationProgress({ phase: 'ACTING', step: 2 })).toBeNull()
    expect(parseAnimationProgress({ steps: [] })).toBeNull()
    expect(parseAnimationProgress({ steps: [{ key: 'THINKING', status: 'DONE' }] })).toBeNull()
    expect(parseAnimationProgress({ steps: [{ key: 'SOLVE', status: 'PAUSED' }] })).toBeNull()
    expect(parseAnimationProgress({ steps: [{ key: 'SOLVE', status: 'DONE', count: 0 }] })).toEqual({ steps: [{ key: 'SOLVE', status: 'DONE' }] })
    expect(parseAnimationProgress({ steps: [{ key: 'SOLVE', status: 'DONE', count: 1.5 }] })).toEqual({ steps: [{ key: 'SOLVE', status: 'DONE' }] })
    // 契约里没有的字段（比如谁手滑写进去的模型原话）不带出去
    expect(parseAnimationProgress({ steps: [{ key: 'WRITE', status: 'RUNNING', note: '模型说它想这样写' }] })).toEqual({ steps: [{ key: 'WRITE', status: 'RUNNING' }] })
    const view = toMessageView(solutionRow({ animationState: 'GENERATING', animationProgress: { phase: 'THINKING' } }))
    expect(view.animationProgress).toBeUndefined()
  })

  it('超过 10 分钟标成状态未知后不再报进度', () => {
    const view = toMessageView(
      solutionRow({
        createdAt: new Date(Date.now() - 11 * 60_000),
        animationState: 'GENERATING',
        animationProgress: { steps: [{ key: 'RENDER', status: 'RUNNING' }] },
      }),
    )
    expect(view.animationState).toBe('UNKNOWN')
    expect(view.animationProgress).toBeUndefined()
  })

  it('没做成时步骤表留着，并带上能直接给孩子看的那一句原因（S34）', () => {
    const steps = [
      { key: 'SOLVE', status: 'DONE', count: 2 },
      { key: 'WRITE', status: 'FAILED' },
    ]
    const view = toMessageView(solutionRow({
      animationState: 'UNAVAILABLE',
      animationFailReason: 'ATTEMPTS_EXHAUSTED',
      animationProgress: { steps },
      animationFailDetail: '条件不够，缺兔子的脚数',
    }))
    expect(view.animationState).toBe('UNAVAILABLE')
    expect(view.animationProgress).toEqual({ steps })
    expect(view.animationFailDetail).toBe('条件不够，缺兔子的脚数')
  })

  it('没做成时原因详情为空或非字符串都不带出去', () => {
    const blank = toMessageView(solutionRow({ animationState: 'UNAVAILABLE', animationFailDetail: '   ' }))
    expect(blank.animationFailDetail).toBeUndefined()
    const notString = toMessageView(solutionRow({ animationState: 'UNAVAILABLE', animationFailDetail: 42 as unknown as string }))
    expect(notString.animationFailDetail).toBeUndefined()
  })

  it('出卡后不再带进度（S34 起没做成的消息保留步骤表，两条已经分家）', () => {
    const stale = { steps: [{ key: 'RENDER', status: 'RUNNING' }] }
    const ready = toMessageView(solutionRow({ animationState: 'READY', animationProgress: stale }), null, { title: '卡', model: 'm', url: 'u', stageCount: 1 })
    expect(ready.animationState).toBe('READY')
    expect(ready.animationProgress).toBeUndefined()
  })
})

describe('没做成的原因分类怎么交给孩子端（拍板 #17）', () => {
  it('没做成时带分类', () => {
    const view = toMessageView(solutionRow({ animationState: 'UNAVAILABLE', animationFailReason: 'NOT_SUPPORTED' }))
    expect(view.animationFailReason).toBe('NOT_SUPPORTED')
  })

  it('历史消息和不认识的值当没有分类：前端用通用文案', () => {
    expect(asAnimationFailReason(null)).toBeNull()
    expect(asAnimationFailReason('模型超时了')).toBeNull()
    for (const raw of ['NOT_SUPPORTED', 'PROBLEM_UNCLEAR', 'UNSOLVABLE', 'SOLVE_MISMATCH', 'ATTEMPTS_EXHAUSTED', 'UNAVAILABLE']) {
      expect(asAnimationFailReason(raw)).toBe(raw)
    }
    const legacy = toMessageView(solutionRow({ animationState: 'UNAVAILABLE' }))
    expect(legacy.animationState).toBe('UNAVAILABLE')
    expect(legacy.animationFailReason).toBeUndefined()
  })

  it('还没结束的消息不带原因分类', () => {
    const view = toMessageView(solutionRow({ animationState: 'GENERATING', animationFailReason: 'UNAVAILABLE' }))
    expect(view.animationFailReason).toBeUndefined()
  })
})

describe('动画卡按 kind 取标题和幕数（S23 步 6）', () => {
  /** 一行 READY 的自由页产物：sceneScript 空，标题和幕数在 pageMeta。 */
  function freePageRow(overrides: Partial<AnimationArtifact> = {}): AnimationArtifact {
    return {
      artifactId: '01FPTEST000000000000000000',
      fingerprint: 'fp-test',
      model: 'free-page',
      status: 'READY',
      sceneScript: null,
      ossKey: 'animation/fp-test.html',
      verifyIssues: null,
      modelVersion: 'fake@gen2-v1',
      kind: 'free-page',
      pageSource: '<html></html>',
      pageMeta: { title: '梯形面积公式的由来', stageCount: 3, promptVersion: 'gen2-v1' },
      checkReport: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      ...overrides,
    } as unknown as AnimationArtifact
  }

  it('AC-S23 自由页产物：标题和幕数从 pageMeta 读', () => {
    const card = toAnimationCard(freePageRow(), 'https://storage.test/signed')
    expect(card).toEqual({ title: '梯形面积公式的由来', model: 'free-page', url: 'https://storage.test/signed', stageCount: 3 })
  })

  it('AC-S23 形状不符的 pageMeta 兜底：标题缺省、幕数 0，不崩', () => {
    expect(toAnimationCard(freePageRow({ pageMeta: null }), 'u')).toMatchObject({ title: '动画讲解', stageCount: 0 })
    expect(toAnimationCard(freePageRow({ pageMeta: { title: 42, stageCount: '三' } }), 'u')).toMatchObject({ title: '动画讲解', stageCount: 0 })
  })

  it('AC-S23 scene 产物照旧从脚本快照读（旧卡不受影响）', () => {
    const row = freePageRow({
      kind: 'scene',
      model: 'chicken-rabbit',
      pageSource: null,
      pageMeta: null,
      sceneScript: { meta: { title: '鸡兔同笼 · 动画讲解' }, stages: [{}, {}, {}] } as unknown as AnimationArtifact['sceneScript'],
    })
    expect(toAnimationCard(row, 'u')).toEqual({ title: '鸡兔同笼 · 动画讲解', model: 'chicken-rabbit', url: 'u', stageCount: 3 })
  })
})

describe('联网查资料的来源链接（2026-12-07）', () => {
  it('有来源时回传展示用的三项，摘要不外泄', () => {
    const row = solutionRow({
      intent: 'WEB_LOOKUP',
      webSources: {
        query: '良渚古城遗址',
        sources: [{ title: '良渚古城遗址概况', url: 'https://a.example.com/x', siteName: '示例百科', snippet: '不该外传的摘要' }],
      },
    })
    const view = toMessageView(row)
    expect(view.intent).toBe('WEB_LOOKUP')
    expect(view.webSources).toEqual([{ title: '良渚古城遗址概况', url: 'https://a.example.com/x', siteName: '示例百科' }])
    expect(JSON.stringify(view.webSources)).not.toContain('不该外传')
  })

  it('不是 http(s) 的链接被丢弃；丢完就没有来源，不留空数组', () => {
    const dirty = solutionRow({
      intent: 'WEB_LOOKUP',
      webSources: { query: 'q', sources: [
        { title: 'js 注入', url: 'javascript:alert(1)', siteName: 'x' },
        { title: '相对路径', url: '/local/page', siteName: 'x' },
        { title: '正常', url: 'https://ok.example.com/a', siteName: 'y' },
      ] },
    })
    expect(toMessageView(dirty).webSources).toEqual([{ title: '正常', url: 'https://ok.example.com/a', siteName: 'y' }])
    expect(toMessageView(solutionRow({ webSources: { query: 'q', sources: [{ url: 'ftp://x' }] } })).webSources).toBeUndefined()
  })

  it('形状不对的列当没有来源，不抛错', () => {
    expect(toMessageView(solutionRow({ webSources: '字符串' })).webSources).toBeUndefined()
    expect(toMessageView(solutionRow({ webSources: { query: 'q' } })).webSources).toBeUndefined()
    expect(toMessageView(solutionRow({ webSources: { sources: '不是数组' } })).webSources).toBeUndefined()
  })

  it('WEB_LOOKUP 意图能从库里读出来；旧值与脏值仍归「未标注」', () => {
    expect(asIntent('WEB_LOOKUP')).toBe('WEB_LOOKUP')
    expect(asIntent('什么都不是')).toBeNull()
    expect(asIntent(null)).toBeNull()
  })
})
