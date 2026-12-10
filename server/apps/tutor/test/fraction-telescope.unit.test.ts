/** 分数裂项模板：只接受可确定的相邻分母求和，结果由算核计算。 */
import { describe, expect, it } from 'vitest'
import { buildFractionTelescopeScript, extractFractionTelescopeParams } from '../src/animation/templates/fraction-telescope'
import { simulateScene } from '../src/animation/scene-simulator'

describe('分数裂项模板', () => {
  it('具体两项：保留原题边界并用算核得到约分后的结果', () => {
    const params = extractFractionTelescopeParams('计算 1/(2×3) + 1/(3×4)')
    expect(params).toEqual({ start: 2, end: 3 })
    const script = buildFractionTelescopeScript(params!, '计算 1/(2×3) + 1/(3×4)', 'fp')
    expect(script.figures.filter((figure) => figure.kind === 'label').length).toBeGreaterThan(0)
    expect(JSON.stringify(script.figures)).toContain('1/4')
    expect(simulateScene(script).ok).toBe(true)
  })

  it('整数范围扫描：结论与逐项求和一致', () => {
    for (let start = 1; start <= 99; start += 1) {
      for (let end = start + 1; end <= 99; end += 1) {
        const script = buildFractionTelescopeScript({ start, end }, '题面', 'fp')
        const result = script.figures.find((figure) => figure.id === 'result')
        expect(result?.kind).toBe('label')
        if (!result || result.kind !== 'label') throw new Error('缺少结果标签')
        const match = result.text.match(/= (\d+)\/(\d+)$/)
        expect(match).not.toBeNull()
        let sum = 0
        for (let current = start; current <= end; current += 1) {
          sum += 1 / (current * (current + 1))
        }
        expect(Number(match![1]) / Number(match![2])).toBeCloseTo(sum, 12)
        expect(simulateScene(script).ok).toBe(true)
      }
    }
  })

  it('连续多项的省略号可确定范围', () => {
    expect(extractFractionTelescopeParams('示例：计算 1/(1×2) + 1/(2×3) + … + 1/(9×10)')).toEqual({ start: 1, end: 9 })
  })

  it('不连续、非相邻分母或含未知运算不能硬凑', () => {
    expect(extractFractionTelescopeParams('1/(2×3) + 1/(4×5)')).toBeNull()
    expect(extractFractionTelescopeParams('1/(2×4) + 1/(4×5)')).toBeNull()
    expect(extractFractionTelescopeParams('1/(2×3) - 1/(3×4)')).toBeNull()
    expect(extractFractionTelescopeParams('1/(2×3) + x + 1/(3×4)')).toBeNull()
    expect(extractFractionTelescopeParams('1/(2×3) + 1/(3×4) + 1/5')).toBeNull()
    expect(extractFractionTelescopeParams('1/5 + 1/(2×3) + 1/(3×4)')).toBeNull()
    expect(extractFractionTelescopeParams('1/(1×2) + 1/(3×4) + … + 1/(9×10)')).toBeNull()
    expect(extractFractionTelescopeParams('1/(1×2) + … + 1/(3×4) + 1/(5×6)')).toBeNull()
    expect(extractFractionTelescopeParams('(1/(2×3) + 1/(3×4)) × 2')).toBeNull()
    expect(extractFractionTelescopeParams('2 × (1/(2×3) + 1/(3×4))')).toBeNull()
    expect(extractFractionTelescopeParams('计算 1/(2×3) + 1/(3×4)，再减去 1/2')).toBeNull()
    expect(extractFractionTelescopeParams('1/(2×3) + 1/(3×4)，再乘以 2')).toBeNull()
  })
})
