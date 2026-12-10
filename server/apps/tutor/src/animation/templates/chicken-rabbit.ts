/**
 * 鸡兔同笼模板（S18 拍板 #9 的模板快道）：params + 题面 → SceneScript 纯函数。
 *
 * 讲解词沿打样的口语口径（假设→找差→换回来，念「乘/加」），数值全部由算核
 * solveChickenRabbit 得出后以常量写进命令与断言——模板只做编排，不做算术。
 */
import type { SceneScript } from '@learna/contracts'
import { solveChickenRabbit, type KernelResult } from '../math-kernels'

export const CHICKEN_RABBIT_MODEL = 'chicken-rabbit'

/** 滑杆域（打样口径）：头 4–12，脚随头数 [2h, 4h] 偶数步进。 */
export const HEADS_RANGE = { min: 4, max: 12 } as const

export interface ChickenRabbitParams {
  heads: number
  legs: number
}

/** 模板入参校验：不合法直接拒绝（上层落兜底梯，绝不硬凑）。 */
export function validateChickenRabbitParams(params: ChickenRabbitParams): KernelResult<ChickenRabbitParams> {
  const solved = solveChickenRabbit(params.heads, params.legs)
  if (!solved.ok) return solved
  return { ok: true, value: params }
}

export function buildChickenRabbitScript(
  params: ChickenRabbitParams,
  problemText: string,
  fingerprint: string,
): SceneScript {
  const { heads, legs } = params
  const solved = solveChickenRabbit(heads, legs)
  // build 前必须先过 validate；这里再兜一道（防御性，直接抛而不是出坏脚本）
  if (!solved.ok) throw new Error(`CHICKEN_RABBIT_PARAMS_INVALID: ${solved.reason}`)
  const { chickens, rabbits } = solved.value
  const assume = heads * 2
  const deficit = legs - assume

  return {
    version: 1,
    meta: {
      model: CHICKEN_RABBIT_MODEL,
      fingerprint,
      title: '鸡兔同笼 · 动画讲解',
      problemText,
    },
    params: { heads, legs },
    figures: [
      // 通用镜像：模板插件画富视觉（鸡/兔形状），figures 是 Verifier 模拟用的数学记录；
      // counter 同时是页面上 chips 的读数来源（头/脚/已换兔）
      { id: 'headCount', kind: 'counter', x: 0, y: 0, label: '头', value: heads },
      { id: 'legTotal', kind: 'counter', x: 0, y: 0, label: '脚', value: '?' },
      { id: 'swapCount', kind: 'counter', x: 0, y: 0, label: '已换兔', value: 0 },
    ],
    stages: [
      {
        id: 's0-intro',
        narration: `笼子里有 ${heads} 个头、${legs} 只脚。鸡两只脚，兔四只脚。先做个大胆的假设：假设全是鸡。`,
        commands: [
          { op: 'setProp', target: 'legTotal', prop: 'value', value: '?' },
          { op: 'setVar', name: 'swapped', value: 0 },
        ],
        asserts: [],
      },
      {
        id: 's1-assume',
        narration: `假设笼子里全都是鸡。每只鸡两只脚，脚一共是 ${heads} 乘 2 等于 ${assume} 只。`,
        commands: [
          { op: 'setProp', target: 'legTotal', prop: 'value', value: assume },
          { op: 'setVar', name: 'assumeLegs', value: assume },
        ],
        asserts: [{ kind: 'equals', actual: { kind: 'state', name: 'assumeLegs' }, expected: { kind: 'const', value: assume }, label: '全鸡假设的脚数' }],
      },
      {
        id: 's2-deficit',
        narration: `可是笼子里其实有 ${legs} 只脚，比 ${assume} 多出 ${deficit} 只。多出来的脚只能是兔子的——每把一只兔当成鸡，就少算了 2 只脚。`,
        commands: [
          { op: 'setProp', target: 'legTotal', prop: 'value', value: legs },
          { op: 'setVar', name: 'deficit', value: deficit },
        ],
        asserts: [
          { kind: 'equals', actual: { kind: 'state', name: 'deficit' }, expected: { kind: 'const', value: deficit }, label: '脚数差' },
          { kind: 'integer', actual: { kind: 'state', name: 'deficit' }, label: '脚数差是偶数' },
        ],
      },
      {
        id: 's3-swap',
        narration: `每把一只鸡换成兔，脚就多 2 只。缺 ${deficit} 只脚，就要换 ${deficit} 除以 2 等于 ${rabbits} 次。来，动手换！`,
        commands: [
          { op: 'setVar', name: 'rabbits', value: rabbits },
          { op: 'setVar', name: 'chickens', value: chickens },
        ],
        asserts: [
          { kind: 'integer', actual: { kind: 'state', name: 'rabbits' }, label: '兔数是整数' },
          { kind: 'equals', actual: { kind: 'state', name: 'rabbits' }, expected: { kind: 'const', value: rabbits }, label: '兔数与算核一致' },
          { kind: 'equals', actual: { kind: 'state', name: 'chickens' }, expected: { kind: 'const', value: chickens }, label: '鸡数与算核一致' },
        ],
      },
      {
        id: 's4-conclusion',
        narration: `换完了！兔有 ${rabbits} 只，鸡有 ${chickens} 只。验算：${chickens} 乘 2 加 ${rabbits} 乘 4 等于 ${legs}，和题目一样。记住这个套路：假设，找差，换回来。`,
        commands: [
          { op: 'setProp', target: 'swapCount', prop: 'value', value: rabbits },
          { op: 'setProp', target: 'legTotal', prop: 'value', value: legs },
          { op: 'setVar', name: 'legTotal', value: legs },
        ],
        asserts: [
          { kind: 'equals', actual: { kind: 'state', name: 'legTotal' }, expected: { kind: 'param', name: 'legs' }, label: '换完脚数等于题面' },
        ],
      },
    ],
    interactions: [
      { type: 'slider', target: 'heads', constraint: { kind: 'range', min: HEADS_RANGE.min, max: HEADS_RANGE.max, step: 1 } },
      {
        type: 'slider',
        target: 'legs',
        constraint: { kind: 'range', min: heads * 2, max: heads * 4, step: 2 },
      },
    ],
  }
}
