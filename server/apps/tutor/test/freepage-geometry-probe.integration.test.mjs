/** 离线几何证据探针的真浏览器回归：只验证观测结果，不把几何量当成数学判定。 */
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { describe, expect, it } from 'vitest'

const executeFile = promisify(execFile)
const samples = '../../../docs/research/S23-自由页影子试跑样片'

async function probe(relativePath, stage, selectors) {
  const { stdout } = await executeFile(process.execPath, [
    'scripts/freepage-geometry-probe.mjs', `${samples}/${relativePath}`, String(stage), ...selectors,
  ], { timeout: 40_000 })
  return JSON.parse(stdout)
}

describe('自由页离线几何证据探针', () => {
  it('圆面积反例仍有 16 个可见对象：数量正确不等于图形关系正确', async () => {
    const data = await probe('新版复测/circle-area-v4.html', 3, ['#sectors2 > *'])
    expect(data.records[0].count).toBe(16)
    expect(data.records[0].visibleCount).toBe(16)
  })

  it('植树候选：真实 DOM 可观察到 21 个树元素和 20 个间隔元素', async () => {
    const data = await probe('视觉关系试验/tree-plan-review.html', 4, ['#trees > g', '#intervals > *'])
    expect(data.records.map((record) => record.visibleCount)).toEqual([21, 20])
  })

  it('相遇候选：实际坐标按 200:160 放置，不按截图误判为中点', async () => {
    const data = await probe('视觉关系试验/meeting-plan-overlap.html', 3, ['#road', '#carA', '#carB'])
    const [road, carA, carB] = data.records.map((record) => record.elements[0].box)
    expect(carA).toEqual(carB)
    const carCenter = (carA.left + carA.right) / 2
    expect((carCenter - road.left) / (road.right - road.left)).toBeCloseTo(200 / 360, 4)
  })
})
