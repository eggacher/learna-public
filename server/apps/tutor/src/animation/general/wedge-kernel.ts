/**
 * 等角分片贴边算核（S18 通用道）：共用中心的等角分块沿等长的边反向贴合、排成上下两排，并逐条核对接缝。
 *
 * 姿态由这里解算，模型只声明「哪两条边贴合、哪条边保持水平、往哪边推进」——
 * 研究里让模型自己算每片的平移和旋转，它会把所有块放在同一位置。
 */

/** 一块的姿态：尖端（原来的中心）的位置 x、y，以及绕尖端转过的角度（度，逆时针为正） */
export type WedgePose = [number, number, number]

export type Vertex = [number, number]

export interface StripObservation {
  ok: boolean
  /** 通过时：单排的底边长、两排的间距、两两贴合的接缝数 */
  base?: number
  height?: number
  paired?: number
  /** 不通过时：给模型看的原因 */
  reason?: string
}

type Edge = [Vertex, Vertex]

const edgeOf = (polygon: Vertex[], index: number): Edge => [polygon[index], polygon[(index + 1) % polygon.length]]
const lengthOf = ([a, b]: Edge): number => Math.hypot(b[1] - a[1], b[0] - a[0])
const angleOf = ([a, b]: Edge): number => Math.atan2(b[1] - a[1], b[0] - a[0])
const centerXOf = (polygon: Vertex[]): number => polygon.reduce((sum, vertex) => sum + vertex[0], 0) / polygon.length

function isEdgeList(list: unknown): list is number[] {
  return Array.isArray(list) && list.length > 0 && list.every((edge) => Number.isInteger(edge) && edge >= 0 && edge <= 2)
}

/**
 * 沿等长反向边逐块拼接：每一块贴到上一块上，指定的边保持水平，整体朝 direction 推进。
 * 局部形状是「尖端在原点、外边在上」的三角形骨架；排出来是上排朝上、下排朝下的条带。
 */
export function joinPieces(local: Vertex[], count: number, joins: number[], level: number[], direction: 1 | -1): { vertices: Vertex[][]; poses: WedgePose[] } {
  if (!Number.isInteger(count) || count < 2 || count > 96 || ![1, -1].includes(direction) || !isEdgeList(joins) || !isEdgeList(level)) {
    throw new Error('贴边与外边约束无效')
  }
  const clashing = joins.filter((edge) => level.includes(edge))
  if (clashing.length > 0) {
    throw new Error(`贴边与外边不能同号：边 ${clashing.join('、')} 不能既用来贴合又要求保持水平`)
  }
  const vertices: Vertex[][] = [local]
  const poses: WedgePose[] = [[0, 0, 0]]
  while (vertices.length < count) {
    const last = vertices[vertices.length - 1]
    const choices: { next: Vertex[]; pose: WedgePose; progress: number }[] = []
    for (const i of joins) {
      for (const j of joins) {
        const ab = edgeOf(last, i)
        const cd = edgeOf(local, j)
        if (Math.abs(lengthOf(ab) - lengthOf(cd)) > 1e-8) {
          continue
        }
        const theta = angleOf([ab[1], ab[0]]) - angleOf(cd)
        const cos = Math.cos(theta)
        const sin = Math.sin(theta)
        const x = ab[1][0] - cos * cd[0][0] + sin * cd[0][1]
        const y = ab[1][1] - sin * cd[0][0] - cos * cd[0][1]
        const next = local.map(([a, b]): Vertex => [x + cos * a - sin * b, y + sin * a + cos * b])
        const progress = direction * (centerXOf(next) - centerXOf(last))
        const levelHorizontal = level.every((k) => {
          const edge = edgeOf(next, k)
          return Math.abs(edge[0][1] - edge[1][1]) < 1e-8
        })
        if (progress > 1e-8 && levelHorizontal) {
          choices.push({ next, pose: [x, y, (theta * 180) / Math.PI], progress })
        }
      }
    }
    choices.sort((a, b) => b.progress - a.progress)
    if (choices.length === 0) {
      throw new Error(`第 ${vertices.length + 1} 块找不到满足贴边和边界方向的姿态`)
    }
    vertices.push(choices[0].next)
    poses.push(choices[0].pose)
  }
  return { vertices, poses }
}

/**
 * 由各块的实际姿态反推排出来的样子，只认横向条带：外弦要水平、同排要首尾相接、径向边要两两重合。
 * 不替模型补排法；排得不对就说哪不对。
 */
export function inspectStrip(count: number, radius: number, poses: WedgePose[]): StripObservation {
  if (!Number.isInteger(count) || count < 4 || count > 96 || count % 2 !== 0 || !Number.isFinite(radius) || radius <= 0 || poses.length !== count) {
    return { ok: false, reason: '分片参数非法' }
  }
  const halfChord = radius * Math.sin(Math.PI / count)
  const rise = radius * Math.cos(Math.PI / count)
  const snap = (value: number): number => Math.round((value / radius) * 1e7)
  const edges = new Map<string, number>()
  const rows = new Map<number, [number, number][]>()
  for (const [x, y, degrees] of poses) {
    if (![x, y, degrees].every(Number.isFinite)) {
      return { ok: false, reason: '姿态不是有限数' }
    }
    const theta = (degrees * Math.PI) / 180
    const cos = Math.cos(theta)
    const sin = Math.sin(theta)
    const ends = [-halfChord, halfChord].map((a) => [x + a * cos - rise * sin, y + a * sin + rise * cos])
    if (snap(ends[0][1] - ends[1][1]) !== 0) {
      return { ok: false, reason: '外弦未形成水平边界' }
    }
    const row = snap(ends[0][1])
    rows.set(row, [...(rows.get(row) ?? []), ends.map((end) => end[0]).sort((a, b) => a - b) as [number, number]])
    for (const end of ends) {
      const key = [
        [x, y],
        end,
      ]
        .map((point) => point.map(snap).join(':'))
        .sort()
        .join('/')
      edges.set(key, (edges.get(key) ?? 0) + 1)
    }
  }
  for (const intervals of rows.values()) {
    intervals.sort((a, b) => a[0] - b[0])
    if (intervals.length !== count / 2 || intervals.some((segment, index) => index > 0 && Math.abs(segment[0] - intervals[index - 1][1]) > radius * 1e-6)) {
      return { ok: false, reason: '同排外弦数量不对，或有缺口、重叠' }
    }
  }
  const paired = [...edges.values()].filter((times) => times === 2).length
  const rowKeys = [...rows.keys()]
  if (rows.size !== 2 || paired !== count - 1 || Math.abs(Math.abs(rowKeys[0] - rowKeys[1]) - snap(rise)) > 1) {
    return { ok: false, reason: `实际弦排 ${rows.size}，重合径向接缝 ${paired}/${count - 1}` }
  }
  return { ok: true, base: count * halfChord, height: rise, paired }
}

/** 一块扇形的局部顶点：尖端在原点，外边的两个端点在上方。 */
export function sectorSkeleton(count: number, radius: number): Vertex[] {
  return [
    [0, 0],
    [radius * Math.sin(Math.PI / count), radius * Math.cos(Math.PI / count)],
    [-radius * Math.sin(Math.PI / count), radius * Math.cos(Math.PI / count)],
  ]
}
