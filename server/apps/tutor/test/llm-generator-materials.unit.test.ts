/** 教辅召回只是候选：不强迫生成器把无关资料带入当前问题。 */
import { describe, expect, it, vi } from 'vitest'
import type { TutorGeneratorInput } from '../src/tutor/pipeline/generator.port'
import { callChatCompletion } from '../src/tutor/pipeline/providers/llm-chat'
import { createLlmGenerator } from '../src/tutor/pipeline/providers/llm-generator'

vi.mock('../src/tutor/pipeline/providers/llm-chat', () => ({
  callChatCompletion: vi.fn(async () => JSON.stringify({ text: '先看看分母。', fullSolution: null })),
}))

describe('教辅证据相关性', () => {
  it('数学题召回语文资料时，提示词要求先判断相关性而非强制引用', async () => {
    const input: TutorGeneratorInput = {
      intent: 'QUESTION',
      emotionLevel: 'NONE',
      session: { type: 'GENERAL_CHAT', taskTitle: null, subject: null, rollingSummary: null },
      message: { text: '分数怎么裂项？', stillStuck: false, hasImage: false, image: null },
      history: [],
      retrieval: null,
      materials: {
        status: 'HIT',
        query: '分数怎么裂项？',
        hits: [{ entryId: 'e1', materialId: 'm1', sectionLabel: '写观察日记', kind: 'PASSAGE', excerpt: '绿豆发芽了。' }],
      },
      dictation: null,
      projection: null,
      webSearch: null,
    }

    await createLlmGenerator().generate(input)

    const request = vi.mocked(callChatCompletion).mock.calls.at(-1)?.[0]
    expect(request?.system).toContain('无关资料一律忽略')
    expect(request?.user).toContain('写观察日记')
    expect(request?.user).toContain('只在内容与当前问题相关时引用')
  })
})
