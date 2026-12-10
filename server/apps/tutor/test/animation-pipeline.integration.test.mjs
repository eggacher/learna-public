/**
 * S18 B 小步集成验收（fake 档，走真实 gateway 链路）：
 * 「还是不会」触发动画卡后补、指纹缓存全网一份、解法永不为动画等待。
 *
 * 动画质量不在集成里验（模板/算核/编排器各有单测），这里验：
 * 触发条件、卡片到达时机、缓存命中、普通消息不触发。
 */
import { describe, expect, it } from 'vitest'
import {
  createSession,
  gateway,
  listMessages,
  makeAccount,
  makeChild,
  request,
  sendMessage,
  tutorDb,
  waitForReply,
} from './support.mjs'

const CHICKEN_TEXT = '鸡兔同笼，共有 6 个头，20 只脚，鸡兔各有几只？'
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

/** 轮询到回应消息带上动画卡（READY 后补语义）；超时返回最后一页供断言。 */
const waitForCard = async (token, childId, sessionId, timeoutMs = 30_000) => {
  const startedAt = Date.now()
  let page = null
  for (;;) {
    page = await listMessages(token, childId, sessionId)
    const card = page.body.items.find((item) => item.role === 'ASSISTANT' && item.animationCard)
    if (card) return { page: page.body, card: card.animationCard }
    if (Date.now() - startedAt > timeoutMs) return { page: page.body, card: null }
    await new Promise((resolve) => setTimeout(resolve, 300))
  }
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

describe('S18 动画卡后补（拍板 #13 方案 B）', () => {
  it('还是不会的鸡兔题：解法先落，动画卡后补，卡地址可拉到 HTML', async () => {
    const { token, childId, sessionId } = await setup('动画模板题')

    await askThenStillStuck({ token, childId, sessionId }, CHICKEN_TEXT)

    // 解法先达：「还是不会」的回应（最后一条 ASSISTANT）带完整解法，不等动画
    const reply = await waitForReply(token, childId, sessionId)
    const assistants = reply.items.filter((item) => item.role === 'ASSISTANT')
    const solutionReply = assistants[assistants.length - 1]
    expect(solutionReply.fullSolution).toBeTruthy()
    // 场景 2：引导轮次（第一轮回应）永不出动画卡（拍板 #3）
    expect(assistants[0].animationCard).toBeUndefined()

    const { card } = await waitForCard(token, childId, sessionId)
    expect(card).not.toBeNull()
    expect(card.model).toBe('chicken-rabbit')
    expect(card.title).toContain('鸡兔同笼')
    expect(card.stageCount).toBeGreaterThan(0)
    expect(card.url).toContain('sig=')

    const html = await fetch(card.url)
    expect(html.status).toBe(200)
    const markup = await html.text()
    expect(markup).toContain('<svg')
    // 场景 6：WebView 安全面 = 产物零外链（打样口径，https?:// 不得出现）
    expect(/https?:\/\//.test(markup)).toBe(false)

    // 场景 6：过期可恢复——每次拉消息都现签，exp 应在未来（过期后重拉自然换新地址）
    const repaged = await listMessages(token, childId, sessionId)
    const refreshed = repaged.body.items.find((item) => item.messageId === solutionReply.messageId)
    const expiresAt = Number(refreshed?.animationCard?.url.match(/exp=(\d+)/)?.[1])
    expect(expiresAt * 1000).toBeGreaterThan(Date.now() - 5000)
  })

  it('动画状态随同一条解法返回，失败及过期等待不再一直制作中', async () => {
    const session = await setup('动画等待状态')
    await askThenStillStuck(session, CHICKEN_TEXT)
    const reply = await waitForReply(session.token, session.childId, session.sessionId)
    const solution = reply.items.filter(item => item.role === 'ASSISTANT').at(-1)
    await waitForCard(session.token, session.childId, session.sessionId)
    const readState = async () => (await listMessages(session.token, session.childId, session.sessionId)).body.items
      .find(item => item.messageId === solution.messageId)
    await tutorDb.chatMessage.update({ where: { messageId: solution.messageId }, data: { animationState: 'GENERATING', animationRef: null } })
    expect((await readState()).animationState).toBe('GENERATING')
    await tutorDb.chatMessage.update({ where: { messageId: solution.messageId }, data: { animationState: 'UNAVAILABLE' } })
    expect((await readState()).animationState).toBe('UNAVAILABLE')
    await tutorDb.chatMessage.update({ where: { messageId: solution.messageId }, data: { animationState: 'GENERATING', createdAt: new Date(Date.now() - 11 * 60_000) } })
    expect((await readState()).animationState).toBe('UNKNOWN')
  })

  it('将军饮马原话及明确要求动画：同侧示例文字和动画一致', async () => {
    const session = await setup('将军饮马真机原话')
    const first = await sendMessage(session.token, session.childId, session.sessionId, { text: '你好，给我讲讲将军饮马的问题' })
    expect(first.status).toBe(201)
    await waitForReply(session.token, session.childId, session.sessionId)
    const request = await sendMessage(session.token, session.childId, session.sessionId, { text: '用个动画给我讲讲吧' })
    expect(request.status).toBe(201)
    const { page, card } = await waitForCard(session.token, session.childId, session.sessionId)
    const sent = page.items.find(item => item.messageId === request.body.messageId)
    const solution = page.items.find(item => item.animationCard)
    expect(sent?.stillStuck).toBe(true)
    expect(sent?.text).toBe('')
    expect(card?.model).toBe('general-horse')
    expect(card?.title).toContain('示例')
    expect(solution?.fullSolution).toContain('A、B 都画在河的同一侧')
    expect(solution?.fullSolution).not.toContain('河下方画 B')
  })

  it('明说要看动画（拍板 #15）：首轮直接出示例解法和动画卡，不多一轮引导', async () => {
    const session = await setup('明说看动画')
    const request = '用动画给我讲解下将军饮马问题'
    const sent = await sendMessage(session.token, session.childId, session.sessionId, { text: request })
    expect(sent.status).toBe(201)

    const { page, card } = await waitForCard(session.token, session.childId, session.sessionId)
    const children = page.items.filter((item) => item.role === 'CHILD')
    const assistants = page.items.filter((item) => item.role === 'ASSISTANT')
    // 一轮就到位。带题面的句子入口不改写：原话保留、不算固定载荷，由分档认定它要动画
    expect(children).toHaveLength(1)
    expect(assistants).toHaveLength(1)
    expect(children[0]).toMatchObject({ stillStuck: false, text: request })
    expect(card?.model).toBe('general-horse')
    expect(card?.title).toContain('示例')
    expect(assistants[0].fullSolution).toContain('A、B 都画在河的同一侧')
  })

  it('题面在上一轮，本轮只说「这道题能不能用动画讲解」：沿用上一轮的题出示例卡', async () => {
    const session = await setup('动画指回上一轮')
    await sendMessage(session.token, session.childId, session.sessionId, { text: '你好，给我讲讲将军饮马的问题' })
    await waitForReply(session.token, session.childId, session.sessionId)
    const sent = await sendMessage(session.token, session.childId, session.sessionId, { text: '这道题能不能用动画讲解一下' })
    expect(sent.status).toBe(201)

    const { page, card } = await waitForCard(session.token, session.childId, session.sessionId)
    expect(card?.model).toBe('general-horse')
    expect(card?.title).toContain('示例')
    expect(page.items.find((item) => item.animationCard)?.fullSolution).toContain('A、B 都画在河的同一侧')
  })

  it('题面在前、动画请求词连写在句尾：同样首轮直接出解法和动画卡', async () => {
    const session = await setup('明说看动画题面在前')
    const sent = await sendMessage(session.token, session.childId, session.sessionId, { text: '将军饮马能用动画讲吗' })
    expect(sent.status).toBe(201)

    const { page, card } = await waitForCard(session.token, session.childId, session.sessionId)
    expect(page.items.filter((item) => item.role === 'ASSISTANT')).toHaveLength(1)
    expect(page.items.find((item) => item.role === 'CHILD')).toMatchObject({ stillStuck: false, text: '将军饮马能用动画讲吗' })
    expect(card?.model).toBe('general-horse')
    expect(card?.title).toContain('示例')
  })

  it('照真机对话回放：「我想看动画的解法」沿用上一轮的题面；带「那」的说法当轮出卡', async () => {
    const session = await setup('动画真机对话回放')
    const sendText = async (text) => {
      const sent = await sendMessage(session.token, session.childId, session.sessionId, { text })
      expect(sent.status).toBe(201)
      return sent.body.messageId
    }

    // 第一句只是普通提问：只引导，不触发动画
    await sendText('给我用电话讲解下初一数学裂解问题')
    const guidance = await waitForReply(session.token, session.childId, session.sessionId)
    expect(guidance.items.filter((item) => item.role === 'ASSISTANT').at(-1).animationState).toBeUndefined()

    // 第二句只说要动画：入口转成固定载荷，题面沿用上一轮，出裂项示例卡
    const animationOnly = await sendText('我想看动画的解法')
    const fraction = await waitForLatestCard(session.token, session.childId, session.sessionId)
    expect(fraction.page.items.find((item) => item.messageId === animationOnly)).toMatchObject({ stillStuck: true, text: '' })
    expect(fraction.card?.model).toBe('fraction-telescope')
    expect(fraction.card?.title).toContain('示例')
    expect(fraction.reply.fullSolution).toContain('示例：计算 1/(2×3) + 1/(3×4)')

    // 第三句既带连接词又带题面：入口不改写，分档认定要动画，当轮出将军饮马示例卡
    const withConnector = await sendText('那用动画给我讲解下将军饮马？')
    const horse = await waitForLatestCard(session.token, session.childId, session.sessionId)
    expect(horse.page.items.find((item) => item.messageId === withConnector)).toMatchObject({
      stillStuck: false,
      text: '那用动画给我讲解下将军饮马？',
    })
    expect(horse.card?.model).toBe('general-horse')
    expect(horse.reply.fullSolution).toContain('A、B 都画在河的同一侧')
  })

  it('明说要看动画的具体题：首轮出解法和这道题的动画卡，请求词不进题面', async () => {
    const session = await setup('明说看动画具体题')
    const sent = await sendMessage(session.token, session.childId, session.sessionId, { text: `用动画讲讲${CHICKEN_TEXT}` })
    expect(sent.status).toBe(201)

    const { page, card } = await waitForCard(session.token, session.childId, session.sessionId)
    expect(page.items.filter((item) => item.role === 'ASSISTANT')).toHaveLength(1)
    expect(card?.model).toBe('chicken-rabbit')
    // 动画只认题面：与「发题 → 还是不会」那条路径共用同一份产物
    const rows = await tutorDb.$queryRawUnsafe(
      `SELECT count(*)::int AS n FROM tutor."AnimationArtifact"
       WHERE model = 'chicken-rabbit' AND "sceneScript"->'meta'->>'problemText' = $1`,
      CHICKEN_TEXT,
    )
    expect(rows[0].n).toBe(1)
  })

  it('没有明说动画：首轮只引导；乙档拦截不对应题面的替身卡但保留解法', async () => {
    const session = await setup('未明说动画')
    const specific = '将军饮马：A 距河 3 米，B 距河 4 米，A、B 在河同侧，怎么走最短？'

    await sendMessage(session.token, session.childId, session.sessionId, { text: specific })
    const guidance = await waitForReply(session.token, session.childId, session.sessionId)
    const firstReply = guidance.items.filter((item) => item.role === 'ASSISTANT').at(-1)
    expect(guidance.items.find((item) => item.role === 'CHILD').stillStuck).toBe(false)
    expect(firstReply.fullSolution).toBeUndefined()
    // 场景 2：引导轮次（第一轮回应）永不出动画卡（拍板 #3）
    expect(firstReply.animationCard).toBeUndefined()

    await sendMessage(session.token, session.childId, session.sessionId, { stillStuck: true })
    const solution = await waitForAnimationOutcome(session.token, session.childId, session.sessionId, 60_000)
    // 替身给出的梯形算式含题面外数字；乙档拦卡但保留解法。
    expect(solution.fullSolution).toBeTruthy()
    expect(solution.animationCard).toBeUndefined()
    expect(solution.animationState).toBe('UNAVAILABLE')
  })

  it('分数裂项具体算式：生成有可绘制标签的分幕卡', async () => {
    const { token, childId, sessionId } = await setup('分数裂项动画')
    await askThenStillStuck({ token, childId, sessionId }, '计算 1/(2×3) + 1/(3×4)')
    const { card } = await waitForCard(token, childId, sessionId)
    expect(card?.model).toBe('fraction-telescope')
    expect(card?.stageCount).toBe(4)
    const response = await fetch(card.url)
    expect(response.status).toBe(200)
    const html = await response.text()
    expect(html).toContain('相消后：1/2 − 1/4 = 1/4')
    expect(html).toContain('第一项：1/2 − 1/3')
    const board = html.split('<div id="fraction-board">')[1]?.split('<div class="drag-hint"')[0]
    expect(board).toContain('class="mfrac"')
    expect(board?.match(/class="opposite"/g)).toHaveLength(2)
    expect(html).toContain('data:font/woff2;base64,')
    expect(html).not.toMatch(/https?:\/\/|url\(fonts\//)
  })

  it('真机原话：无原式时文字与动画讲同一个裂项示例', async () => {
    const { token, childId, sessionId } = await setup('文字动画共题')
    await askThenStillStuck({ token, childId, sessionId }, '给我讲讲初一数学分数的裂解')
    const { page, card } = await waitForCard(token, childId, sessionId)
    expect(card?.title).toContain('示例')
    expect(card?.model).toBe('fraction-telescope')
    expect(page.items.find(item => item.animationCard)?.fullSolution).toContain('示例：计算 1/(2×3) + 1/(3×4)')
  })

  it('同题全网一份：第二个孩子再问，产物不重生成', async () => {
    const first = await setup('动画缓存甲')
    await askThenStillStuck(first, CHICKEN_TEXT)
    await waitForCard(first.token, first.childId, first.sessionId)

    const second = await setup('动画缓存乙')
    await askThenStillStuck(second, CHICKEN_TEXT)
    const { card } = await waitForCard(second.token, second.childId, second.sessionId)
    expect(card).not.toBeNull()

    // 指纹内容寻址：同题文本只允许一行产物
    const rows = await tutorDb.$queryRawUnsafe(
      `SELECT fingerprint, count(*)::int AS n FROM tutor."AnimationArtifact"
       WHERE model = 'chicken-rabbit' AND "sceneScript"->'meta'->>'problemText' = $1
       GROUP BY fingerprint`,
      CHICKEN_TEXT,
    )
    expect(rows).toHaveLength(1)
    expect(rows[0].n).toBe(1)
  })

  it('ABANDONED 产物：消息永不出卡（场景 3/7，写库造数）', async () => {
    const { token, childId, sessionId } = await setup('动画弃用')

    await askThenStillStuck({ token, childId, sessionId }, CHICKEN_TEXT)
    const reply = await waitForReply(token, childId, sessionId)
    const assistants = reply.items.filter((item) => item.role === 'ASSISTANT')
    const solutionReply = assistants[assistants.length - 1]
    // 先确认此刻没卡（比如指纹缓存还没就绪），再把消息指到一个 ABANDONED 产物
    const abandoned = await tutorDb.animationArtifact.create({
      data: {
        artifactId: `abandoned-${Date.now()}`,
        fingerprint: `abandoned-fp-${Date.now()}`,
        model: 'chicken-rabbit',
        sceneScript: {},
        ossKey: 'animation/abandoned.html',
        status: 'ABANDONED',
        verifyIssues: ['预算耗尽'],
      },
    })
    await tutorDb.chatMessage.update({
      where: { messageId: solutionReply.messageId },
      data: { animationRef: abandoned.artifactId },
    })
    const repaged = await listMessages(token, childId, sessionId)
    const refreshed = repaged.body.items.find((item) => item.messageId === solutionReply.messageId)
    expect(refreshed?.animationCard).toBeUndefined()
  })

  it('非模板题自动道没有图形时降级：替身算式不对应题面，乙档拦卡但保留解法', async () => {
    const { token, childId, sessionId } = await setup('动画自动道')

    await askThenStillStuck({ token, childId, sessionId }, AUTO_TEXT)
    const reply = await waitForReply(token, childId, sessionId)
    expect(reply.items.filter((item) => item.role === 'ASSISTANT').at(-1).fullSolution).toBeTruthy()
    // 糖果题不含梯形替身的数字，不能让占位卡冒充题目答案。
    const solution = await waitForAnimationOutcome(token, childId, sessionId, 60_000)
    expect(solution.animationCard).toBeUndefined()
    expect(solution.animationState).toBe('UNAVAILABLE')
  })

  it('旧版 READY 空画布不会继续显示为动画卡', async () => {
    const { token, childId, sessionId } = await setup('旧版空画布')
    await askThenStillStuck({ token, childId, sessionId }, CHICKEN_TEXT)
    const reply = await waitForReply(token, childId, sessionId)
    const solution = reply.items.filter((item) => item.role === 'ASSISTANT').at(-1)
    await waitForCard(token, childId, sessionId)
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

  it('AC-S23 多轮追问缺少数值：梯放弃后乙档不出卡，解法仍可见', async () => {
    const { token, childId, sessionId } = await setup('动画多轮追问')
    for (const text of ['给我讲讲初一的裂解项法', '不是，是分数的那个裂解', '用视频来讲解把']) {
      const sent = await sendMessage(token, childId, sessionId, { text })
      expect(sent.status).toBe(201)
      await waitForReply(token, childId, sessionId)
    }
    const stuck = await sendMessage(token, childId, sessionId, { stillStuck: true })
    expect(stuck.status).toBe(201)
    const reply = await waitForReply(token, childId, sessionId)
    const solutionReply = reply.items.filter((item) => item.role === 'ASSISTANT').at(-1)
    expect(solutionReply.fullSolution).toBeTruthy()

    // 原话没有数值，固定梯形替身无法通过题面数字检查。
    const outcome = await waitForAnimationOutcome(token, childId, sessionId)
    expect(outcome.animationCard).toBeUndefined()
    expect(outcome.animationState).toBe('UNAVAILABLE')
  })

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

describe('S18 通用道（兜底梯最后一梯；门禁栈里开着开关、走替身）', () => {
  const PAPER_TEXT = '用动画讲讲这张纸：横10厘米竖2厘米，剪一刀后能拼成横5竖4的长方形吗？'
  const CIRCLE_TEXT = '给我用动画讲解下，圆面积的推理过程'
  const fetchHtml = async (url) => {
    const response = await fetch(url)
    return { status: response.status, html: await response.text() }
  }

  it('矩形剪拼的原话：模板都不命中也能出卡，卡片页挂的是剪拼插件', async () => {
    const session = await setup('通用道剪拼')
    const sent = await sendMessage(session.token, session.childId, session.sessionId, { text: PAPER_TEXT })
    expect(sent.status).toBe(201)
    const { card } = await waitForCard(session.token, session.childId, session.sessionId)
    expect(card?.model).toBe('general-pieces')
    expect(card?.title).toBe('剪拼 · 动画讲解')
    const { status, html } = await fetchHtml(card.url)
    expect(status).toBe(200)
    expect(html).toContain('/* plugin: general-pieces */')
    expect(html).toContain('剪 1 刀，得到 2 块')
  })

  it('圆面积的原话：出分块重排卡，结论幕讲的是 πr²', async () => {
    const session = await setup('通用道分块')
    const sent = await sendMessage(session.token, session.childId, session.sessionId, { text: CIRCLE_TEXT })
    expect(sent.status).toBe(201)
    const { card } = await waitForCard(session.token, session.childId, session.sessionId)
    expect(card?.model).toBe('general-wedges')
    expect(card?.title).toBe('圆面积 · 动画讲解')
    const { status, html } = await fetchHtml(card.url)
    expect(status).toBe(200)
    expect(html).toContain('/* plugin: general-wedges */')
    expect(html).toContain('πr²')
  })

  it('同一段文字第二个孩子再问：直接复用产物，不重生成', async () => {
    // 指纹按题面文字算：这段文字别的用例不用，门禁库里留下的其他产物不会混进来。
    const cacheText = '用动画讲讲这张纸：横12厘米竖2厘米，剪一刀后能拼成横6竖4的长方形吗？'
    const first = await setup('通用道缓存甲')
    await sendMessage(first.token, first.childId, first.sessionId, { text: cacheText })
    await waitForCard(first.token, first.childId, first.sessionId)
    const second = await setup('通用道缓存乙')
    await sendMessage(second.token, second.childId, second.sessionId, { text: cacheText })
    const { card } = await waitForCard(second.token, second.childId, second.sessionId)
    expect(card?.model).toBe('general-pieces')
    const rows = await tutorDb.$queryRawUnsafe(
      `SELECT fingerprint, count(*)::int AS n FROM tutor."AnimationArtifact"
       WHERE model = 'general-pieces' AND "sceneScript"->'meta'->>'problemText' LIKE '%横12厘米竖2厘米%'
       GROUP BY fingerprint`,
    )
    expect(rows).toHaveLength(1)
    expect(rows[0].n).toBe(1)
  })

  it('点了「还是不会」（本轮没有正文）：沿用上一轮的题出卡', async () => {
    const session = await setup('通用道还是不会')
    await sendMessage(session.token, session.childId, session.sessionId, { text: '横10厘米竖2厘米的纸，剪一刀后能拼成横5竖4的长方形吗？' })
    await waitForReply(session.token, session.childId, session.sessionId)
    await sendMessage(session.token, session.childId, session.sessionId, { stillStuck: true })
    const { card } = await waitForCard(session.token, session.childId, session.sessionId)
    expect(card?.model).toBe('general-pieces')
  })

  it('AC-S23 概念题无数值算式：通用道放弃后乙档不出卡', async () => {
    const session = await setup('通用道做不成')
    const sent = await sendMessage(session.token, session.childId, session.sessionId, { text: '用动画讲讲什么是互质数' })
    expect(sent.status).toBe(201)
    const reply = await waitForAnimationOutcome(session.token, session.childId, session.sessionId, 60_000)
    // 概念题没有可复算数值，梯形替身也不能通过数字来源检查。
    expect(reply?.animationCard).toBeUndefined()
    expect(reply?.animationState).toBe('UNAVAILABLE')
  })

  it('AC-S23 自由页道也做不成（替身旋钮）：如实不可用，归类 NOT_SUPPORTED', async () => {
    const session = await setup('自由页做不成')
    // 题面含门禁旋钮关键词（韦恩图）：梯放弃后自由页道按旋钮演一道做不成的题
    const sent = await sendMessage(session.token, session.childId, session.sessionId, {
      text: '用动画讲讲韦恩图',
    })
    expect(sent.status).toBe(201)
    const reply = await waitForAnimationOutcome(session.token, session.childId, session.sessionId)
    expect(reply?.animationCard).toBeUndefined()
    expect(reply?.animationState).toBe('UNAVAILABLE')
    expect(reply?.animationFailReason).toBe('NOT_SUPPORTED')
  })
})

describe('S18 制作进度与没做成的原因（拍板 #17）', () => {
  /** 替身读得出、算核拼得成的一张新纸：题面文字是这段文字独一份的，不会撞上别的用例留下的产物。 */
  const FRESH_PAPER_TEXT = '用动画讲讲这张纸：横18厘米竖2厘米，只剪一刀，能拼成横9竖4的长方形吗？'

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

  /** 轮询到回应开始制作且带上进度；超时返回最后一条回应供断言。 */
  const waitForProgress = async (session, timeoutMs = 15_000) => {
    const startedAt = Date.now()
    for (;;) {
      const reply = (await listMessages(session.token, session.childId, session.sessionId)).body.items.filter((item) => item.role === 'ASSISTANT').at(-1)
      if (reply?.animationState === 'GENERATING' && reply.animationProgress) return reply
      if (Date.now() - startedAt > timeoutMs) return reply
      await new Promise((resolve) => setTimeout(resolve, 200))
    }
  }

  /**
   * 把产物表锁在共享模式（不挡读，只挡写）：动画报完「看题」、要去认领产物时就会停在这里，
   * 中间态被固定住，才看得到 worker 真的把进度写了库、之后又怎么收尾。调用方用完必须放锁。
   */
  const holdArtifactWrites = async () => {
    let locked
    const acquired = new Promise((resolve) => { locked = resolve })
    let unlocked
    const released = new Promise((resolve) => { unlocked = resolve })
    const held = tutorDb.$transaction(
      async (tx) => {
        await tx.$executeRawUnsafe('LOCK TABLE tutor."AnimationArtifact" IN SHARE MODE')
        locked()
        await released
      },
      { maxWait: 10_000, timeout: 40_000 },
    )
    await acquired
    return async () => {
      unlocked()
      await held
    }
  }

  it('真实流程：制作中报的进度落了库，动画收尾后清干净', async () => {
    const session = await setup('动画进度落库')
    const release = await holdArtifactWrites()
    try {
      await sendMessage(session.token, session.childId, session.sessionId, { text: FRESH_PAPER_TEXT })
      const inFlight = await waitForProgress(session)
      expect(inFlight?.animationState).toBe('GENERATING')
      expect(inFlight?.animationProgress).toEqual({ phase: 'READING' })
      expect(inFlight?.animationCard).toBeUndefined()
    } finally {
      await release()
    }
    const settled = await waitForAnimationOutcome(session.token, session.childId, session.sessionId)
    expect(['READY', 'UNAVAILABLE']).toContain(settled?.animationState)
    expect(settled?.animationProgress).toBeUndefined()
  })

  it('出卡的消息上没有残留的进度和原因分类', async () => {
    const session = await setup('动画进度收尾')
    await sendMessage(session.token, session.childId, session.sessionId, { text: FRESH_PAPER_TEXT })
    const { page, card } = await waitForCard(session.token, session.childId, session.sessionId)
    expect(card?.model).toBe('general-pieces')
    const reply = page.items.find((item) => item.animationCard)
    expect(reply).toMatchObject({ animationState: 'READY' })
    expect(reply.animationProgress).toBeUndefined()
    expect(reply.animationFailReason).toBeUndefined()
  })

  it('受控造数：制作中的消息带进度，重进会话重新拉还是同一步', async () => {
    const session = await setupWithPlainReply('动画进度在途')
    const first = await setAnimation(session, { animationState: 'GENERATING', animationProgress: { phase: 'ACTING', step: 2 } })
    expect(first).toMatchObject({ animationState: 'GENERATING', animationProgress: { phase: 'ACTING', step: 2 } })
    expect(first.animationCard).toBeUndefined()
    const reopened = (await listMessages(session.token, session.childId, session.sessionId)).body.items.find((item) => item.messageId === session.replyId)
    expect(reopened.animationProgress).toEqual({ phase: 'ACTING', step: 2 })
  })

  it('受控造数：超过 10 分钟标成状态未知后不再报进度', async () => {
    const session = await setupWithPlainReply('动画进度超时')
    const view = await setAnimation(session, {
      createdAt: new Date(Date.now() - 11 * 60_000),
      animationState: 'GENERATING',
      animationProgress: { phase: 'ACTING', step: 3 },
    })
    expect(view.animationState).toBe('UNKNOWN')
    expect(view.animationProgress).toBeUndefined()
  })

  it('受控造数：没做成带原因分类；历史消息没有分类时只给状态', async () => {
    const session = await setupWithPlainReply('动画失败原因')
    const failed = await setAnimation(session, { animationState: 'UNAVAILABLE', animationFailReason: 'ATTEMPTS_EXHAUSTED', animationProgress: null })
    expect(failed).toMatchObject({ animationState: 'UNAVAILABLE', animationFailReason: 'ATTEMPTS_EXHAUSTED' })
    expect(failed.animationProgress).toBeUndefined()
    const legacy = await setAnimation(session, { animationFailReason: null })
    expect(legacy.animationState).toBe('UNAVAILABLE')
    expect(legacy.animationFailReason).toBeUndefined()
  })
})

describe('S23 自由页道接管与出卡（门禁档 allowlist + 替身，走真实 gateway 链路）', () => {
  // 兜底梯（模板/planner/自动道/通用道替身）都不做的逆推题：梯放弃后由自由页道接管。
  // 专属题面：别的用例不用它，同题复用断言不会被门禁库里的历史产物干扰。
  const STAMP_TEXT = '小明有一些邮票，给了同学 5 张之后还剩 12 张，原来有多少张？请用动画讲讲思路'

  const fetchHtml = async (url) => {
    const response = await fetch(url)
    return { status: response.status, html: await response.text() }
  }

  it('AC-S23 梯放弃后接管：解法先到，自由页卡后补，标题幕数来自 pageMeta，卡是可信外壳', async () => {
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
