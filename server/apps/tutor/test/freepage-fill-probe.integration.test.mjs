/** 离线填充探针真浏览器回归：固定样例的采样结果，不作为任何通用质量阈值。 */
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { describe, expect, it } from 'vitest'

const executeFile = promisify(execFile)

async function measure(relativePath, stage, selector) {
  const { stdout } = await executeFile(process.execPath, [
    'scripts/freepage-fill-probe.mjs', `../../../docs/research/${relativePath}`, String(stage), selector,
  ], { timeout: 40_000 })
  return JSON.parse(stdout)
}

describe('自由页离线填充证据探针', () => {
  it('交错三角形正例：16 块覆盖约 94%，没有正面积重叠', async () => {
    const result = await measure('S23-对象登记离线试验/prototype.html', 0, '[data-object-id]')
    expect(result.count).toBe(16)
    expect(result.coverage).toBeGreaterThan(0.93)
    expect(result.coverage).toBeLessThan(0.96)
    expect(result.overlap).toBe(0)
  })

  it('模型拼合反例：16 片没有重叠但存在大量空隙', async () => {
    const result = await measure('S23-自由页影子试跑样片/离线反馈试验/circle-gap.html', 3, '#rect16 > path')
    expect(result.count).toBe(16)
    expect(result.coverage).toBeGreaterThan(0.5)
    expect(result.coverage).toBeLessThan(0.6)
    expect(result.overlap).toBe(0)
  })
})
