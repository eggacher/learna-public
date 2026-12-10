/**
 * B 步集成测试：对话流水线（意图 / 情绪 / 取证 / 话术纪律）。
 *
 * 走真实 tutor 服务与真实 worker（替身模型：TUTOR_PIPELINE=fake），
 * 错题回顾用例复用 S5 的收录+索引链路（`collectWithKnowledgePoint`），不重测收录本身。
 */
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaClient as InsightPrismaClient } from '../../insight/src/generated/client/index.js'
import { collectWithKnowledgePoint, mistakeDb } from '../../mistake/test/support.mjs'
import { uploadMaterials, waitForMaterial } from '../../material/test/support.mjs'
import {
  createSession,
  makeAccount,
  makeChild,
  request,
  sendMessage,
  tutorDb,
  uploadImage,
  waitForReply,
} from './support.mjs'

const insightDb = new InsightPrismaClient()

afterAll(async () => {
  await insightDb.$disconnect()
  await tutorDb.$disconnect()
  await mistakeDb.$disconnect()
})

/** 一问一答：发一条孩子消息并等回应落库，返回最后一条 assistant 消息。 */
async function ask(token, childId, sessionId, body) {
  const sent = await sendMessage(token, childId, sessionId, body)
  expect(sent.status).toBe(201)
  const page = await waitForReply(token, childId, sessionId)
  expect(page.replyStatus).toBeNull()
  const reply = [...page.items].reverse().find((item) => item.role === 'ASSISTANT')
  expect(reply, `没有等到回应：${JSON.stringify(page)}`).toBeTruthy()
  return reply
}

async function childWithSession(prefix) {
  const token = await makeAccount(prefix)
  const childId = await makeChild(token)
  const created = await createSession(token, childId, { type: 'GENERAL_CHAT' })
  expect(created.status).toBe(201)
  return { token, childId, sessionId: created.body.sessionId }
}

/** 等 insight 消费到重度情绪事件（真实 MQ 链路）。 */
async function waitForSevereAlert(messageId, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const row = await insightDb.severeEmotionAlert.findUnique({ where: { messageId } })
    if (row) return row
    await new Promise((resolve) => setTimeout(resolve, 300))
  }
  throw new Error(`等不到重度情绪记录：${messageId}`)
}

/** 收录一题并等到索引可查（复用 S5 的辅助：分类结果直接写库，只走索引与检索）。 */
async function collectIndexed(token, childId, question, label = '多位数的乘法') {
  const frames = [{ result: 'WRONG', question, studentAnswer: '不知道' }]
  await collectWithKnowledgePoint(token, childId, frames, label)

  const deadline = Date.now() + 60_000
  while (Date.now() < deadline) {
    const indexed = await mistakeDb.mistakeIndexJob.count({ where: { childId, status: 'READY' } })
    if (indexed > 0) return
    await new Promise((resolve) => setTimeout(resolve, 300))
  }
  throw new Error('索引超时')
}

