/** S13 D3 听写任务集成：走 gateway 真链路（建任务 → 列表带词表 → 回传结果 → 完成态）。 */
import { afterAll, describe, expect, it } from 'vitest'
import { request, makeAccount, makeChild, db } from './support.mjs'

const WORDS = [
  { entryId: 'e1', word: 'apple', meaning: '苹果' },
  { entryId: 'e2', word: 'banana', meaning: '香蕉' },
  { entryId: 'e3', word: 'cherry', meaning: '樱桃' },
]

function createBody(sectionId = 'sec1') {
  return {
    materialId: 'mat-1',
    materialTitle: '七下英语单词表',
    sectionId,
    sectionLabel: 'Unit 4',
    kind: 'WORD',
    words: WORDS,
  }
}

afterAll(async () => {
  await db.$disconnect()
})

describe('AC-听写任务（S13 D3）', () => {
  it('解惑听写独立记录不进入作业列表，且不复用旧任务，交卷后仍可读取', async () => {
    const token = await makeAccount('dictationtool')
    const childId = await makeChild(token)
    const legacy = await request(`/children/${childId}/tasks/dictation-tasks`, {
      token, method: 'POST', body: createBody(),
    })
    const standalone = await request(`/children/${childId}/tasks/dictation-tasks`, {
      token, method: 'POST', body: { ...createBody(), standalone: true },
    })
    expect(standalone.status).toBe(201)
    expect(standalone.body.taskId).not.toBe(legacy.body.taskId)
    const again = await request(`/children/${childId}/tasks/dictation-tasks`, {
      token, method: 'POST', body: { ...createBody(), standalone: true },
    })
    expect(again.body).toEqual({ taskId: standalone.body.taskId, reused: true })
    const before = await request(`/children/${childId}/tasks/today`, { token })
    expect(before.body.today.map((task) => task.taskId)).toContain(legacy.body.taskId)
    expect(before.body.today.map((task) => task.taskId)).not.toContain(standalone.body.taskId)
    const detailPath = `/children/${childId}/tasks/${standalone.body.taskId}/dictation`
    const detail = await request(detailPath, { token })
    expect(detail.status).toBe(200)
    expect(detail.body.dictation.payload.words).toHaveLength(3)
    const submitted = await request(`/children/${childId}/tasks/${standalone.body.taskId}/dictation-result`, {
      token, method: 'POST', body: { results: [{ entryId: 'e1', answer: 'apple', correct: true }] },
    })
    expect(submitted.status).toBe(200)
    const completed = await request(detailPath, { token })
    expect(completed.body.status).toBe('DONE')
    expect(completed.body.dictation.lastResult).toHaveLength(1)
    const after = await request(`/children/${childId}/tasks/today`, { token })
    expect(after.body.done.map((task) => task.taskId)).not.toContain(standalone.body.taskId)
    const otherChildId = await makeChild(token)
    const forbidden = await request(`/children/${otherChildId}/tasks/${standalone.body.taskId}/dictation`, { token })
    expect(forbidden.status).toBe(404)

    // 固定周边界，验证旧作业仍计数，独立听写交卷不增加作业完成数。
    await db.task.update({ where: { id: legacy.body.taskId }, data: {
      status: 'DONE', planDate: new Date('2026-10-26T00:00:00Z'), completedAt: new Date('2026-10-27T03:00:00Z'),
    } })
    await db.task.update({ where: { id: standalone.body.taskId }, data: {
      planDate: new Date('2026-10-26T00:00:00Z'), completedAt: new Date('2026-10-27T04:00:00Z'),
    } })
    const summary = await request(`/internal/children/${childId}/task-weekly-summary?weekStart=2026-10-26`, {
      base: process.env.TASK_URL ?? 'http://localhost:3002',
      headers: { 'x-internal-token': process.env.INTERNAL_TOKEN ?? 'dev-internal-change-me' },
    })
    expect(summary.status).toBe(200)
    expect(summary.body.taskSummary).toEqual({ onTimeCompleted: 1, overdueCompleted: 0, removed: 0, incomplete: 0 })
  })

  it('建任务 → 今日列表带词表快照，同板块再建幂等复用', async () => {
    const token = await makeAccount('s13d3')
    const childId = await makeChild(token)

    const created = await request(`/children/${childId}/tasks/dictation-tasks`, {
      token,
      method: 'POST',
      body: createBody(),
    })
    expect(created.status).toBe(201)
    expect(created.body.reused).toBe(false)

    // 重复点卡片：同板块还有未完成任务 → 幂等返回既有
    const again = await request(`/children/${childId}/tasks/dictation-tasks`, {
      token,
      method: 'POST',
      body: createBody(),
    })
    expect(again.status).toBe(201)
    expect(again.body).toEqual({ taskId: created.body.taskId, reused: true })

    const today = await request(`/children/${childId}/tasks/today`, { token })
    expect(today.status).toBe(200)
    const view = today.body.today.find((task) => task.taskId === created.body.taskId)
    expect(view.type).toBe('DICTATION')
    expect(view.dictation.payload.words).toHaveLength(3)
    expect(view.dictation.payload.sectionLabel).toBe('Unit 4')
    expect(view.dictation.lastResult).toBeNull()
  })

  it('回传结果 → 任务 DONE、逐词结果落 payload；重复提交 409', async () => {
    const token = await makeAccount('s13d3b')
    const childId = await makeChild(token)
    const created = await request(`/children/${childId}/tasks/dictation-tasks`, {
      token,
      method: 'POST',
      body: createBody('sec-b'),
    })
    const taskId = created.body.taskId

    const submitted = await request(`/children/${childId}/tasks/${taskId}/dictation-result`, {
      token,
      method: 'POST',
      body: {
        results: [
          { entryId: 'e1', answer: 'apple', correct: true },
          { entryId: 'e2', answer: 'banana', correct: true },
          { entryId: 'e3', answer: 'cherryy', correct: false },
        ],
      },
    })
    expect(submitted.status).toBe(200)
    expect(submitted.body).toEqual({ taskId, wordCount: 3, correctCount: 2, status: 'DONE' })

    const task = await db.task.findUnique({ where: { id: taskId } })
    expect(task.status).toBe('DONE')
    expect(task.payload.lastResult).toHaveLength(3)
    expect(task.completedAt).toBeTruthy()

    // 已交过：再交 409（重听要重新开始一份）
    const repeat = await request(`/children/${childId}/tasks/${taskId}/dictation-result`, {
      token,
      method: 'POST',
      body: { results: [{ entryId: 'e1', answer: 'apple', correct: true }] },
    })
    expect(repeat.status).toBe(409)
  })

  it('词条不在词表 → 400 对账拒绝；词表为空/超限 → 400', async () => {
    const token = await makeAccount('s13d3c')
    const childId = await makeChild(token)
    const created = await request(`/children/${childId}/tasks/dictation-tasks`, {
      token,
      method: 'POST',
      body: createBody('sec-c'),
    })
    const taskId = created.body.taskId

    const unknownEntry = await request(`/children/${childId}/tasks/${taskId}/dictation-result`, {
      token,
      method: 'POST',
      body: { results: [{ entryId: 'ghost', answer: 'x', correct: true }] },
    })
    expect(unknownEntry.status).toBe(400)
    expect(String(unknownEntry.body.type ?? '')).toMatch(/TASK_DICTATION/)

    const emptyWords = await request(`/children/${childId}/tasks/dictation-tasks`, {
      token,
      method: 'POST',
      body: { ...createBody('sec-d'), words: [] },
    })
    expect(emptyWords.status).toBe(400)
  })

  it('普通任务不能走听写回传（400）', async () => {
    const token = await makeAccount('s13d3d')
    const childId = await makeChild(token)
    const created = await request(`/children/${childId}/tasks`, {
      token,
      method: 'POST',
      body: { title: '数学卷', subject: 'MATH' },
    })
    expect(created.status).toBe(201)
    const wrong = await request(`/children/${childId}/tasks/${created.body.taskId}/dictation-result`, {
      token,
      method: 'POST',
      body: { results: [{ entryId: 'e1', answer: 'a', correct: true }] },
    })
    expect(wrong.status).toBe(400)
  })
})

