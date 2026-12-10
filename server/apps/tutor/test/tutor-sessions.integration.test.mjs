/**
 * S8 A 小步集成验收：会话建立、列表、详情、专注求助同任务复用、幂等与隔离。
 * 走真实网关 + 真实数据库；不验证讲解质量（B 步与 D 步负责）。
 */
import { describe, expect, it } from 'vitest'
import {
  createSession,
  login,
  makeAccount,
  makeAccountWithCredentials,
  makeChild,
  request,
  sendMessage,
  waitForReply,
} from './support.mjs'

const setup = async (prefix = 's8a') => {
  const account = await makeAccountWithCredentials(prefix)
  const childId = await makeChild(account.token, '辅导测试')
  return { ...account, childId }
}

describe('AC-050 解惑普通聊天会话', () => {
  it('创建会话后能在列表与详情里查回', async () => {
    const { token, childId } = await setup()

    const created = await createSession(token, childId, { type: 'GENERAL_CHAT' })
    expect(created.status).toBe(201)
    expect(created.body).toMatchObject({ type: 'GENERAL_CHAT', reused: false })

    // 空会话不进历史（用户拍板口径）：断言列表前先让会话有一条消息
    await sendMessage(token, childId, created.body.sessionId, { text: '这道题怎么算？' })

    const list = await request(`/children/${childId}/tutor/sessions`, { token })
    expect(list.status).toBe(200)
    expect(list.body.items[0]).toMatchObject({ sessionId: created.body.sessionId, type: 'GENERAL_CHAT' })
    expect(list.body.nextCursor).toBeNull()

    const detail = await request(`/children/${childId}/tutor/sessions/${created.body.sessionId}`, { token })
    expect(detail.status).toBe(200)
    expect(detail.body).toMatchObject({ sessionId: created.body.sessionId, childId, status: 'OPEN' })
  })

  it('会话类型无效直接 400，不猜', async () => {
    const { token, childId } = await setup()
    const created = await createSession(token, childId, { type: 'MODE_SWITCH' })
    expect(created.status).toBe(400)
    expect(created.body.type).toBe('TUTOR_SESSION_TYPE_INVALID')
  })

  it('列表按最后消息时间翻页：新会话排在前面', async () => {
    const { token, childId } = await setup()
    const first = await createSession(token, childId, { type: 'GENERAL_CHAT' })
    const second = await createSession(token, childId, { type: 'GENERAL_CHAT' })

    // 两个会话各补一条消息：空会话被列表过滤，不参与翻页断言。
    // 回应落库会 touch lastMessageAt：不等回应终结就翻页，可能把没回应的会话
    // 更新到 cursor 之后，下一页变成空（C 步取证变慢后窗口变大，稳定复现过）。
    await sendMessage(token, childId, first.body.sessionId, { text: '第一句' })
    await sendMessage(token, childId, second.body.sessionId, { text: '第二句' })
    await waitForReply(token, childId, first.body.sessionId)
    await waitForReply(token, childId, second.body.sessionId)

    const pageOne = await request(`/children/${childId}/tutor/sessions?limit=1`, { token })
    expect(pageOne.status).toBe(200)
    expect(pageOne.body.items).toHaveLength(1)
    expect(pageOne.body.nextCursor).toBeTruthy()

    const pageTwo = await request(
      `/children/${childId}/tutor/sessions?limit=1&cursor=${encodeURIComponent(pageOne.body.nextCursor)}`,
      { token },
    )
    expect(pageTwo.status).toBe(200)
    const seen = [pageOne.body.items[0].sessionId, pageTwo.body.items[0].sessionId]
    expect(seen.sort()).toEqual([first.body.sessionId, second.body.sessionId].sort())
  })
})

