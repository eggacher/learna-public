/**
 * 真实生成器的听写话术块（S13 D 步 / S26）：「不可用」要分清坏的是谁。
 *
 * 读图的模型挂了却说「资料库打不开」，孩子会以为是自己的资料出了问题；
 * 这里把两种不可用的提示词钉住，模型只负责把话说得自然。
 */
import { describe, expect, it, vi } from 'vitest'
import type { TutorGeneratorInput } from '../src/tutor/pipeline/generator.port'
import { callChatCompletion } from '../src/tutor/pipeline/providers/llm-chat'
import { createLlmGenerator } from '../src/tutor/pipeline/providers/llm-generator'

vi.mock('../src/tutor/pipeline/providers/llm-chat', () => ({
  callChatCompletion: vi.fn(async () => JSON.stringify({ text: '稍后再试一次。', fullSolution: null })),
}))

function dictationInput(dictation: TutorGeneratorInput['dictation']): TutorGeneratorInput {
  return {
    intent: 'DICTATION',
    emotionLevel: 'NONE',
    session: { type: 'GENERAL_CHAT', taskTitle: null, subject: null, rollingSummary: null },
    message: { text: '帮我听写这上面的词', stillStuck: false, hasImage: true, image: null },
    history: [],
    retrieval: null,
    materials: null,
    dictation,
    projection: null,
    webSearch: null,
  }
}

async function promptOf(dictation: TutorGeneratorInput['dictation']): Promise<string> {
  await createLlmGenerator().generate(dictationInput(dictation))
  return vi.mocked(callChatCompletion).mock.calls.at(-1)?.[0].user ?? ''
}

describe('听写不可用的话术（S26）', () => {
  it('读图的模型挂了：提示词说读图这一步不可用，不说资料库打不开', async () => {
    const prompt = await promptOf({ status: 'UNAVAILABLE', unavailableReason: 'PHOTO_EXTRACT_UNAVAILABLE' })
    expect(prompt).toContain('读图的模型暂时不可用')
    expect(prompt).not.toContain('资料库暂时打不开')
  })

  it('资料库挂了：照旧说资料库暂时打不开', async () => {
    const prompt = await promptOf({ status: 'UNAVAILABLE' })
    expect(prompt).toContain('资料库暂时打不开')
    expect(prompt).not.toContain('读图的模型暂时不可用')
  })
})
