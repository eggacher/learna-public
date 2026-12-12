/**
 * 讲解动画集成验收（fake 档，走真实 gateway 链路）。
 *
 * S34 起动画只走自由页一道，这里验的是链路层面的纪律：解法先到、卡后补、
 * 同题全网一份、普通提问不触发、旧版空画布不再出卡、客户端能力准入；
 * 以及 S34 的制作步骤表与没做成的原因——道报的步骤和给孩子看的那句话，要真的落到库、带到孩子端。
 * 动画内容质量不在集成里验（自由页道有自己的单测）。
 */
import { describe, expect, it } from 'vitest'
import { FAKE_PAGE_MISMATCH_MARK, FAKE_SOLVE_MISMATCH_MARK, FAKE_UNSOLVABLE_MARK } from '../src/animation/freepage/fake-marks.js'
import { freePageFingerprint } from '../src/animation/freepage/freepage-lane.js'
import { FAKE_FABRICATED_PROBLEM_MARK, FAKE_IMAGE_TRANSCRIPT, FAKE_MISSING_PROBLEM_MARK } from '../src/tutor/pipeline/providers/fake-generator.js'
import {
  createSession,
  gateway,
  listMessages,
  makeAccount,
  makeChild,
  request,
  sendMessage,
  tutorDb,
  uploadImage,
  waitForReply,
} from './support.mjs'

const AUTO_TEXT = '小明有 8 颗糖，分给同学后还剩 3 颗，分出去了几颗？'

const setup = async (nickname) => {
  const token = await makeAccount('s18')
  const childId = await makeChild(token, nickname)
  const session = await createSession(token, childId, { type: 'GENERAL_CHAT' })
  return { token, childId, sessionId: session.body.sessionId }
}

/** 真实交互序（拍板 #2）：先发题面，回应后点「还是不会」（固定载荷不带正文）。 */
const askThenStillStuck = async ({ token, childId, sessionId }, problemText) => {
  const sent = await sendMessage(token, childId, sessionId, { text: problemText })
  expect(sent.status).toBe(201)
  await waitForReply(token, childId, sessionId)
  const stuck = await sendMessage(token, childId, sessionId, { stillStuck: true })
  expect(stuck.status).toBe(201)
}

/** 轮询到回应落库且动画进入终态：出卡（READY）或明确不可用（UNAVAILABLE）；超时返回最后一条回应供断言。 */
const waitForAnimationOutcome = async (token, childId, sessionId, timeoutMs = 30_000) => {
  const startedAt = Date.now()
  for (;;) {
    const page = await listMessages(token, childId, sessionId)
    const lastReply = page.body.items.filter((item) => item.role === 'ASSISTANT').at(-1)
    if (lastReply?.animationCard || lastReply?.animationState === 'UNAVAILABLE') return lastReply
    if (Date.now() - startedAt > timeoutMs) return lastReply
    await new Promise((resolve) => setTimeout(resolve, 300))
  }
}

/** 多轮会话里等「刚发的这一条」的回应出卡：只看最后一条回应，避免被前面已有的卡满足。 */
const waitForLatestCard = async (token, childId, sessionId, timeoutMs = 30_000) => {
  const startedAt = Date.now()
  for (;;) {
    const page = (await listMessages(token, childId, sessionId, '', { 'x-learna-animation-capability': 'native-main-frame-v1' })).body
    const lastReply = page.items.filter((item) => item.role === 'ASSISTANT').at(-1)
    if (page.replyStatus === null && lastReply?.animationCard) return { page, card: lastReply.animationCard, reply: lastReply }
    if (Date.now() - startedAt > timeoutMs) return { page, card: null, reply: lastReply }
    await new Promise((resolve) => setTimeout(resolve, 300))
  }
}

