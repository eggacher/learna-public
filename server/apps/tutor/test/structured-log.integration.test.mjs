/** 从真实网关到 tutor worker 验证日志与调用记录的 traceId 关联。 */
import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { afterAll, describe, expect, it } from 'vitest'
import { createSession, makeAccount, makeChild, request, tutorDb, waitForReply } from './support.mjs'

afterAll(async () => { await tutorDb.$disconnect() })

describe('S20 日志与调用记录关联', () => {
  it('网关透传 traceId 到消息、模型调用及异步 worker 日志', async () => {
    const token = await makeAccount('s20trace')
    const childId = await makeChild(token)
    const session = await createSession(token, childId, { type: 'GENERAL_CHAT' })
    const traceId = randomUUID()
    const response = await request(`/children/${childId}/tutor/sessions/${session.body.sessionId}/messages`, {
      token, method: 'POST', headers: { 'x-trace-id': traceId }, body: { text: '请解释分数' },
    })
    expect(response.status).toBe(201)
    await waitForReply(token, childId, session.body.sessionId)
    const records = await tutorDb.llmCall.findMany({ where: { messageId: response.body.messageId } })
    expect(records.length).toBeGreaterThan(0)
    expect(records.every(record => record.traceId === traceId)).toBe(true)
    // worker 先提交回复再写日志；轮询文件以避开两个动作之间的短暂间隔。
    let matchingLog
    for (let attempt = 0; attempt < 30; attempt += 1) {
      const lines = (await readFile('/tmp/learna-gate/tutor.log', 'utf8')).split('\n')
      matchingLog = lines.find(line => line.includes(response.body.messageId) && line.includes('[tutor] reply completed'))
      if (matchingLog) break
      await new Promise(resolve => setTimeout(resolve, 100))
    }
    expect(matchingLog).toBeDefined()
    expect(JSON.parse(matchingLog)).toMatchObject({ service: 'tutor', traceId, messageId: response.body.messageId })
  }, 30000)
})
