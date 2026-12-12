/**
 * 题面自述（S35）：只有提示词要求时才向模型要，且只在要求时才把它带回来；
 * 历史里带图轮与转写题要渲染成文字，后面几轮才「看得见」之前图片里的题。
 */
import { describe, expect, it, vi } from 'vitest'
import type { TutorGeneratorInput } from '../src/tutor/pipeline/generator.port'
import { callChatCompletion } from '../src/tutor/pipeline/providers/llm-chat'
import { createLlmGenerator } from '../src/tutor/pipeline/providers/llm-generator'

const MODEL_REPLY = JSON.stringify({
  text: '先别急着算，这道题里已知的条件是什么？',
  fullSolution: null,
  problemText: '有鸡兔同笼上有35头下有94足问鸡兔各几盒？',
})

vi.mock('../src/tutor/pipeline/providers/llm-chat', () => ({
  callChatCompletion: vi.fn(async () => MODEL_REPLY),
}))

const CHICKEN = '有鸡兔同笼上有35头下有94足问鸡兔各几盒？'

function input(overrides: Partial<TutorGeneratorInput> = {}): TutorGeneratorInput {
  return {
    intent: 'QUESTION',
    emotionLevel: 'NONE',
    session: { type: 'GENERAL_CHAT', taskTitle: null, subject: null, rollingSummary: null },
    message: { text: '再次用动画给我讲解下', stillStuck: true, hasImage: false, image: null },
    history: [{ role: 'CHILD', text: CHICKEN, stillStuck: false }],
    retrieval: null,
    materials: null,
    dictation: null,
    projection: null,
    webSearch: null,
    problemTextWanted: true,
    ...overrides,
  }
}

async function run(generatorInput: TutorGeneratorInput) {
  vi.mocked(callChatCompletion).mockClear()
  const output = await createLlmGenerator().generate(generatorInput)
  return { output, prompt: vi.mocked(callChatCompletion).mock.calls.at(-1)?.[0].user ?? '' }
}

describe('题面自述', () => {
  it('要求了就带回，并提示从最近对话那一轮逐字摘录', async () => {
    const { output, prompt } = await run(input())
    expect(output.problemText).toBe(CHICKEN)
    expect(prompt).toContain('本轮请把 problemText 填成本轮所讲的那道题的原文')
  })

  it('没要求时不带回：模型即使填了也不落（避免每轮多存一份）', async () => {
    const { output, prompt } = await run(input({ problemTextWanted: false }))
    expect(output.problemText).toBeUndefined()
    expect(prompt).not.toContain('problemText 填成')
  })

  it('带图轮要求转写：提示词说明把图里的题逐字转写', async () => {
    const { prompt } = await run(
      input({ message: { text: '', stillStuck: false, hasImage: true, image: null } }),
    )
    expect(prompt).toContain('本轮请把 problemText 填成题图里那道题的逐字转写')
  })

  it('历史里带题面的轮次渲染成文字：转写过的拍图轮也看得出来', async () => {
    const { prompt } = await run(
      input({
        message: { text: '', stillStuck: true, hasImage: false, image: null },
        history: [
          { role: 'CHILD', text: '', stillStuck: false, hasImage: true, problemText: '一个长方形，长 6 厘米，宽 4 厘米，它的面积是多少平方厘米？' },
          { role: 'ASSISTANT', text: '先别急着算，已知的条件是什么？', stillStuck: false },
        ],
      }),
    )
    expect(prompt).toContain('（发来一张题图）（这一轮讲的题：一个长方形，长 6 厘米，宽 4 厘米，它的面积是多少平方厘米？）')
  })

  it('带图的轮次没有转写：只说发来一张题图，不假装知道图里的内容', async () => {
    const { prompt } = await run(
      input({
        message: { text: '', stillStuck: true, hasImage: false, image: null },
        history: [{ role: 'CHILD', text: '', stillStuck: false, hasImage: true }],
      }),
    )
    expect(prompt).toContain('孩子：（发来一张题图）')
    expect(prompt).not.toContain('这一轮讲的题')
  })
})
