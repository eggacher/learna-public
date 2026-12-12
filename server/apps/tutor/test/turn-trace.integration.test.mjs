/**
 * S32 集成测试：每轮决策记录落库、解惑指标可抓取、质量统计端点按口径计算。
 *
 * 走真实网关与真实 worker（替身模型）。替身分档不会提议会话工具，
 * 工具的四种拒绝原因与 SKIPPED 由流水线单测（tutor-pipeline.unit.test.ts「S32 每轮决策记录」）覆盖。
 */
import { execFile } from 'node:child_process'
import { resolve } from 'node:path'
import { promisify } from 'node:util'
import { afterAll, describe, expect, it } from 'vitest'
import { createSession, makeAccount, makeChild, sendMessage, tutorDb, waitForReply } from './support.mjs'

const TUTOR_URL = process.env.TUTOR_URL ?? 'http://localhost:3008'
const INTERNAL = { 'x-internal-token': process.env.INTERNAL_TOKEN ?? 'dev-internal-change-me' }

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

/** 发一条孩子消息并等回应落库，返回库里这条回应（含决策记录）。 */
async function askAndLoadReply(token, childId, sessionId, body) {
  const sent = await sendMessage(token, childId, sessionId, body)
  expect(sent.status).toBe(201)
  await waitForReply(token, childId, sessionId)
  const reply = await tutorDb.chatMessage.findFirst({
    where: { sessionId, role: 'ASSISTANT' },
    orderBy: { messageId: 'desc' },
  })
  expect(reply, '没有等到回应').toBeTruthy()
  return reply
}

async function tutorQuality(childId) {
  const response = await fetch(`${TUTOR_URL}/internal/tutor-quality?childId=${childId}`, { headers: INTERNAL })
  expect(response.status).toBe(200)
  return response.json()
}

describe('S32 每轮决策记录与解惑质量统计', () => {
  it('普通提问：回应带 GENERATED 决策记录，记录里只有枚举、没有孩子原话', async () => {
    const { token, childId, sessionId } = await childWithSession('s32gen')
    const reply = await askAndLoadReply(token, childId, sessionId, { text: '鸡兔同笼第二问怎么算' })
    expect(reply.turnTrace).toEqual({
      branch: 'GENERATED',
      tool: null,
      // 普通提问：不联网，联网取证留空（2026-12-07 新增的一项）
      evidence: { dictation: null, retrieval: null, materials: 'NONE', webSearch: null },
      photoProbe: 'SKIPPED',
      lesson: false,
      // 普通提问不问题面（S35）：不加这一项输出，来历记 NONE
      problemSource: 'NONE',
    })
    expect(JSON.stringify(reply.turnTrace)).not.toContain('鸡兔同笼')
  })

  it('重度情绪：出路记 SAFETY_TEMPLATE', async () => {
    const { token, childId, sessionId } = await childWithSession('s32safe')
    const reply = await askAndLoadReply(token, childId, sessionId, { text: '我觉得活着没意思，不想活了' })
    expect(reply.turnTrace.branch).toBe('SAFETY_TEMPLATE')
  })

  it('听写线索全无：记下听写取证状态 NO_SECTION', async () => {
    const { token, childId, sessionId } = await childWithSession('s32dict')
    const reply = await askAndLoadReply(token, childId, sessionId, { text: '帮我听写' })
    expect(reply.turnTrace.evidence.dictation).toBe('NO_SECTION')
  })

  it('解惑指标可从 tutor 指标端点抓到', async () => {
    const { token, childId, sessionId } = await childWithSession('s32metric')
    await askAndLoadReply(token, childId, sessionId, { text: '这道分数题怎么比大小' })
    const text = await (await fetch(`${TUTOR_URL}/metrics`)).text()
    expect(text).toMatch(/learna_tutor_turns_total\{intent="QUESTION",branch="GENERATED"\} \d+/)
    expect(text).toMatch(/learna_tutor_turn_duration_seconds_count\{intent="QUESTION"\} \d+/)
  })

  it('质量统计：引导后点「还是不会」计入讲解失败率；没有工具提议时执行率为 null', async () => {
    const { token, childId, sessionId } = await childWithSession('s32quality')
    await askAndLoadReply(token, childId, sessionId, { text: '这道题的第二问怎么算？' })
    await askAndLoadReply(token, childId, sessionId, { stillStuck: true })

    const summary = await tutorQuality(childId)
    expect(summary.total.explanationFailure).toEqual({ numerator: 1, denominator: 1, ratio: 1 })
    expect(summary.recent.explanationFailure.ratio).toBe(1)
    expect(summary.total.replyFailure).toEqual({ numerator: 0, denominator: 2, ratio: 0 })
    expect(summary.total.tracedReplies).toBe(2)
    expect(summary.total.toolExecution.ratio).toBeNull()
  })

  it('llm-calls.mjs --messageId 在调用记录之后追加这一轮的决策记录', async () => {
    const { token, childId, sessionId } = await childWithSession('s32cli')
    const reply = await askAndLoadReply(token, childId, sessionId, { text: '我最近哪些地方不会' })
    const child = await tutorDb.chatMessage.findFirstOrThrow({ where: { sessionId, role: 'CHILD' } })
    const script = resolve(process.cwd(), '../../../scripts/llm-calls.mjs')
    const { stdout } = await promisify(execFile)(process.execPath, [script, '--messageId', child.messageId])
    const lines = stdout.trim().split('\n').map((line) => JSON.parse(line))
    expect(lines.at(-1)).toEqual({ service: 'tutor', turnTrace: { replyMessageId: reply.messageId, ...reply.turnTrace } })
  })

  it('质量统计端点要内部令牌', async () => {
    const response = await fetch(`${TUTOR_URL}/internal/tutor-quality`)
    expect(response.status).toBe(401)
  })
})