describe('拍板 #1 专注求助带任务上下文', () => {
  it('缺任务标识或标题都不建会话', async () => {
    const { token, childId } = await setup()

    const noTask = await createSession(token, childId, { type: 'FOCUS_HELP', taskTitle: '口算 20 题' })
    expect(noTask.status).toBe(400)
    expect(noTask.body.type).toBe('TUTOR_TASK_CONTEXT_REQUIRED')

    const noTitle = await createSession(token, childId, { type: 'FOCUS_HELP', taskId: '01J0TASK0000000000000000000' })
    expect(noTitle.status).toBe(400)
    expect(noTitle.body.type).toBe('TUTOR_TASK_CONTEXT_REQUIRED')
  })

  it('同任务复用未关闭会话，任务快照写入会话', async () => {
    const { token, childId } = await setup()
    const taskId = '01J0TASK0000000000000000001'
    const body = { type: 'FOCUS_HELP', taskId, taskTitle: '数学口算 20 题', subject: 'MATH' }

    const first = await createSession(token, childId, body)
    expect(first.status).toBe(201)
    expect(first.body.reused).toBe(false)

    const second = await createSession(token, childId, body)
    expect(second.status).toBe(201)
    expect(second.body.reused).toBe(true)
    expect(second.body.sessionId).toBe(first.body.sessionId)

    // 空会话不进历史：列表断言前补一条消息
    await sendMessage(token, childId, first.body.sessionId, { text: '口算不会做' })

    const detail = await request(`/children/${childId}/tutor/sessions/${first.body.sessionId}`, { token })
    expect(detail.body).toMatchObject({
      type: 'FOCUS_HELP',
      relatedTaskId: taskId,
      taskTitle: '数学口算 20 题',
      subject: 'MATH',
    })
    // 任务快照是建会话时拷贝的展示性信息：标题就是会话标题，列表一眼看出为哪道题卡的
    const list = await request(`/children/${childId}/tutor/sessions`, { token })
    expect(list.body.items[0].title).toBe('数学口算 20 题')
  })

  it('不同任务各自建会话', async () => {
    const { token, childId } = await setup()
    const first = await createSession(token, childId, {
      type: 'FOCUS_HELP', taskId: '01J0TASK0000000000000000002', taskTitle: '口算',
    })
    const second = await createSession(token, childId, {
      type: 'FOCUS_HELP', taskId: '01J0TASK0000000000000000003', taskTitle: '背单词',
    })
    expect(first.body.sessionId).not.toBe(second.body.sessionId)
  })
})

describe('D5 写幂等', () => {
  it('同 key 同参重放返回原会话，不新建', async () => {
    const { token, childId } = await setup()
    const key = `s8-idem-${Date.now()}`

    const first = await createSession(token, childId, { type: 'GENERAL_CHAT' }, key)
    const replay = await createSession(token, childId, { type: 'GENERAL_CHAT' }, key)
    expect(replay.status).toBe(201)
    expect(replay.body.sessionId).toBe(first.body.sessionId)
    expect(replay.body.reused).toBe(true)

    // 空会话不进历史：列表长度断言前补一条消息
    await sendMessage(token, childId, first.body.sessionId, { text: '幂等键下再发一条' })

    const list = await request(`/children/${childId}/tutor/sessions`, { token })
    expect(list.body.items).toHaveLength(1)
  })

  it('同 key 异参 409，不静默覆盖', async () => {
    const { token, childId } = await setup()
    const key = `s8-idem-conflict-${Date.now()}`

    await createSession(token, childId, { type: 'GENERAL_CHAT' }, key)
    const conflict = await createSession(token, childId, { type: 'GENERAL_CHAT', subject: 'MATH' }, key)
    expect(conflict.status).toBe(409)
    expect(conflict.body.type).toBe('TUTOR_IDEMPOTENCY_CONFLICT')
  })
})

describe('AC-017 数据隔离与换机恢复', () => {
  it('别的账号看不到也打不开这个孩子的会话', async () => {
    const owner = await setup()
    const intruderToken = await makeAccount('s8-intruder')
    const intruderChildId = await makeChild(intruderToken, '别人家的孩子')

    const created = await createSession(owner.token, owner.childId, { type: 'GENERAL_CHAT' })

    const wrongChild = await request(`/children/${intruderChildId}/tutor/sessions/${created.body.sessionId}`, {
      token: intruderToken,
    })
    expect(wrongChild.status).toBe(404)

    // 网关先做归属校验：别人的 childId 连不进来
    const wrongParent = await request(`/children/${owner.childId}/tutor/sessions/${created.body.sessionId}`, {
      token: intruderToken,
    })
    expect(wrongParent.status).toBe(403)
  })

  it('换设备重新登录后会话与消息都能查回', async () => {
    const { username, token, childId } = await setup('s8-device')
    const created = await createSession(token, childId, { type: 'GENERAL_CHAT' })
    await request(`/children/${childId}/tutor/sessions/${created.body.sessionId}/messages`, {
      token,
      method: 'POST',
      body: { text: '换机前问的问题' },
    })

    const newToken = await login(username)
    const list = await request(`/children/${childId}/tutor/sessions`, { token: newToken })
    expect(list.status).toBe(200)
    expect(list.body.items.map((item) => item.sessionId)).toContain(created.body.sessionId)

    const messages = await request(`/children/${childId}/tutor/sessions/${created.body.sessionId}/messages`, {
      token: newToken,
    })
    expect(messages.status).toBe(200)
    expect(messages.body.items[0].text).toBe('换机前问的问题')
  })
})
