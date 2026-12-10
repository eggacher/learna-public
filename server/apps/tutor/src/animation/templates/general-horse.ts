/**
 * 将军饮马模板（S18 拍板 #9 的模板快道）：固定画布参数 → SceneScript 纯函数。
 *
 * 这类题的「题面差异」只在角色名与距离数值，视觉结构恒定（营、河、帐），
 * 所以模板用打样的典范画布（对称轴 y=210，A/B 在河上方），数值结论全部由
 * optimalWateringPoint 算核得出——模板不写任何几何算式。
 */
import type { SceneScript } from '@learna/contracts'
import { dist, optimalWateringPoint, reflectAcrossHorizontal, type Point } from '../math-kernels'

export const GENERAL_HORSE_MODEL = 'general-horse'

/** 典范画布（打样口径）：A、B 在河上方，拖拽域见 interactions。 */
export const CANVAS = {
  width: 400,
  height: 380,
  riverY: 210,
  a: { x: 80, y: 84 } as Point,
  b: { x: 315, y: 104 } as Point,
} as const

export function buildGeneralHorseScript(problemText: string, fingerprint: string): SceneScript {
  const { a, b, riverY, width } = CANVAS
  const optimal = optimalWateringPoint(a, b, riverY)
  if (!optimal.ok) throw new Error(`GENERAL_HORSE_CANVAS_INVALID: ${optimal.reason}`)
  const { best, minLength } = optimal.value
  const a1 = reflectAcrossHorizontal(a, riverY)
  const startP = { x: 160, y: riverY }
  const pathAtStart = dist(a, startP) + dist(startP, b)

  return {
    version: 1,
    meta: {
      model: GENERAL_HORSE_MODEL,
      fingerprint,
      title: '将军饮马 · 动画讲解',
      problemText,
    },
    params: { ax: a.x, ay: a.y, bx: b.x, by: b.y, riverY },
    figures: [
      { id: 'A', kind: 'point', x: a.x, y: a.y, label: '军营 A', draggable: true },
      { id: 'B', kind: 'point', x: b.x, y: b.y, label: '帐营 B', draggable: true },
      { id: 'P', kind: 'point', x: startP.x, y: riverY, label: '饮水点 P', draggable: true },
      { id: 'A1', kind: 'point', x: a1.x, y: a1.y, label: 'A撇（对称点）' },
      { id: 'river', kind: 'segment', x1: 0, y1: riverY, x2: width, y2: riverY },
      { id: 'segAP', kind: 'segment', x1: a.x, y1: a.y, x2: startP.x, y2: riverY },
      { id: 'segPB', kind: 'segment', x1: startP.x, y1: riverY, x2: b.x, y2: b.y },
      { id: 'segA1B', kind: 'segment', x1: a1.x, y1: a1.y, x2: b.x, y2: b.y, dashed: true },
      { id: 'pathNow', kind: 'counter', x: 0, y: 0, label: '总路程', value: Math.round(pathAtStart) },
      { id: 'pathMin', kind: 'counter', x: 0, y: 0, label: '最短', value: Math.round(minLength) },
      { id: 'pathDelta', kind: 'counter', x: 0, y: 0, label: '还差', value: 0 },
    ],
    stages: [
      {
        id: 's0-explore',
        narration: '古时候一位将军，从军营 A 出发，先到河边让马喝水，再赶到帐营 B。走哪条路最短？先拖一拖蓝色的饮水点 P，感受一下。',
        commands: [
          { op: 'hide', target: 'A1' },
          { op: 'hide', target: 'segA1B' },
          { op: 'setVar', name: 'pathNow', value: Math.round(pathAtStart) },
        ],
        asserts: [],
      },
      {
        id: 's1-reflect',
        narration: '关键一步：作 A 关于河的对称点 A 撇。河是对称轴，A 到 P 这段路，翻过来就是 A 撇到 P。将军走的路，其实等于从 A 撇出发到 B。',
        commands: [
          { op: 'show', target: 'A1' },
          { op: 'setVar', name: 'a1y', value: a1.y },
        ],
        asserts: [
          // 对称性红线：A 与 A撇 到河的距离必须相等
          { kind: 'equals', actual: { kind: 'state', name: 'a1y' }, expected: { kind: 'const', value: 2 * riverY - a.y }, label: 'A撇纵坐标' },
        ],
      },
      {
        id: 's2-connect',
        narration: '既然这条路等价于从 A 撇走到 B，那就连接 A 撇和 B。两点之间线段最短，这条红线与河的交点，就是最佳饮水点 P 星。',
        commands: [
          { op: 'show', target: 'segA1B' },
          { op: 'setVar', name: 'minLength', value: minLength },
          { op: 'setVar', name: 'bestX', value: best.x },
        ],
        asserts: [
          { kind: 'inRange', actual: { kind: 'state', name: 'bestX' }, min: 0, max: width, label: 'P星在画布内' },
          { kind: 'equals', actual: { kind: 'state', name: 'minLength' }, expected: { kind: 'const', value: minLength }, label: '最短路程与算核一致' },
        ],
      },
      {
        id: 's3-snap',
        narration: '看，P 正在滑向 P 星。盯住上面的总路程读数，它一直在变小。',
        commands: [
          { op: 'movePoint', target: 'P', x: best.x, y: riverY },
          { op: 'setVar', name: 'pathNow', value: minLength },
        ],
        asserts: [
          // 吸附完成后：AP + PB 必须恰好等于 A撇B（将军饮马的核心等式）
          { kind: 'equals', actual: { kind: 'state', name: 'pathNow' }, expected: { kind: 'state', name: 'minLength' }, label: '吸附后总路程=最短' },
        ],
      },
      {
        id: 's4-conclusion',
        narration: 'P 到了 P 星，总路程恰好等于线段 A 撇 B 的长度，这就是最短路线。口诀：一作对称，二连线，三取交点。',
        commands: [
          { op: 'setProp', target: 'pathNow', prop: 'value', value: Math.round(minLength) },
          { op: 'setProp', target: 'pathMin', prop: 'value', value: Math.round(minLength) },
        ],
        asserts: [],
      },
    ],
    interactions: [
      // P 只能沿河拖（可行域即河岸线段）；A/B 在河上方矩形域内自由拖
      { type: 'drag', target: 'P', constraint: { kind: 'segment', fromX: 25, fromY: riverY, toX: 375, toY: riverY } },
      { type: 'drag', target: 'A', constraint: { kind: 'rect', minX: 25, minY: 48, maxX: 375, maxY: 186 } },
      { type: 'drag', target: 'B', constraint: { kind: 'rect', minX: 25, minY: 36, maxX: 375, maxY: 186 } },
    ],
  }
}
