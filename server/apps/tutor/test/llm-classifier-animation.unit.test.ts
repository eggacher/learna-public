/** 分档多答一项「孩子是否明确要求用动画讲解」（S18 拍板 #15）：不加调用；漏答时用关键词口径补上。 */
import { describe, expect, it, vi } from 'vitest'
import { callChatCompletion } from '../src/tutor/pipeline/providers/llm-chat'
import { createLlmClassifier } from '../src/tutor/pipeline/providers/llm-classifier'

vi.mock('../src/tutor/pipeline/providers/llm-chat', () => ({
  callChatCompletion: vi.fn(),
}))

const classifyText = (text: string) =>
  createLlmClassifier().classify({ text, stillStuck: false, hasImage: false, taskTitle: null })

describe('分档识别明确动画要求', () => {
  it('提示词写明只有孩子本人索要动画讲解才算', async () => {
    vi.mocked(callChatCompletion).mockResolvedValue('{"intent":"QUESTION","emotion":"NONE","searchQuery":null,"animationRequested":true}')
    await classifyText('那用动画给我讲解下将军饮马？')
    const request = vi.mocked(callChatCompletion).mock.calls.at(-1)?.[0]
    expect(request?.system).toContain('animationRequested')
    expect(request?.system).toContain('动画片')
  })
  it('模型答了就采用，其余分档结果照旧', async () => {
    vi.mocked(callChatCompletion).mockResolvedValue('{"intent":"QUESTION","emotion":"NONE","searchQuery":null,"animationRequested":true}')
    const classification = await classifyText('那用动画给我讲解下将军饮马？')
    expect(classification).toMatchObject({ intent: 'QUESTION', emotionLevel: 'NONE', animationRequested: true })
  })
  it('模型漏答这一项时用关键词口径补上，不丢掉意图与情绪', async () => {
    vi.mocked(callChatCompletion).mockResolvedValue('{"intent":"SMALL_TALK","emotion":"MILD","searchQuery":null}')
    const requested = await classifyText('那用动画给我讲解下将军饮马？')
    expect(requested).toMatchObject({ intent: 'SMALL_TALK', emotionLevel: 'MILD', animationRequested: true })
    const notRequested = await classifyText('老师上课用动画讲课')
    expect(notRequested).toMatchObject({ intent: 'SMALL_TALK', animationRequested: false })
  })
})