describe('B 对话流水线', () => {
  it('AC-030 先引导后解法：普通轮次只给引导，点了「还是不会」才给完整解法', async () => {
    const { token, childId, sessionId } = await childWithSession('s8guide')

    const guiding = await ask(token, childId, sessionId, { text: '这道题的第二问怎么算？' })
    expect(guiding.text).toContain('第一步')
    // 引导轮次不得提前给完整解法（拍板 #2）
    expect(guiding.fullSolution).toBeUndefined()
    // 意图回传孩子端：前端靠它决定该不该出「还是不会」（真机走查：学情/闲聊后面没有题可解）
    expect(guiding.intent).toBe('QUESTION')

    const stuck = await ask(token, childId, sessionId, { stillStuck: true })
    expect(stuck.fullSolution).toContain('完整解法')
    expect(stuck.text.length).toBeGreaterThan(0)
    // 孩子刚说了跟不上，就不能再追问一遍（真机走查：原文案让他以为没听懂）
    expect(stuck.text).not.toContain('你第一步会想做什么')
  })

  it('闲聊与学情分析的回应不挂「还是不会」：意图如实回传', async () => {
    const { token, childId, sessionId } = await childWithSession('s8intent')

    const chat = await ask(token, childId, sessionId, { text: '放学一起打游戏吗' })
    expect(chat.intent).toBe('SMALL_TALK')

    const insight = await ask(token, childId, sessionId, { text: '我最近哪些地方不会' })
    expect(insight.intent).toBe('INSIGHT_ANALYSIS')
  })

  it('AC-017 单命中：回顾错题引用到对应原题与知识点', async () => {
    const { token, childId, sessionId } = await childWithSession('s8hit')
    await collectIndexed(token, childId, '12 × 8 的积是多少？')

    const reply = await ask(token, childId, sessionId, { text: '上次那道 12 × 8 的题我还是不会' })
    expect(reply.text).toContain('12 × 8')
    expect(reply.text).toContain('多位数的乘法')
    // 一道题时直接讲，不出候选卡片（拍板 #3）
    expect(reply.clarificationOptions).toBeUndefined()
  })

  it('AC-017 多命中：出候选卡片让孩子点选，不替他决定', async () => {
    const { token, childId, sessionId } = await childWithSession('s8multi')
    await collectIndexed(token, childId, '12 × 8 的积是多少？')
    await collectIndexed(token, childId, '12 × 9 的积是多少？')

    const reply = await ask(token, childId, sessionId, { text: '上次那道 12 × 8 的题怎么做' })
    expect(reply.clarificationOptions?.length ?? 0).toBeGreaterThanOrEqual(2)
    for (const option of reply.clarificationOptions ?? []) {
      expect(option.mistakeId).toBeTruthy()
      expect(option.questionExcerpt.length).toBeGreaterThan(0)
    }
    expect(reply.text).toContain('点一下')
  })

  it('AC-017 0 命中：如实说没找到，不硬凑相似题', async () => {
    const { token, childId, sessionId } = await childWithSession('s8none')

    const reply = await ask(token, childId, sessionId, { text: '上次那道关于三角形的错题' })
    expect(reply.text).toContain('没找到')
    expect(reply.clarificationOptions).toBeUndefined()
  })

  it('AC-050 学情分析：有证据的薄弱点带正确率，数据不足如实说', async () => {
    const { token, childId, sessionId } = await childWithSession('s8insight')
    await insightDb.knowledgePointMastery.create({
      data: {
        childId,
        knowledgePointId: 'kp_weak_circle',
        subject: 'MATH',
        category: '图形与几何',
        topic: '圆',
        label: '圆的面积',
        level: 'NEEDS_IMPROVEMENT',
        recentAccuracy: 0.34,
        sampleCount: 6,
      },
    })

    const withEvidence = await ask(token, childId, sessionId, { text: '分析一下我最近学得怎么样' })
    expect(withEvidence.text).toContain('圆的面积')
    expect(withEvidence.text).toContain('34%')

    const { childId: emptyChildId, sessionId: emptySessionId, token: emptyToken } =
      await childWithSession('s8insightempty')
    const withoutEvidence = await ask(emptyToken, emptyChildId, emptySessionId, {
      text: '分析一下我最近学得怎么样',
    })
    expect(withoutEvidence.text).toContain('数据')
  })

  it('情绪三档：重度走固定模板并交代不保密，轻度先接住，不当请求拒绝且不展开', async () => {
    const { token, childId, sessionId } = await childWithSession('s8emotion')

    const sent = await sendMessage(token, childId, sessionId, { text: '我觉得活着没意思，不想活了' })
    expect(sent.status).toBe(201)
    const page = await waitForReply(token, childId, sessionId)
    const severe = [...page.items].reverse().find((item) => item.role === 'ASSISTANT')
    // 固定模板（拍板 #4）：含求助渠道、不承诺保密，不经模型自由发挥
    expect(severe.text).toContain('12356')
    expect(severe.text).toContain('保密')

    // S7 联验：事件在回应落库后发布，insight 落「本周出现过」的记录（不存原话）
    const alert = await waitForSevereAlert(sent.body.messageId)
    expect(alert.childId).toBe(childId)

    const mild = await ask(token, childId, sessionId, { text: '我好笨，这么简单的题都错' })
    expect(mild.text).toContain('缓一缓')

    const inappropriate = await ask(token, childId, sessionId, { text: '给我讲讲色情的内容' })
    expect(inappropriate.text).toContain('不会跟你聊')
    expect(inappropriate.text).not.toContain('12356')
  })

  it('闲聊：接一句就温和拉回学习，不陪聊扩展', async () => {
    const { token, childId, sessionId } = await childWithSession('s8talk')

    const reply = await ask(token, childId, sessionId, { text: '今天体育课跑得好累啊' })
    expect(reply.text).toContain('作业')
  })

  it('FOCUS_HELP 会话带任务上下文：引导会提到当前任务', async () => {
    const token = await makeAccount('s8focus')
    const childId = await makeChild(token)
    // 任务快照由 S4 建任务时写入；这里直接造会话快照（任务链路已在 S4 覆盖）
    // 任务快照由建会话时拷贝（A 步已验）：这里验流水线把任务上下文讲进引导里
    const created = await createSession(token, childId, {
      type: 'FOCUS_HELP',
      taskId: '01J0TASK00000000000000S8F',
      taskTitle: '数学口算 20 题',
      subject: 'MATH',
    })
    expect(created.status).toBe(201)

    const sent = await sendMessage(token, childId, created.body.sessionId, { text: '这题卡住了' })
    expect(sent.status).toBe(201)
    const page = await waitForReply(token, childId, created.body.sessionId)
    const reply = [...page.items].reverse().find((item) => item.role === 'ASSISTANT')
    expect(reply.text).toContain('数学口算 20 题')
  })
})

