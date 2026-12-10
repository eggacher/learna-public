/** 经真实 gateway、worker 与数据库核对 fake 调用观测链路。 */
import { afterAll, describe, expect, it } from 'vitest'
import { createSession, makeAccount, makeChild, sendMessage, tutorDb, uploadImage, waitForReply } from './support.mjs'

afterAll(async () => { await tutorDb.$disconnect() })

describe('S19 调用记录', () => {
  it('题图消息关联分类和生成记录，图片正文不入库', async () => {
    const token = await makeAccount('s19observe')
    const childId = await makeChild(token)
    const session = await createSession(token, childId, { type: 'GENERAL_CHAT' })
    const image = await uploadImage(token, childId)
    expect(image.status).toBe(201)
    const sent = await sendMessage(token, childId, session.body.sessionId, { text: '请讲讲这题', imageId: image.body.imageId })
    expect(sent.status).toBe(201)
    await waitForReply(token, childId, session.body.sessionId)
    const records = await tutorDb.llmCall.findMany({ where: { messageId: sent.body.messageId }, orderBy: { createdAt: 'asc' } })
    expect(records.map(record => record.purpose)).toEqual(['classify', 'generate'])
    expect(records.every(record => record.traceId && record.sessionId === session.body.sessionId && record.provider === 'fake')).toBe(true)
    expect(records[1].imageRefs[0]).toMatchObject({ mimeType: 'image/png' })
    expect(JSON.stringify(records)).not.toContain('base64')
  }, 30000)
})
