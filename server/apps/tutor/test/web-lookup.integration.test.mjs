/**
 * 解惑联网查资料（S8，2026-12-07）的集成测试：走真实网关与真实 worker。
 *
 * 门禁栈是替身分档（关键词）+ 替身搜索 + 替身生成，所以这里钉的是链路与边界：
 * 「帮我查」被分到 WEB_LOOKUP → 只在要出处时才联网 → 来源链接随回应落库并能读回 →
 * 不带「看完整解法」语义。替身搜索只认带约定标记的查询词，其余 0 结果。
 */
import { afterAll, describe, expect, it } from 'vitest'
import {
  createSession,
  listMessages,
  makeAccount,
  makeChild,
  sendMessage,
  tutorDb,
  waitForReply,
} from './support.mjs'

const FAKE_HIT_TITLE = '良渚古城遗址（测试替身来源）'

afterAll(async () => {
  await tutorDb.$disconnect()
})

async function childWithSession(prefix) {
  const token = await makeAccount(prefix)
  const childId = await makeChild(token)
  const created = await createSession(token, childId, { type: 'GENERAL_CHAT' })
  expect(created.status).toBe(201)
  return { token, childId, sessionId: created.body.sessionId }
}

async function askAndLoadReply(token, childId, sessionId, text) {
  const sent = await sendMessage(token, childId, sessionId, { text })
  expect(sent.status).toBe(201)
  await waitForReply(token, childId, sessionId)
  return tutorDb.chatMessage.findFirst({ where: { sessionId, role: 'ASSISTANT' }, orderBy: { messageId: 'desc' } })
}

describe('解惑联网查资料', () => {
  it('AC 孩子要查课外资料：分到 WEB_LOOKUP，搜到结果后回应带来源链接，孩子端能读回', async () => {
    const { token, childId, sessionId } = await childWithSession('weblookup')
    const reply = await askAndLoadReply(token, childId, sessionId, '帮我查一下良渚古城遗址的资料，手抄报要用')

    expect(reply.intent).toBe('WEB_LOOKUP')
    expect(reply.turnTrace).toMatchObject({ branch: 'GENERATED', evidence: { webSearch: 'HIT' } })
    // 决策记录里只有枚举，没有孩子原话
    expect(JSON.stringify(reply.turnTrace)).not.toContain('手抄报')

    // 来源随回应落库：查询词是实际发去搜的词，来源只存展示用的三项
    expect(reply.webSources.sources).toEqual([
      { title: FAKE_HIT_TITLE, url: 'https://example.com/liangzhu', siteName: '示例站点' },
    ])
    expect(reply.webSources.sources[0]).not.toHaveProperty('snippet')

    // 孩子端经网关读回同一条消息，带来源
    const listed = await listMessages(token, childId, sessionId)
    expect(listed.status).toBe(200)
    const view = listed.body.items.find((item) => item.messageId === reply.messageId)
    expect(view.intent).toBe('WEB_LOOKUP')
    expect(view.webSources).toEqual([{ title: FAKE_HIT_TITLE, url: 'https://example.com/liangzhu', siteName: '示例站点' }])
    // 查资料不是解题：不触发完整解法
    expect(view.fullSolution ?? null).toBeNull()
  })

  it('AC 没搜到：如实说没找到并带查询词，不编造来源', async () => {
    const { token, childId, sessionId } = await childWithSession('weblookupnone')
    const reply = await askAndLoadReply(token, childId, sessionId, '帮我查一下不存在的冷门东西')

    expect(reply.intent).toBe('WEB_LOOKUP')
    expect(reply.turnTrace.evidence.webSearch).toBe('NONE')
    expect(reply.webSources).toBeNull()
    expect(reply.text).toContain('没找到')
  })

  it('AC 只问「是什么」不联网：走知识问答，不带来源', async () => {
    const { token, childId, sessionId } = await childWithSession('weblookupplain')
    const reply = await askAndLoadReply(token, childId, sessionId, '良渚古城遗址是什么')

    expect(reply.intent).toBe('QUESTION')
    expect(reply.turnTrace.evidence.webSearch).toBeNull()
    expect(reply.webSources).toBeNull()
  })

  it('AC 回顾自己的错题不被当成联网：带「找一下」但对象是错题', async () => {
    const { token, childId, sessionId } = await childWithSession('weblookupmistake')
    const reply = await askAndLoadReply(token, childId, sessionId, '帮我找一下上次做错的那道题')

    expect(reply.intent).toBe('MISTAKE_REVIEW')
    expect(reply.turnTrace.evidence.webSearch).toBeNull()
  })

  it('AC 别的家长读不到这条带来源的回应', async () => {
    const { token, childId, sessionId } = await childWithSession('weblookupisolate')
    await askAndLoadReply(token, childId, sessionId, '帮我查一下良渚古城遗址的资料')
    const other = await makeAccount('weblookupother')
    const denied = await listMessages(other, childId, sessionId)
    expect(denied.status).toBe(403)
  })
})