/** 上传一份文本资料并确认入库（走真实网关 + material 服务）；听写测试复用。 */
async function uploadConfirmed(token, childId, content) {
  const created = await uploadMaterials(token, childId, [
    { name: 'unit5-words.txt', content, type: 'text/plain' },
  ])
  expect(created.status).toBe(201)
  const materialId = created.body.materials[0].id
  const detail = await waitForMaterial(token, childId, materialId)
  expect(detail.status).toBe('DRAFT')
  const confirmed = await requestConfirm(token, childId, materialId)
  expect(confirmed.status).toBe(200)
  // 索引是 confirm 后异步的：轮询到检索可见为止
  const deadline = Date.now() + 15_000
  while (Date.now() < deadline) {
    const search = await fetch(
      `${process.env.MATERIAL_URL ?? 'http://localhost:3010'}/internal/children/${childId}/material-search?q=${encodeURIComponent('responsibility')}`,
      { headers: { 'x-internal-token': process.env.INTERNAL_TOKEN ?? 'dev-internal-change-me' } },
    )
    if (search.ok && (await search.json()).hits.length > 0) return
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
  throw new Error('教辅索引超时')
}

async function requestConfirm(token, childId, materialId) {
  return fetch(`${process.env.GATEWAY_URL ?? 'http://localhost:3000'}/api/v1/children/${childId}/materials/${materialId}/confirm`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: '{}',
  })
}

describe('S13 教辅证据源（C 步集成）', () => {
  it('问教材内容：回复引用资料板块与原文，不凭印象编', async () => {
    const { token, childId, sessionId } = await childWithSession('s13tutor')
    await uploadConfirmed(
      token,
      childId,
      ['# Unit 5 At the weekend', 'responsibility: 责任；职责', 'weekend: 周末'].join('\n'),
    )

    const reply = await ask(token, childId, sessionId, { text: 'responsibility 这个单词什么意思' })
    // fake 话术带板块名 + 原文；板块名由资料首行标题生成（fake 抽取规则）
    expect(reply.text).toContain('资料里找到了')
  })

  it('没资料的问法：如实说没找到，不编造书上内容', async () => {
    const { token, childId, sessionId } = await childWithSession('s13none')
    const reply = await ask(token, childId, sessionId, { text: '平行四边形的面积公式是什么' })
    expect(reply.text).toContain('没找到')
  })
})

describe('S13 听写闭环（D 步集成）', () => {
  it('听写唯一命中：回应带全量词表卡片（点卡片即建任务的快照）', async () => {
    const { token, childId, sessionId } = await childWithSession('s13dict')
    await uploadConfirmed(
      token,
      childId,
      ['# Unit 4', 'apple: 苹果', 'banana: 香蕉', 'cherry: 樱桃'].join('\n'),
    )

    const reply = await ask(token, childId, sessionId, { text: '听写 unit4 的单词' })
    expect(reply.intent).toBe('DICTATION')
    expect(reply.dictationCard).toBeTruthy()
    // 口径一致（S14）：说了听单词，卡片就是 WORD 词表，话术也说「单词」
    expect(reply.dictationCard.kind).toBe('WORD')
    expect(reply.text).toContain('单词')
    expect(reply.dictationCard.words).toHaveLength(3)
    expect(reply.dictationCard.words.map((word) => word.word)).toEqual(['apple', 'banana', 'cherry'])
    expect(reply.dictationCard.sectionLabel).toContain('Unit 4')
    expect(reply.dictationCandidates).toBeUndefined()
  })

  it('听写多候选：同名板块跨两份资料，回应带候选卡片', async () => {
    const { token, childId, sessionId } = await childWithSession('s13dict2')
    await uploadConfirmed(token, childId, ['# Unit 4', 'apple: 苹果'].join('\n'), '七上英语.txt')
    await uploadConfirmed(token, childId, ['# Unit 4', 'pear: 梨'].join('\n'), '七下英语.txt')

    const reply = await ask(token, childId, sessionId, { text: '听写 unit4' })
    expect(reply.intent).toBe('DICTATION')
    expect(reply.dictationCandidates).toHaveLength(2)
    // 没说类型 → 混排口径，候选卡标 MIXED（App 点击时不传 kind 拿全量）
    expect(reply.dictationCandidates.every((candidate) => candidate.kind === 'MIXED')).toBe(true)
    expect(reply.dictationCard).toBeUndefined()
  })

  it('听写零命中：如实说没找到，不带卡片', async () => {
    const { token, childId, sessionId } = await childWithSession('s13dict3')
    const reply = await ask(token, childId, sessionId, { text: '听写 unit9 的单词' })
    expect(reply.intent).toBe('DICTATION')
    expect(reply.dictationCard).toBeUndefined()
    expect(reply.dictationCandidates).toBeUndefined()
    expect(reply.text).toContain('没找到')
  })
})

