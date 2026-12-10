/**
 * 推断登记口径的单元测试：无批改错因 + 有作答 + 有原图才排任务（2026-12-08 拍板 A）。
 * 集成链路（收录即登记、图到位补登记、回填转推断）在 error-inference.*.test.mjs 里验证。
 */
import { describe, expect, it } from 'vitest'
import {
  registerErrorInferenceIfEligible,
  type InferenceRegistrationClient,
} from '../src/mistakes/inference-registration'

interface EntryState {
  studentAnswer: string
  errorReason: string | null
  inferredErrorStatus: string
  imageStorageKey: string | null
}

function makeClient(entry: EntryState | null) {
  const queries: Record<string, unknown>[] = []
  const upserts: Record<string, unknown>[] = []
  const client = {
    mistakeEntry: {
      findFirst: async (args: Record<string, unknown>) => {
        queries.push(args)
        return entry
      },
    },
    mistakeInferenceJob: {
      upsert: async (args: Record<string, unknown>) => {
        upserts.push(args)
      },
    },
  } as unknown as InferenceRegistrationClient
  return { client, queries, upserts }
}

const eligible: EntryState = {
  studentAnswer: '先选 B，订正为 C',
  errorReason: null,
  inferredErrorStatus: 'NONE',
  imageStorageKey: 'photos/child_1/photo_1.png',
}

describe('推断登记口径', () => {
  it('没有批改错因、有作答、有原图时排一条 PENDING 任务', async () => {
    const { client, queries, upserts } = makeClient(eligible)
    await registerErrorInferenceIfEligible(client, 'child_1', 'mst_1')

    expect(queries[0]).toMatchObject({ where: { id: 'mst_1', childId: 'child_1' } })
    expect(upserts).toEqual([
      { where: { mistakeId: 'mst_1' }, create: { mistakeId: 'mst_1', childId: 'child_1', status: 'PENDING' }, update: {} },
    ])
  })

  it('有批改错因时不排：批改结论优先，推断不许覆盖', async () => {
    const { client, upserts } = makeClient({ ...eligible, errorReason: '进位加错了' })
    await registerErrorInferenceIfEligible(client, 'child_1', 'mst_1')
    expect(upserts).toEqual([])
  })

  it('没有作答时不排：只能凭空编错因', async () => {
    const { client, upserts } = makeClient({ ...eligible, studentAnswer: '   ' })
    await registerErrorInferenceIfEligible(client, 'child_1', 'mst_1')
    expect(upserts).toEqual([])
  })

  it('没有原图时不排：模型看不到题面', async () => {
    const { client, upserts } = makeClient({ ...eligible, imageStorageKey: null })
    await registerErrorInferenceIfEligible(client, 'child_1', 'mst_1')
    expect(upserts).toEqual([])
  })

  it('人工清除过的不再重排：家长删掉的结果不能被下一轮写回', async () => {
    const { client, upserts } = makeClient({ ...eligible, inferredErrorStatus: 'CLEARED' })
    await registerErrorInferenceIfEligible(client, 'child_1', 'mst_1')
    expect(upserts).toEqual([])
  })

  it('题目不存在或不属于这个孩子时不排', async () => {
    const missing = makeClient(null)
    await registerErrorInferenceIfEligible(missing.client, 'child_1', 'mst_1')
    expect(missing.upserts).toEqual([])
  })
})
