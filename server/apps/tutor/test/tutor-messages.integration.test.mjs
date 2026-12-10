/**
 * S8 A 小步集成验收：消息收发、回应轮询、幂等、图片/录音引用、失败重试与隔离。
 * 讲解质量不在这里验（B/D 步），这里只验「链路正确、失败不伪装成正常回应」。
 */
import { describe, expect, it } from 'vitest'
import { randomUUID } from 'node:crypto'
import {
  createSession,
  gateway,
  listMessages,
  makeAccount,
  makeChild,
  request,
  sendMessage,
  tutorDb,
  uploadAudio,
  uploadImage,
  waitForReply,
} from './support.mjs'

const setup = async () => {
  const token = await makeAccount('s8m')
  const childId = await makeChild(token, '辅导消息测试')
  const session = await createSession(token, childId, { type: 'GENERAL_CHAT' })
  return { token, childId, sessionId: session.body.sessionId }
}

describe('拍板 #12 消息与异步回应', () => {
  it('发文字后轮询到回应落库，标题摘要取首条孩子消息', async () => {
    const { token, childId, sessionId } = await setup()

    const sent = await sendMessage(token, childId, sessionId, { text: '这道题的第二问怎么算？' })
    expect(sent.status).toBe(201)
    expect(sent.body.replyStatus).toBe('PROCESSING')

    const page = await waitForReply(token, childId, sessionId)
    expect(page.replyStatus).toBeNull()
    const roles = page.items.map((item) => item.role)
    expect(roles).toEqual(['CHILD', 'ASSISTANT'])
    expect(page.items[0].text).toBe('这道题的第二问怎么算？')
    expect(page.items[1].text.length).toBeGreaterThan(0)

    const list = await request(`/children/${childId}/tutor/sessions`, { token })
    expect(list.body.items[0].title).toContain('这道题的第二问')
  })

  it('空消息被拒：既没文字也没图', async () => {
    const { token, childId, sessionId } = await setup()
    const sent = await sendMessage(token, childId, sessionId, {})
    expect(sent.status).toBe(400)
    expect(sent.body.type).toBe('TUTOR_MESSAGE_INVALID')
  })

  it('消息分页：默认给最新一页，再按 previousCursor 上滑取更早', async () => {
    const { token, childId, sessionId } = await setup()
    await sendMessage(token, childId, sessionId, { text: '第一问' })
    await waitForReply(token, childId, sessionId)

    // 进对话要先看到眼前这句，而不是会话开头那句
    const latest = await listMessages(token, childId, sessionId, '?limit=1')
    expect(latest.body.items).toHaveLength(1)
    expect(latest.body.items[0].role).toBe('ASSISTANT')
    expect(latest.body.nextCursor).toBeNull()
    expect(latest.body.previousCursor).toBeTruthy()

    const earlier = await listMessages(
      token,
      childId,
      sessionId,
      `?limit=1&beforeMessageId=${encodeURIComponent(latest.body.previousCursor)}`,
    )
    expect(earlier.body.items[0].role).toBe('CHILD')
    expect(earlier.body.previousCursor).toBeNull()
  })

  it('消息分页：afterMessageId 只取更新的消息', async () => {
    const { token, childId, sessionId } = await setup()
    const first = await sendMessage(token, childId, sessionId, { text: '第一问' })
    await waitForReply(token, childId, sessionId)

    const newer = await listMessages(
      token,
      childId,
      sessionId,
      `?afterMessageId=${encodeURIComponent(first.body.messageId)}`,
    )
    expect(newer.body.items).toHaveLength(1)
    expect(newer.body.items[0].role).toBe('ASSISTANT')
    expect(newer.body.nextCursor).toBeNull()

    // 一次补到多条时必须按时间正序：轮询是直接 append 到列表尾的，
    // 倒序会让回应排到孩子消息上面（真机走查踩到过）。
    // 比 messageId 而不比角色序列：『回应-孩子-回应』回文对两种顺序都成立，验不出倒序
    await sendMessage(token, childId, sessionId, { text: '第二问' })
    const page = await waitForReply(token, childId, sessionId)
    const afterFirst = await listMessages(
      token,
      childId,
      sessionId,
      `?afterMessageId=${encodeURIComponent(first.body.messageId)}`,
    )
    const expected = page.items.map((item) => item.messageId)
    const expectedAfterFirst = expected.slice(expected.indexOf(newer.body.items[0].messageId))
    expect(afterFirst.body.items.map((item) => item.messageId)).toEqual(expectedAfterFirst)

    // 前后游标同时给是自相矛盾的请求，宁可报错也不猜
    const both = await listMessages(
      token,
      childId,
      sessionId,
      `?afterMessageId=${encodeURIComponent(first.body.messageId)}&beforeMessageId=${encodeURIComponent(first.body.messageId)}`,
    )
    expect(both.status).toBe(400)
    expect(both.body.type).toBe('TUTOR_MESSAGE_CURSOR_CONFLICT')
  })

  it('发送幂等：同 key 重放只有一条孩子消息', async () => {
    const { token, childId, sessionId } = await setup()
    const key = `s8-msg-${randomUUID()}`

    const first = await sendMessage(token, childId, sessionId, { text: '重试不该发两遍' }, key)
    const replay = await sendMessage(token, childId, sessionId, { text: '重试不该发两遍' }, key)
    expect(replay.status).toBe(201)
    expect(replay.body.messageId).toBe(first.body.messageId)

    const page = await waitForReply(token, childId, sessionId)
    expect(page.items.filter((item) => item.role === 'CHILD')).toHaveLength(1)
  })

  it('发送幂等冲突：同 key 异参 409', async () => {
    const { token, childId, sessionId } = await setup()
    const key = `s8-msg-conflict-${randomUUID()}`

    await sendMessage(token, childId, sessionId, { text: '第一句' }, key)
    const conflict = await sendMessage(token, childId, sessionId, { text: '换了一句' }, key)
    expect(conflict.status).toBe(409)
    expect(conflict.body.type).toBe('TUTOR_IDEMPOTENCY_CONFLICT')
  })
})

