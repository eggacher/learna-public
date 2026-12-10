/** 调用记录是旁路：并发上下文隔离，记录失败不能改变模型结果。 */
import { describe, expect, it } from 'vitest'
import { observeCall, runWithObservation, type LlmCallRecord } from '../../../libs/llm/src'

describe('模型调用观测', () => {
  it('并发请求的关联标识不会串到其他请求', async () => {
    const records: LlmCallRecord[] = []
    const sink = { save: async (record: LlmCallRecord) => { records.push(record) } }
    await Promise.all(['one', 'two'].map(messageId => runWithObservation({ sink, messageId }, async () => {
      await observeCall({ purpose: 'classify', provider: 'test', model: 'm', requestPayload: { text: messageId } }, async () => {
        await new Promise(resolve => setTimeout(resolve, messageId === 'one' ? 5 : 1))
        return { value: messageId, responsePayload: { content: messageId } }
      })
    })))
    expect(records.map(record => [record.messageId, record.requestPayload.text]).sort()).toEqual([['one', 'one'], ['two', 'two']])
  })
  it('存储失败不影响返回值', async () => {
    const result = await runWithObservation({ sink: { save: async () => { throw new Error('offline') } } }, () =>
      observeCall({ purpose: 'generate', provider: 'test', model: 'm', requestPayload: {} }, async () => ({ value: 'ok' })))
    expect(result).toBe('ok')
  })
})
