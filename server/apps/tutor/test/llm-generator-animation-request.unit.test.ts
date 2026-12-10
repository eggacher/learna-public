/** 明说要看动画的轮次：提示词带孩子的原话并说明等同「看完整解法」，不能只剩按钮占位。 */
import { describe, expect, it, vi } from 'vitest'
import type { TutorGeneratorInput } from '../src/tutor/pipeline/generator.port'
import { callChatCompletion } from '../src/tutor/pipeline/providers/llm-chat'
import { createLlmGenerator } from '../src/tutor/pipeline/providers/llm-generator'

vi.mock('../src/tutor/pipeline/providers/llm-chat', () => ({
  callChatCompletion: vi.fn(async () => JSON.stringify({ text: '好，我一次讲完。', fullSolution: '### 完整解法' })),
}))

const REQUEST = '用动画给我讲解下将军饮马问题'

function input(message: Partial<TutorGeneratorInput['message']>, history: TutorGeneratorInput['history'] = []): TutorGeneratorInput {
  return {
    intent: 'QUESTION',
    emotionLevel: 'NONE',
    session: { type: 'GENERAL_CHAT', taskTitle: null, subject: null, rollingSummary: null },
    message: { text: REQUEST, stillStuck: true, hasImage: false, image: null, ...message },
    history,
    retrieval: null,
    materials: null,
    dictation: null,
    projection: null,
    webSearch: null,
  }
}

/** 跑一次生成，返回真正送给模型的用户提示词。 */
async function userPromptFor(generatorInput: TutorGeneratorInput): Promise<string> {
  await createLlmGenerator().generate(generatorInput)
  return vi.mocked(callChatCompletion).mock.calls.at(-1)?.[0].user ?? ''
}

describe('生成器识别明确动画请求', () => {
  it('本轮 stillStuck 且带正文：渲染原话，并说明等同看完整解法', async () => {
    const prompt = await userPromptFor(input({}))
    expect(prompt).toContain(`本轮孩子说：${REQUEST}（明确要求用动画讲解，等同「还是不会，看完整解法」）`)
  })
  it('按钮固定载荷（无正文）仍渲染为按钮占位', async () => {
    const prompt = await userPromptFor(input({ text: '' }))
    expect(prompt).toContain('本轮孩子说：（点了「还是不会，看完整解法」）')
  })
  it('历史里的明确动画请求同样保留原话', async () => {
    const prompt = await userPromptFor(input({ text: '' }, [{ role: 'CHILD', text: REQUEST, stillStuck: true }]))
    expect(prompt).toContain(`孩子：${REQUEST}（明确要求用动画讲解）`)
  })
})