describe('拍板 #2 「还是不会」触发完整解法', () => {
  it('stillStuck 是固定载荷，回应带完整解法与可朗读标记', async () => {
    const { token, childId, sessionId } = await setup()
    await sendMessage(token, childId, sessionId, { text: '这题我不会' })
    await waitForReply(token, childId, sessionId)

    const stuck = await sendMessage(token, childId, sessionId, { stillStuck: true })
    expect(stuck.status).toBe(201)

    const page = await waitForReply(token, childId, sessionId)
    const childStuck = page.items.filter((item) => item.role === 'CHILD').at(-1)
    expect(childStuck.stillStuck).toBe(true)
    const reply = page.items.filter((item) => item.role === 'ASSISTANT').at(-1)
    expect(reply.fullSolution).toBeTruthy()
    expect(reply.speakable).toBe(true)
  })

  it('「还是不会」不能夹带文字或图片', async () => {
    const { token, childId, sessionId } = await setup()
    const sent = await sendMessage(token, childId, sessionId, { stillStuck: true, text: '顺便说一句' })
    expect(sent.status).toBe(400)
    expect(sent.body.type).toBe('TUTOR_MESSAGE_INVALID')
  })
})

describe('AC-040 图片输入与签名读取', () => {
  it('上传题图后消息带回可读取的签名地址', async () => {
    const { token, childId, sessionId } = await setup()

    const uploaded = await uploadImage(token, childId)
    expect(uploaded.status).toBe(201)
    expect(uploaded.body.imageId).toBeTruthy()

    const sent = await sendMessage(token, childId, sessionId, {
      text: '第二问怎么算',
      imageId: uploaded.body.imageId,
    })
    expect(sent.status).toBe(201)

    const page = await waitForReply(token, childId, sessionId)
    const childMessage = page.items[0]
    expect(childMessage.imageId).toBe(uploaded.body.imageId)
    expect(childMessage.imageUrl).toContain('/api/v1/tutor-files/images/')

    // 签名即凭据：不带 JWT 也能读到图片，因为地址本身是短时效签名的。
    // 地址按 GATEWAY_PUBLIC_URL 拼，测试改用当前网关（跑在非默认端口时不至于打到别的进程）。
    const signed = new URL(childMessage.imageUrl)
    const image = await fetch(`${gateway}${signed.pathname}${signed.search}`)
    expect(image.status).toBe(200)
    expect(image.headers.get('content-type')).toBe('image/png')
  })

  it('非图片字节被拒，不按声明类型放行', async () => {
    const { token, childId } = await setup()
    const uploaded = await uploadImage(token, childId, Buffer.from('不是图片'), 'image', 'fake.png')
    expect(uploaded.status).toBe(400)
    expect(uploaded.body.type).toBe('TUTOR_IMAGE_INVALID')
  })

  it('引用别人的图片被拒', async () => {
    const owner = await setup()
    const other = await setup()
    const uploaded = await uploadImage(owner.token, owner.childId)

    const sent = await sendMessage(other.token, other.childId, other.sessionId, {
      imageId: uploaded.body.imageId,
    })
    expect(sent.status).toBe(400)
    expect(sent.body.type).toBe('TUTOR_IMAGE_INVALID')
  })
})