describe('S34 动画只走自由页（门禁档 allowlist + 替身，走真实 gateway 链路）', () => {
  it('普通提问不触发动画：回应完整但永远无卡', async () => {
    const { token, childId, sessionId } = await setup('动画不触发')

    await sendMessage(token, childId, sessionId, { text: AUTO_TEXT })
    const reply = await waitForReply(token, childId, sessionId)
    expect(reply.items.some((item) => item.animationCard)).toBe(false)

    // 严格口径：这孩子的回应消息没有 animationRef（普通提问不该触发）
    const messageRows = await tutorDb.chatMessage.findMany({
      where: { sessionId, role: 'ASSISTANT' },
      select: { animationRef: true },
    })
    expect(messageRows.every((row) => row.animationRef === null)).toBe(true)
  })

})

describe('S23 自由页道接管与出卡（门禁档 allowlist + 替身，走真实 gateway 链路）', () => {
  // 逆推题：S34 起动画只走自由页道，这一道由替身道按脚本作答。
  // 专属题面：别的用例不用它，同题复用断言不会被门禁库里的历史产物干扰。
  const STAMP_TEXT = '小明有一些邮票，给了同学 5 张之后还剩 12 张，原来有多少张？请用动画讲讲思路'

  const fetchHtml = async (url) => {
    const response = await fetch(url)
    return { status: response.status, html: await response.text() }
  }

  it('AC-S23 解法先到，自由页卡后补，标题幕数来自 pageMeta，卡是可信外壳', async () => {
    const session = await setup('自由页出卡')

    await askThenStillStuck(session, STAMP_TEXT)

    // 解法先达：回应不等动画
    const reply = await waitForReply(session.token, session.childId, session.sessionId)
    const solutionReply = reply.items.filter((item) => item.role === 'ASSISTANT').at(-1)
    expect(solutionReply.fullSolution).toBeTruthy()

    // 卡后补在同一条消息：标题/幕数来自替身页面的 pageMeta
    const { page, card, reply: finalReply } = await waitForLatestCard(session.token, session.childId, session.sessionId, 60_000)
    expect(card).toBeTruthy()
    expect(card.model).toBe('free-page')
    expect(card.title).toBe('邮票数量变化')
    expect(card.stageCount).toBe(3)
    const attached = page.items.find((item) => item.messageId === finalReply.messageId)
    expect(attached.fullSolution).toBeTruthy()
    // 收尾清干净：出卡的消息不残留制作进度
    expect(attached.animationProgress).toBeUndefined()
    expect(attached.animationState).toBe('READY')

    // 卡是可信外壳：沙箱内嵌框 + learna-page:* 握手 + 超时兜底都在（验收 9 的服务端部分）
    const { status, html } = await fetchHtml(card.url)
    expect(status).toBe(200)
    expect(html).toContain('sandbox="allow-scripts"')
    expect(html).toContain('learna-page:ready')
    expect(html).toContain('learna-page:caption')
  })

  it('旧版 READY 空画布不会继续显示为动画卡', async () => {
    const { token, childId, sessionId } = await setup('旧版空画布')
    await askThenStillStuck({ token, childId, sessionId }, STAMP_TEXT)
    const { reply: solution } = await waitForLatestCard(token, childId, sessionId, 60_000)
    expect(solution.animationCard).toBeTruthy()
    const timestamp = Date.now()
    const emptyArtifact = await tutorDb.animationArtifact.create({
      data: {
        artifactId: `blank-${timestamp}`,
        fingerprint: `blank-fingerprint-${timestamp}`,
        model: 'auto',
        sceneScript: { meta: { title: '旧空卡' }, figures: [], stages: [] },
        ossKey: 'animation/old-blank.html',
        status: 'READY',
      },
    })
    await tutorDb.chatMessage.update({ where: { messageId: solution.messageId }, data: { animationRef: emptyArtifact.artifactId } })
    const page = await listMessages(token, childId, sessionId)
    expect(page.body.items.find((item) => item.messageId === solution.messageId)?.animationCard).toBeUndefined()
  })

  it('AC-S23 客户端安全准入：旧设备不获自由页卡，新设备可读取同一条历史消息', async () => {
    const session = await setup('自由页客户端准入')
    await askThenStillStuck(session, STAMP_TEXT)
    const { card, reply } = await waitForLatestCard(session.token, session.childId, session.sessionId, 60_000)
    expect(card).toBeTruthy()

    const endpoint = `/children/${session.childId}/tutor/sessions/${session.sessionId}/messages`
    const oldPage = await request(endpoint, { token: session.token })
    const oldReply = oldPage.body.items.find((item) => item.messageId === reply.messageId)
    expect(oldReply.fullSolution).toBeTruthy()
    expect(oldReply.animationCard).toBeUndefined()
    expect(oldReply.animationState).toBe('UNAVAILABLE')

    const newPage = await request(endpoint, {
      token: session.token,
      headers: { 'x-learna-animation-capability': 'native-main-frame-v1' },
    })
    const newReply = newPage.body.items.find((item) => item.messageId === reply.messageId)
    expect(newReply.animationCard?.model).toBe('free-page')
    expect(newReply.animationCard?.url).toContain('sig=')

    // 避免共享缓存将支持设备的签名地址复用给旧设备。
    const cacheResponse = await fetch(`${gateway}/api/v1${endpoint}`, {
      headers: {
        authorization: `Bearer ${session.token}`,
        'x-learna-animation-capability': 'native-main-frame-v1',
      },
    })
    expect(cacheResponse.headers.get('cache-control')).toContain('no-store')
    expect(cacheResponse.headers.get('vary')?.toLowerCase()).toContain('x-learna-animation-capability')

    const invalidPage = await request(endpoint, {
      token: session.token,
      headers: { 'x-learna-animation-capability': 'native-main-frame-v2' },
    })
    expect(invalidPage.body.items.find((item) => item.messageId === reply.messageId).animationCard).toBeUndefined()

    // 上滑历史和自动轮询都要按发起请求的设备判断，不能沿用生成时的设备身份。
    const before = '?beforeMessageId=7ZZZZZZZZZZZZZZZZZZZZZZZZZ'
    const oldHistory = await request(endpoint + before, { token: session.token })
    const newHistory = await request(endpoint + before, {
      token: session.token,
      headers: { 'x-learna-animation-capability': 'native-main-frame-v1' },
    })
    expect(oldHistory.body.items.find((item) => item.messageId === reply.messageId).animationCard).toBeUndefined()
    expect(newHistory.body.items.find((item) => item.messageId === reply.messageId).animationCard?.model).toBe('free-page')

    // 能力标识不能绕过原有的账号归属校验。
    const otherToken = await makeAccount('s23cap')
    const otherAccount = await request(endpoint, {
      token: otherToken,
      headers: { 'x-learna-animation-capability': 'native-main-frame-v1' },
    })
    expect(otherAccount.status).toBe(403)
  })

  it('AC-S23 同题复用：第二个孩子再问，指纹命中不重生成，产物表只有一行', async () => {
    const first = await setup('自由页复用甲')
    await askThenStillStuck(first, STAMP_TEXT)
    const firstCard = await waitForLatestCard(first.token, first.childId, first.sessionId, 60_000)
    expect(firstCard.card).toBeTruthy()

    const second = await setup('自由页复用乙')
    await askThenStillStuck(second, STAMP_TEXT)
    const secondCard = await waitForLatestCard(second.token, second.childId, second.sessionId, 60_000)
    expect(secondCard.card).toBeTruthy()
    expect(secondCard.card.model).toBe('free-page')

    // 两个孩子的卡指向同一份产物：同题全网一份
    expect(secondCard.card.url.split('?')[0]).toBe(firstCard.card.url.split('?')[0])
    const rows = await tutorDb.animationArtifact.findMany({ where: { model: 'free-page', status: 'READY' } })
    const sameFingerprint = rows.filter((row) => firstCard.card.url.includes(row.ossKey))
    expect(sameFingerprint).toHaveLength(1)
    expect(sameFingerprint[0].kind).toBe('free-page')
    // 检查报告随产物落库（验收 3 的产物表侧）
    expect(sameFingerprint[0].checkReport).toBeTruthy()
    expect(sameFingerprint[0].pageSource).toBeTruthy()
  })
})

