/** 经真实 gateway 验证回复快照在完成之前到达，且不同账号不能订阅。 */
import { describe, expect, it } from 'vitest'
import { newId } from '@server/http'
import { createSession, gateway, makeAccount, makeChild, tutorDb } from './support.mjs'

describe('解惑回复流', () => {
  it('进行中就收到持久化句段，完成时结束；其他账号无权订阅', async () => {
    const token = await makeAccount('stream')
    const childId = await makeChild(token, '流式验证')
    const session = await createSession(token, childId, { type: 'GENERAL_CHAT' })
    const sessionId = session.body.sessionId
    const messageId = newId()
    await tutorDb.chatMessage.create({ data: {
      messageId, sessionId, childId, role: 'CHILD', text: '解释分数',
      replyState: 'PROCESSING', claimedAt: new Date(), claimOwner: 'integration-test',
    } })
    const url = `${gateway}/api/v1/children/${childId}/tutor/sessions/${sessionId}/reply-stream`
    const other = await makeAccount('stream_other')
    const denied = await fetch(url, { headers: { authorization: `Bearer ${other}` } })
    expect(denied.status).toBe(403)
    const response = await fetch(url, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10000) })
    expect(response.status).toBe(200)
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    const first = decoder.decode((await reader.read()).value)
    expect(first).toContain('PROCESSING')
    await tutorDb.chatMessage.update({ where: { messageId }, data: { replyPartialText: '第一步。' } })
    const next = decoder.decode((await reader.read()).value)
    expect(next).toContain('第一步。')
    expect(next).toContain('PROCESSING')
    await reader.cancel()
    // 中断后重新订阅同一轮，第一帧即恢复已保存句段，不重新发送问题。
    const reconnected = await fetch(url, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10000) })
    const resumedReader = reconnected.body.getReader()
    expect(decoder.decode((await resumedReader.read()).value)).toContain('第一步。')
    expect(await tutorDb.chatMessage.count({ where: { sessionId, role: 'CHILD' } })).toBe(1)
    await tutorDb.chatMessage.update({ where: { messageId }, data: { replyState: 'COMPLETED', claimedAt: null, claimOwner: null } })
    const final = decoder.decode((await resumedReader.read()).value)
    expect(final).toContain('"replyStatus":null')
    await resumedReader.cancel()
  }, 15000)
})