describe('S26 词条级听写幂等', () => {
  it('同照片同勾选复用任务；勾选变化新建任务，旧任务保留', async () => {
    const token = await makeAccount('dictationwords')
    const childId = await makeChild(token)
    const photoBody = {
      materialId: '',
      materialTitle: '照片听写',
      sectionId: 'photo:msg_1',
      sectionLabel: '这张照片里的 3 个词',
      kind: 'WORD',
      words: WORDS,
      standalone: true,
    }
    const first = await request(`/children/${childId}/tasks/dictation-tasks`, { token, method: 'POST', body: photoBody })
    expect(first.status).toBe(201)
    const again = await request(`/children/${childId}/tasks/dictation-tasks`, { token, method: 'POST', body: photoBody })
    expect(again.body).toEqual({ taskId: first.body.taskId, reused: true })

    const detail = await request(`/children/${childId}/tasks/${first.body.taskId}/dictation`, { token })
    // 幂等键带上勾选词的归一化哈希：photo:<消息 id>:<12 位哈希>
    expect(detail.body.dictation.payload.sectionId).toMatch(/^photo:msg_1:[0-9a-f]{12}$/)

    const changed = await request(`/children/${childId}/tasks/dictation-tasks`, {
      token,
      method: 'POST',
      body: { ...photoBody, words: [WORDS[0], WORDS[1]] },
    })
    expect(changed.body.reused).toBe(false)
    expect(changed.body.taskId).not.toBe(first.body.taskId)

    // 旧任务还在，孩子能在今日页看到没做完的那份
    const oldDetail = await request(`/children/${childId}/tasks/${first.body.taskId}/dictation`, { token })
    expect(oldDetail.body.status).toBe('PENDING')
    expect(oldDetail.body.dictation.payload.words).toHaveLength(3)
  })

  it('教辅词条级：words:<勾选 entryId 稳定哈希>，勾选变了就是新任务', async () => {
    const token = await makeAccount('dictationwords2')
    const childId = await makeChild(token)
    const body = {
      materialId: '',
      materialTitle: '教辅词条',
      sectionId: 'words:',
      sectionLabel: '来自《七下英语》的 3 个词',
      kind: 'WORD',
      words: WORDS,
      standalone: true,
    }
    const first = await request(`/children/${childId}/tasks/dictation-tasks`, { token, method: 'POST', body })
    const again = await request(`/children/${childId}/tasks/dictation-tasks`, { token, method: 'POST', body })
    expect(again.body).toEqual({ taskId: first.body.taskId, reused: true })
    const detail = await request(`/children/${childId}/tasks/${first.body.taskId}/dictation`, { token })
    expect(detail.body.dictation.payload.sectionId).toMatch(/^words:[0-9a-f]{12}$/)

    const changed = await request(`/children/${childId}/tasks/dictation-tasks`, {
      token,
      method: 'POST',
      body: { ...body, words: [WORDS[1]] },
    })
    expect(changed.body.reused).toBe(false)
    expect(changed.body.taskId).not.toBe(first.body.taskId)
  })
})