describe('S34 制作步骤与没做成的原因（拍板 #2/#3，走真实 gateway 链路）', () => {
  /** 邮票题加上替身记号：题面独一份，不会撞上别的用例留下的产物；记号决定替身演哪条失败路径。 */
  const markedText = (mark) => `小明有一些邮票，给了同学 5 张之后还剩 12 张，原来有多少张？请用动画讲讲思路${mark}`

  /** 普通提问只引导、不触发动画：拿到一条可以随意改动画状态的回应消息。 */
  const setupWithPlainReply = async (nickname) => {
    const session = await setup(nickname)
    await sendMessage(session.token, session.childId, session.sessionId, { text: '什么是通分？' })
    const reply = await waitForReply(session.token, session.childId, session.sessionId)
    const assistant = reply.items.filter((item) => item.role === 'ASSISTANT').at(-1)
    return { ...session, replyId: assistant.messageId }
  }

  /** 受控造数：直接把一条回应置成指定的动画状态，再看视图怎么把它交给孩子端。 */
  const setAnimation = async (session, data) => {
    await tutorDb.chatMessage.update({ where: { messageId: session.replyId }, data })
    return (await listMessages(session.token, session.childId, session.sessionId)).body.items.find((item) => item.messageId === session.replyId)
  }

  it('S34 验收 2 > 题目算不出：不出动画，步骤表停在解题，带上模型给的原因，文字解法仍在', async () => {
    const session = await setup('动画算不出')
    await askThenStillStuck(session, markedText(FAKE_UNSOLVABLE_MARK))

    const failed = await waitForAnimationOutcome(session.token, session.childId, session.sessionId)
    expect(failed?.animationCard).toBeUndefined()
    expect(failed?.animationState).toBe('UNAVAILABLE')
    expect(failed?.animationFailReason).toBe('UNSOLVABLE')
    // 给孩子看的那句话由道单独传：真实链路上要能一路落到消息上。
    expect(failed?.animationFailDetail).toBe('这道题缺条件，算不出结果')
    expect(failed?.animationProgress).toEqual({ steps: [{ key: 'SOLVE', status: 'FAILED' }] })
    expect(failed?.fullSolution).toBeTruthy()
  })

  it('S34 验收 3 > 两次解题都核对不过：显示「没能算对」，不带孩子端原因详情，文字解法仍在', async () => {
    const session = await setup('动画没能算对')
    await askThenStillStuck(session, markedText(FAKE_SOLVE_MISMATCH_MARK))

    const failed = await waitForAnimationOutcome(session.token, session.childId, session.sessionId)
    expect(failed?.animationCard).toBeUndefined()
    expect(failed?.animationState).toBe('UNAVAILABLE')
    expect(failed?.animationFailReason).toBe('SOLVE_MISMATCH')
    expect(failed?.animationFailDetail).toBeUndefined()
    expect(failed?.animationProgress).toEqual({ steps: [{ key: 'SOLVE', status: 'FAILED' }] })
    expect(failed?.fullSolution).toBeTruthy()
  })

  it('S34 页面结论两次都对不上：四步留到最后一步打 ×，只给分类文案', async () => {
    const session = await setup('动画结论对不上')
    await askThenStillStuck(session, markedText(FAKE_PAGE_MISMATCH_MARK))

    const failed = await waitForAnimationOutcome(session.token, session.childId, session.sessionId)
    expect(failed?.animationCard).toBeUndefined()
    expect(failed?.animationState).toBe('UNAVAILABLE')
    expect(failed?.animationFailReason).toBe('ATTEMPTS_EXHAUSTED')
    expect(failed?.animationFailDetail).toBeUndefined()
    // 步骤表只有步骤码、状态和个数：解出几个结果、跑通几幕，没有答案数值。
    expect(failed?.animationProgress).toEqual({
      steps: [
        { key: 'SOLVE', status: 'DONE', count: 1 },
        { key: 'WRITE', status: 'DONE' },
        { key: 'RENDER', status: 'DONE', count: 3 },
        { key: 'CHECK', status: 'FAILED' },
      ],
    })
  })

  it('S34 明说要看动画（拍板 #15）但替身按旋钮放弃：首轮就给解法，动画如实不可用，不带步骤表', async () => {
    const session = await setup('动画直接放弃')
    // 题面含门禁旋钮关键词（韦恩图）：替身道不花调用、不落产物行，还没报任何步骤就放弃
    const sent = await sendMessage(session.token, session.childId, session.sessionId, { text: '用动画讲讲韦恩图' })
    expect(sent.status).toBe(201)

    const failed = await waitForAnimationOutcome(session.token, session.childId, session.sessionId)
    expect(failed?.animationCard).toBeUndefined()
    expect(failed?.animationState).toBe('UNAVAILABLE')
    expect(failed?.animationFailReason).toBe('NOT_SUPPORTED')
    expect(failed?.animationProgress).toBeUndefined()
    expect(failed?.animationFailDetail).toBeUndefined()
    expect(failed?.fullSolution).toBeTruthy()
  })

  it('S34 指回上一题（「用动画帮我讲解以上问题」）：按上一轮题面做动画，不把请求句当题面', async () => {
    const session = await setup('动画指回上一题')
    // 第一轮只发题面（带「算不出」记号，不带动画请求词）：拿到一条完整解法，不触发动画。
    const problem = `小明有一些邮票，给了同学 5 张之后还剩 12 张，原来有多少张？${FAKE_UNSOLVABLE_MARK}`
    const sent = await sendMessage(session.token, session.childId, session.sessionId, { text: problem })
    expect(sent.status).toBe(201)
    const firstReply = await waitForReply(session.token, session.childId, session.sessionId)
    expect(firstReply.items.filter((item) => item.role === 'ASSISTANT').at(-1)?.animationState).toBeUndefined()

    // 第二轮是产线上真实出现的指回说法：入口把它当独立动画句，题面取上一轮那条。
    const reference = await sendMessage(session.token, session.childId, session.sessionId, { text: '用动画帮我讲解以上问题' })
    expect(reference.status).toBe(201)

    const failed = await waitForAnimationOutcome(session.token, session.childId, session.sessionId)
    // 用上一轮的题面（带「算不出」记号）才可能得到这个结果；把请求句当题面会走成另一条路（替身按梯形出卡）。
    expect(failed?.animationState).toBe('UNAVAILABLE')
    expect(failed?.animationFailReason).toBe('UNSOLVABLE')
    expect(failed?.animationFailDetail).toBe('这道题缺条件，算不出结果')
  })

  it('S34 会话里留着旧版请求句正文时，仍按更早那道题做动画', async () => {
    const session = await setup('动画跳过旧请求句')
    const problem = `小明有一些邮票，给了同学 5 张之后还剩 12 张，原来有多少张？${FAKE_UNSOLVABLE_MARK}`
    await sendMessage(session.token, session.childId, session.sessionId, { text: problem })
    const firstReply = await waitForReply(session.token, session.childId, session.sessionId)
    const problemRow = firstReply.items.find((item) => item.role === 'CHILD' && item.text === problem)
    expect(problemRow).toBeTruthy()
    // 旧版本会把请求句存成正文：紧跟在题面之后造一行，模拟产线上已经留下的历史。
    await tutorDb.chatMessage.create({
      data: {
        messageId: `${problemRow.messageId}Z`,
        sessionId: session.sessionId,
        childId: session.childId,
        role: 'CHILD',
        text: '用动画帮我讲解以上问题',
      },
    })

    await sendMessage(session.token, session.childId, session.sessionId, { text: '帮我用动画讲解以上问题' })
    const failed = await waitForAnimationOutcome(session.token, session.childId, session.sessionId)
    // 跳过那条旧请求句、回到真题面，才会按记号判「算不出」。
    expect(failed?.animationState).toBe('UNAVAILABLE')
    expect(failed?.animationFailReason).toBe('UNSOLVABLE')
    expect(failed?.animationFailDetail).toBe('这道题缺条件，算不出结果')
  })

  it('S34 验收 4 > 受控造数：制作中的消息带步骤表，重进会话还是同样的步骤', async () => {
    const session = await setupWithPlainReply('动画步骤在途')
    const steps = [
      { key: 'SOLVE', status: 'DONE', count: 2 },
      { key: 'WRITE', status: 'DONE' },
      { key: 'RENDER', status: 'RUNNING' },
    ]
    const first = await setAnimation(session, { animationState: 'GENERATING', animationProgress: { steps } })
    expect(first).toMatchObject({ animationState: 'GENERATING', animationProgress: { steps } })
    expect(first.animationCard).toBeUndefined()
    const reopened = (await listMessages(session.token, session.childId, session.sessionId)).body.items.find((item) => item.messageId === session.replyId)
    expect(reopened.animationProgress).toEqual({ steps })
  })

  it('受控造数：超过 10 分钟标成状态未知后不再报步骤', async () => {
    const session = await setupWithPlainReply('动画步骤超时')
    const view = await setAnimation(session, {
      createdAt: new Date(Date.now() - 11 * 60_000),
      animationState: 'GENERATING',
      animationProgress: { steps: [{ key: 'RENDER', status: 'RUNNING' }] },
    })
    expect(view.animationState).toBe('UNKNOWN')
    expect(view.animationProgress).toBeUndefined()
  })

  it('受控造数：没做成带分类并保留步骤；S34 之前的 { phase } 行按没有进度回退', async () => {
    const session = await setupWithPlainReply('动画失败原因')
    const failed = await setAnimation(session, {
      animationState: 'UNAVAILABLE',
      animationFailReason: 'ATTEMPTS_EXHAUSTED',
      animationProgress: { steps: [{ key: 'WRITE', status: 'FAILED' }] },
    })
    expect(failed).toMatchObject({
      animationState: 'UNAVAILABLE',
      animationFailReason: 'ATTEMPTS_EXHAUSTED',
      animationProgress: { steps: [{ key: 'WRITE', status: 'FAILED' }] },
    })
    const legacy = await setAnimation(session, { animationFailReason: null, animationProgress: { phase: 'ACTING', step: 2 } })
    expect(legacy.animationState).toBe('UNAVAILABLE')
    expect(legacy.animationFailReason).toBeUndefined()
    expect(legacy.animationProgress).toBeUndefined()
  })
})