describe('拍板 #6 录音上传（转写属 C 步）', () => {
  it('m4a 录音可上传并拿到 audioId', async () => {
    const { token, childId } = await setup()
    const uploaded = await uploadAudio(token, childId)
    expect(uploaded.status).toBe(201)
    expect(uploaded.body.audioId).toBeTruthy()
  })

  it('不是音频的字节被拒', async () => {
    const { token, childId } = await setup()
    const uploaded = await uploadAudio(token, childId, Buffer.from('随便什么字节'))
    expect(uploaded.status).toBe(400)
    expect(uploaded.body.type).toBe('TUTOR_AUDIO_INVALID')
  })
})

describe('拍板 #14 生成失败要能被看见并可重试', () => {
  it('失败的孩子消息不产生回应，列表如实报 FAILED，重试后能拿到回应', async () => {
    const { token, childId, sessionId } = await setup()
    // 直接写库造「worker 已用尽重试」的状态：接口层面造不出稳定失败
    const messageId = `01JFAIL${randomUUID().replaceAll('-', '').slice(0, 19).toUpperCase()}`
    await tutorDb.chatMessage.create({
      data: {
        messageId,
        sessionId,
        childId,
        role: 'CHILD',
        text: '这条当时没生成出来',
        replyState: 'FAILED',
        replyErrorCode: 'TUTOR_REPLY_GENERATION_FAILED',
        attemptCount: 3,
        requestKey: null,
        requestHash: null,
      },
    })

    const listed = await listMessages(token, childId, sessionId)
    expect(listed.body.replyStatus).toBe('FAILED')
    expect(listed.body.items.filter((item) => item.role === 'ASSISTANT')).toHaveLength(0)

    const retried = await request(
      `/children/${childId}/tutor/sessions/${sessionId}/messages/${messageId}/reply-retry`,
      { token, method: 'POST' },
    )
    expect(retried.status).toBe(200)
    expect(retried.body.replyStatus).toBe('PROCESSING')

    const page = await waitForReply(token, childId, sessionId)
    expect(page.replyStatus).toBeNull()
    expect(page.items.filter((item) => item.role === 'ASSISTANT')).toHaveLength(1)

    const again = await request(
      `/children/${childId}/tutor/sessions/${sessionId}/messages/${messageId}/reply-retry`,
      { token, method: 'POST' },
    )
    // 已成功的消息不给「再生成一次」：避免同一问出现两条互相矛盾的回应
    expect(again.status).toBe(409)
    expect(again.body.type).toBe('TUTOR_REPLY_NOT_FAILED')
  })
})

describe('AC-017 消息读写隔离', () => {
  it('别的账号读不到这个会话的消息，也发不进去', async () => {
    const owner = await setup()
    const intruderToken = await makeAccount('s8m-intruder')
    const intruderChildId = await makeChild(intruderToken, '别人家的孩子')

    const read = await listMessages(intruderToken, intruderChildId, owner.sessionId)
    expect(read.status).toBe(404)

    const write = await sendMessage(intruderToken, intruderChildId, owner.sessionId, { text: '插一句' })
    expect(write.status).toBe(404)
  })

  it('网关挡住越权 childId', async () => {
    const owner = await setup()
    const intruderToken = await makeAccount('s8m-cross')
    const read = await listMessages(intruderToken, owner.childId, owner.sessionId)
    expect(read.status).toBe(403)
  })
})