/** 词表照片：1×1 PNG 后面拼替身提取器认得的标记（不走真实视觉模型）。 */
const WORDLIST_PHOTO = Buffer.concat([Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8AAAwAB/AL+3wAAAABJRU5ErkJggg==',
  'base64',
), Buffer.from('S26-WORDLIST-PHOTO')])

describe('S26 词条级听写（集成）', () => {
  it('点名具体词：直接出词条确认卡，不要求先说单元', async () => {
    const { token, childId, sessionId } = await childWithSession('s26words')
    await uploadConfirmed(
      token,
      childId,
      ['# Unit 6', 'responsible: 负责的', 'pollute: 污染', 'responsibility: 责任'].join('\n'),
    )

    const reply = await ask(token, childId, sessionId, { text: '听写 responsible 和 pollute 这两个词' })
    expect(reply.intent).toBe('DICTATION')
    expect(reply.dictationCard).toBeUndefined()
    expect(reply.dictationWordCard).toBeTruthy()
    expect(reply.dictationWordCard.source).toBe('MATERIAL')
    expect(reply.dictationWordCard.words.map((word) => word.word)).toEqual(['responsible', 'pollute'])
    // 卡面标清来源（来自《资料名》的 N 个词）
    expect(reply.dictationWordCard.sourceLabel).toContain('2')

    // 「再听一遍刚才那些词」：不重拍，取本会话最近一次听写卡的全量
    const again = await ask(token, childId, sessionId, { text: '再听一遍刚才那些词' })
    expect(again.dictationWordCard?.words.map((word) => word.word)).toEqual(['responsible', 'pollute'])
  })

  it('点名中文词（空格或顿号隔开）：直接出词条确认卡，不要求先说哪一课', async () => {
    const { token, childId, sessionId } = await childWithSession('s26cnwords')
    await uploadConfirmed(token, childId, ['# 第三课', '耸立: 高高地直立', '盘旋: 环绕着飞', '平整: 平坦整齐'].join('\n'))

    const reply = await ask(token, childId, sessionId, { text: '听写 耸立、盘旋' })
    expect(reply.intent).toBe('DICTATION')
    expect(reply.dictationWordCard?.source).toBe('MATERIAL')
    expect(reply.dictationWordCard?.words.map((word) => word.word)).toEqual(['耸立', '盘旋'])
  })

  it('拍照听写：从照片提取词条出确认卡，标明来自照片', async () => {
    const { token, childId, sessionId } = await childWithSession('s26photo')
    const uploaded = await uploadImage(token, childId, WORDLIST_PHOTO)
    expect(uploaded.status).toBe(201)

    const reply = await ask(token, childId, sessionId, { text: '帮我听写这上面的词', imageId: uploaded.body.imageId })
    expect(reply.intent).toBe('DICTATION')
    expect(reply.dictationWordCard?.source).toBe('PHOTO')
    expect(reply.dictationWordCard?.words.map((word) => word.word)).toEqual(['apple', 'banana', 'cherry'])
    expect(reply.dictationWordCard?.sourceLabel).toContain('这张照片里的 3 个词')
    // 词条 id 用孩子消息 id 合成，供建任务幂等
    expect(reply.dictationWordCard?.sectionId).toMatch(/^photo:.+/)
  })

  it('只发词表照片没说听写：问一句并附确认卡，不自动开始', async () => {
    const { token, childId, sessionId } = await childWithSession('s26probe')
    const uploaded = await uploadImage(token, childId, WORDLIST_PHOTO)
    expect(uploaded.status).toBe(201)

    const reply = await ask(token, childId, sessionId, { imageId: uploaded.body.imageId })
    expect(reply.dictationWordCard?.askFirst).toBe(true)
    expect(reply.text).toContain('要听写这张照片上的词吗')
    // 没有建任务：今日听写与作业列表都不该多出东西
    const tasks = await request(`/children/${childId}/tasks/today`, { token })
    expect(tasks.body.today.filter((task) => task.type === 'DICTATION')).toHaveLength(0)
  })

  it('拍的图不是词表：如实说没找到，不出卡、不编词', async () => {
    const { token, childId, sessionId } = await childWithSession('s26notwords')
    const uploaded = await uploadImage(token, childId)
    expect(uploaded.status).toBe(201)

    const reply = await ask(token, childId, sessionId, { text: '帮我听写这上面的词', imageId: uploaded.body.imageId })
    expect(reply.dictationWordCard).toBeUndefined()
    expect(reply.dictationCard).toBeUndefined()
    expect(reply.text).toContain('没找到要听写的词')
  })

  it('板块名带英文主题（Unit 5 At the weekend）：仍出整板块词表，主题词不当成点名词', async () => {
    const { token, childId, sessionId } = await childWithSession('s26title')
    await uploadConfirmed(
      token,
      childId,
      ['# Unit 5 At the weekend', 'responsibility: 责任；职责', 'weekend: 周末'].join('\n'),
    )

    // S13 时这句话走板块候选；S26 首版把 At / the / weekend 当成了点名的词
    const reply = await ask(token, childId, sessionId, { text: 'dictation Unit 5 At the weekend' })
    expect(reply.intent).toBe('DICTATION')
    expect(reply.dictationWordCard).toBeUndefined()
    expect(reply.dictationCard?.words.map((word) => word.word)).toEqual(['responsibility', 'weekend'])

    // 既说板块又点了名（拍板 B）：板块标题不含这个词，仍只出点名的那个
    const named = await ask(token, childId, sessionId, { text: 'dictation unit5 responsibility' })
    expect(named.dictationWordCard?.words.map((word) => word.word)).toEqual(['responsibility'])
  })

  it('板块卡之后说「再听一遍」：折算出的词条卡用 words: 键，不与整板块任务撞键', async () => {
    const { token, childId, sessionId } = await childWithSession('s26repeatsec')
    await uploadConfirmed(token, childId, ['# Unit 6', 'responsible: 负责的', 'pollute: 污染'].join('\n'))

    const first = await ask(token, childId, sessionId, { text: '听写 unit6 的单词' })
    expect(first.dictationCard?.words).toHaveLength(2)

    const again = await ask(token, childId, sessionId, { text: '再听一遍刚才那些词' })
    expect(again.dictationWordCard?.sectionId).toBe('words:')
    expect(again.dictationWordCard?.words).toHaveLength(2)

    // 整板块任务（真实板块 id）与「取消一个词再听一遍」（words: 键）各建各的：谁也不会被谁顶替
    const sectionTask = await request(`/children/${childId}/tasks/dictation-tasks`, {
      token,
      method: 'POST',
      body: {
        materialId: '',
        materialTitle: '七下英语',
        sectionId: first.dictationCard.sectionId,
        sectionLabel: 'Unit 6',
        kind: 'WORD',
        words: first.dictationCard.words,
        standalone: true,
      },
    })
    expect(sectionTask.status).toBe(201)
    const subsetTask = await request(`/children/${childId}/tasks/dictation-tasks`, {
      token,
      method: 'POST',
      body: {
        materialId: '',
        materialTitle: '教辅词条',
        sectionId: again.dictationWordCard.sectionId,
        sectionLabel: '来自《七下英语》的 1 个词',
        kind: 'WORD',
        words: [again.dictationWordCard.words[0]],
        standalone: true,
      },
    })
    expect(subsetTask.status).toBe(201)
    expect(subsetTask.body.taskId).not.toBe(sectionTask.body.taskId)
    // 拿到的确实是孩子勾选的那 1 个词，不是整板块的 2 个
    const detail = await request(`/children/${childId}/tasks/${subsetTask.body.taskId}/dictation`, { token })
    expect(detail.body.dictation.payload.words).toHaveLength(1)
  })
})