describe('S35 题面由模型给出（走真实 gateway 链路）', () => {
  const CHICKEN = '有鸡兔同笼上有35头下有94足问鸡兔各几盒？'

  /** 孩子这一轮落库的题面：后续几轮与动画读的就是这一份。 */
  const childTurnOf = async (session, messageId) => {
    return tutorDb.chatMessage.findUnique({ where: { messageId } })
  }

  /** 这一轮回应上的决策记录（S32 只落在回应消息上）：题面来历从这里看。 */
  const replyTraceOf = async (session, childMessageId) => {
    const reply = await tutorDb.chatMessage.findFirst({
      where: { sessionId: session.sessionId, role: 'ASSISTANT', messageId: { gt: childMessageId } },
      orderBy: { messageId: 'asc' },
      select: { turnTrace: true },
    })
    return reply?.turnTrace
  }

  it('S35 验收 1 > 先发题面再说「再次用动画给我讲解下」：按那道题做动画，题面来自历史摘录', async () => {
    const session = await setup('题面来自历史')
    // 第一轮只发题面（带替身记号，不带动画请求词）：先拿一条完整解法，不触发动画。
    const problem = `小明有一些邮票，给了同学 5 张之后还剩 12 张，原来有多少张？${FAKE_UNSOLVABLE_MARK}`
    await sendMessage(session.token, session.childId, session.sessionId, { text: problem })
    await waitForReply(session.token, session.childId, session.sessionId)

    // 第二轮是产线上真实出现的说法：只有指代，没有题面。
    const sent = await sendMessage(session.token, session.childId, session.sessionId, { text: '再次用动画给我讲解下' })
    expect(sent.status).toBe(201)

    const failed = await waitForAnimationOutcome(session.token, session.childId, session.sessionId)
    // 用第一轮的题面（带「算不出」记号）才会得到这个结果；把「再次」当题面会落到别的分支。
    expect(failed?.animationState).toBe('UNAVAILABLE')
    expect(failed?.animationFailReason).toBe('UNSOLVABLE')
    expect(failed?.animationFailDetail).toBe('这道题缺条件，算不出结果')

    // 题面落在孩子消息上，来历是历史摘录：下一轮不用再猜。
    // 入口把这句话按独立动画句转成固定载荷（正文置空），所以按消息 ID 取，不按正文找。
    const turn = await childTurnOf(session, sent.body.messageId)
    expect(turn?.text).toBe('')
    expect(turn?.stillStuck).toBe(true)
    expect(turn?.problemText).toBe(problem)
    expect((await replyTraceOf(session, sent.body.messageId))?.problemSource).toBe('HISTORY_QUOTE')
  })

  it('S35 验收 3/4 > 模型编造的题面被丢弃：不落库，留痕 REJECTED，动画退回正则兜底', async () => {
    const session = await setup('题面被丢弃')
    const sent = await sendMessage(session.token, session.childId, session.sessionId, {
      text: `看个动画吧${FAKE_FABRICATED_PROBLEM_MARK}`,
    })
    const reply = await waitForReply(session.token, session.childId, session.sessionId)
    expect(reply.items.filter((item) => item.role === 'ASSISTANT').at(-1)?.fullSolution).toBeTruthy()

    const turn = await childTurnOf(session, sent.body.messageId)
    expect(turn?.problemText).toBeNull()
    expect((await replyTraceOf(session, sent.body.messageId))?.problemSource).toBe('REJECTED')
  })

  it.each([
    ['正常摘录', 'HISTORY_QUOTE'],
    ['追问漏填', 'NONE'],
  ])('S35 验收 5/6 > 文字题后拍图，再点「还是不会」按转写出卡（%s）', async (_, source) => {
    const session = await setup('拍图题面')
    const marker = source === 'NONE' ? FAKE_MISSING_PROBLEM_MARK : ''
    await sendMessage(session.token, session.childId, session.sessionId, { text: AUTO_TEXT + marker })
    await waitForReply(session.token, session.childId, session.sessionId)
    const uploaded = await uploadImage(session.token, session.childId)
    expect(uploaded.status).toBe(201)
    // 只发图、不打字：题面只能来自转写。
    const sent = await sendMessage(session.token, session.childId, session.sessionId, { imageId: uploaded.body.imageId })
    await waitForReply(session.token, session.childId, session.sessionId)

    const imageTurn = await childTurnOf(session, sent.body.messageId)
    expect(imageTurn?.problemText).toBe(FAKE_IMAGE_TRANSCRIPT)
    expect((await replyTraceOf(session, sent.body.messageId))?.problemSource).toBe('IMAGE_TRANSCRIPT')

    // 下一轮「还是不会」：历史里那一轮带着转写，动画照它出卡。
    const stuck = await sendMessage(session.token, session.childId, session.sessionId, { stillStuck: true })
    expect(stuck.status).toBe(201)
    const { card } = await waitForLatestCard(session.token, session.childId, session.sessionId)
    expect((await replyTraceOf(session, stuck.body.messageId))?.problemSource).toBe(source)
    // 替身对多种题目会返回相同页面，必须对照产物指纹才能排除误用上一道文字题。
    const artifact = await tutorDb.animationArtifact.findUniqueOrThrow({
      where: { fingerprint: freePageFingerprint('fake', FAKE_IMAGE_TRANSCRIPT) },
    })
    expect(card.url).toContain(artifact.ossKey)
  })
})
