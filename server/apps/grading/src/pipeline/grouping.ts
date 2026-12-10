/**
 * 切题框的规则后处理：切题检测器给的是「墨迹块」，不是题目。
 * 这里把碎块整理成可批改的题框：去重、按阅读顺序排、把同一题的续行并起来。
 *
 * 只用几何规则，不调模型：模型候选框每轮随机波动（study-agent 八轮修复教训），
 * 用模型去补烂框越补越乱。规则做不到的（漏题、多框）交给孩子重拍。
 */
import type { DetectedBox } from './ports'

/** 一页最多保留的题数：防止异常切题把整页碎成上百块，直接把调用费打爆。 */
export const MAX_FRAMES = 40
/** 与另一个框重合超过 80% 视为同一块墨迹的重复检测。 */
const DUPLICATE_IOU = 0.8
/**
 * 行内合并：垂直缝隙不超过前一块高度的 12%，且水平重叠超过 50%。
 *
 * 阈值从 35% 收到 12% 是实测结论（2026-10-30 百度整页打样）：相邻两题的缝隙
 * 约为前一块高度的 13.6%（如 235–338 与 352–462 两题，缝 14px / 高 103px），
 * 35% 会把整页五题并成一题；而真正的折行缝隙基本为 0，12% 足够兜住。
 */
const MERGE_GAP_RATIO = 0.12
const MERGE_OVERLAP_RATIO = 0.5

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value))

function normalize(box: DetectedBox): DetectedBox | null {
  // 按边界裁剪而不是只裁宽高：x=-5 宽 60 的框右边界是 55，不能变成 60 宽。
  const x = clamp(box.x, 0, 100)
  const y = clamp(box.y, 0, 100)
  const right = clamp(box.x + box.width, 0, 100)
  const bottom = clamp(box.y + box.height, 0, 100)
  const width = right - x
  const height = bottom - y
  if (width <= 0 || height <= 0) return null
  return { x, y, width, height }
}

const area = (box: DetectedBox): number => box.width * box.height

function intersection(a: DetectedBox, b: DetectedBox): number {
  const left = Math.max(a.x, b.x)
  const top = Math.max(a.y, b.y)
  const right = Math.min(a.x + a.width, b.x + b.width)
  const bottom = Math.min(a.y + a.height, b.y + b.height)
  if (right <= left || bottom <= top) return 0
  return (right - left) * (bottom - top)
}

function iou(a: DetectedBox, b: DetectedBox): number {
  const overlap = intersection(a, b)
  return overlap / (area(a) + area(b) - overlap)
}

/** 上下相邻且左右对齐的两块更可能是同一题的续行。 */
export function sameQuestionLine(box: DetectedBox, next: DetectedBox): boolean {
  const gap = next.y - (box.y + box.height)
  if (gap > box.height * MERGE_GAP_RATIO) return false
  const overlap = intersection(
    { ...box, y: next.y, height: next.height },
    next,
  )
  return overlap >= Math.min(box.width, next.width) * next.height * MERGE_OVERLAP_RATIO
}

function merge(box: DetectedBox, next: DetectedBox): DetectedBox {
  const left = Math.min(box.x, next.x)
  const top = Math.min(box.y, next.y)
  const right = Math.max(box.x + box.width, next.x + next.width)
  const bottom = Math.max(box.y + box.height, next.y + next.height)
  return { x: left, y: top, width: right - left, height: bottom - top }
}

/** 阅读顺序：单栏页按行读，多栏页按栏读（左栏读完再右栏）。 */
function readingOrder(boxes: DetectedBox[]): DetectedBox[] {
  const columns = columnClusters(boxes)
  if (columns.length === 0) {
    return rowsOf(boxes).flatMap((row) => row.sort((a, b) => a.x - b.x))
  }
  // 跨栏框（比如页顶的通栏说明）自成一类，按它自己的 y 参与排序，
  // 否则通栏框会把分栏判定带偏或者被排到栏中间去。
  // 注意必须遍历「所有框」分派归属：只遍历各栏成员会把跨栏框静默丢掉。
  const groups: DetectedBox[][] = columns.map((): DetectedBox[] => [])
  const spanning: DetectedBox[][] = []
  for (const box of boxes) {
    const index = columns.findIndex((column) => belongsTo(box, column))
    if (index >= 0) groups[index]!.push(box)
    else spanning.push([box])
  }
  groups.push(...spanning)
  return groups
    .map((group) => ({ group, top: Math.min(...group.map((box) => box.y)) }))
    .sort((a, b) => {
      // 顶部相差不到整页高度 12% 视为同一带，带内左先右后。
      const withinBand = Math.abs(a.top - b.top) <= READING_BAND_TOLERANCE
      if (!withinBand) return a.top - b.top
      return Math.min(...a.group.map((box) => box.x)) - Math.min(...b.group.map((box) => box.x))
    })
    .flatMap(({ group }) => [...group].sort((a, b) => a.y - b.y || a.x - b.x))
}

/**
 * 栏内判定：框的横向范围基本落在栏范围内。
 * 用「包住」而不是「中心落入」：通栏框的中心可能刚好落在左栏区间里，
 * 那样会被当成左栏成员，结果它比栏宽、反而被挤出分组。
 */
function belongsTo(box: DetectedBox, column: DetectedBox[]): boolean {
  const left = Math.min(...column.map((item) => item.x))
  const right = Math.max(...column.map((item) => item.x + item.width))
  return box.x >= left - COLUMN_TOLERANCE && box.x + box.width <= right + COLUMN_TOLERANCE
}

/** 同一行：纵向中心相近。 */
function rowsOf(boxes: DetectedBox[]): DetectedBox[][] {
  const sorted = [...boxes].sort((a, b) => a.y - b.y || a.x - b.x)
  const rows: DetectedBox[][] = []
  for (const box of sorted) {
    const center = box.y + box.height / 2
    const row = rows.find((candidate) => {
      const first = candidate[0]!
      const rowCenter = first.y + first.height / 2
      return Math.abs(rowCenter - center) < Math.min(first.height, box.height) / 2
    })
    if (row) row.push(box)
    else rows.push([box])
  }
  return rows
}

/** 左边界相差不超过整页宽度 8% 的框算同一栏。 */
const COLUMN_TOLERANCE = 8
/** 栏组之间顶部相差不超过整页高度 12% 时按左右顺序排。 */
const READING_BAND_TOLERANCE = 12
/** 宽度超过整页 60% 的框视为跨栏框，不参与「分栏」判定。 */
const SPANNING_WIDTH_RATIO = 60

/**
 * 分栏判定要保守：只看「窄框」的左边界，至少两栏、每栏至少两个、且水平不重叠，
 * 才认为这是双栏排版。不满足就当单栏（保持按行读的行为，避免误伤普通试卷）。
 */
function columnClusters(boxes: DetectedBox[]): DetectedBox[][] {
  const narrow = boxes.filter((box) => box.width < SPANNING_WIDTH_RATIO)
  const byLeft = [...narrow].sort((a, b) => a.x - b.x)
  const clusters: DetectedBox[][] = []
  for (const box of byLeft) {
    const last = clusters[clusters.length - 1]
    const anchor = last?.[0]?.x
    if (last && anchor !== undefined && Math.abs(box.x - anchor) <= COLUMN_TOLERANCE) {
      last.push(box)
    } else {
      clusters.push([box])
    }
  }
  if (clusters.length < 2) return []
  if (clusters.some((cluster) => cluster.length < 2)) return []
  for (let i = 1; i < clusters.length; i += 1) {
    const leftMaxRight = Math.max(...clusters[i - 1]!.map((box) => box.x + box.width))
    const rightMinLeft = Math.min(...clusters[i]!.map((box) => box.x))
    // 上一栏的右边界压到下一栏左边界里，说明不是并列两栏，宁可当单栏。
    if (leftMaxRight > rightMinLeft + 2) return []
  }
  return clusters
}

/**
 * 规则重分组主流程。输入顺序不保证，输出为阅读顺序。
 * 返回 null 表示这一页没有可用题框（调用方按失败处理，不能给出空报告）。
 */
export function regroupBoxes(
  detected: DetectedBox[],
  options: { mergeLines?: boolean } = {},
): DetectedBox[] | null {
  const normalized = detected.map(normalize).filter((box): box is DetectedBox => box !== null)
  if (normalized.length === 0) return null

  // 去重：面积小的那个被面积大的吸收，保留大框以免裁掉题干。
  const deduped: DetectedBox[] = []
  for (const box of [...normalized].sort((a, b) => area(b) - area(a))) {
    if (deduped.some((kept) => iou(kept, box) > DUPLICATE_IOU)) continue
    deduped.push(box)
  }

  const ordered = readingOrder(deduped)
  // 默认不合并：百度试卷切题按「整题」返回（实测 5/5 正确），再按几何合并会
  // 把间距只有 5px 的相邻两题并成一题，后面的题全部错位。
  // 只有对接「按行/按块」切题的供应商时才打开 mergeLines。
  // 数量超限时不能静默丢掉后面的题，交由流水线提示重新拍摄。
  if (!options.mergeLines) return ordered.length > MAX_FRAMES ? null : ordered
  const merged: DetectedBox[] = []
  for (const box of ordered) {
    const last = merged[merged.length - 1]
    if (last && sameQuestionLine(last, box)) merged[merged.length - 1] = merge(last, box)
    else merged.push(box)
  }

  return merged.length > MAX_FRAMES ? null : merged
}

/** 重分组后的框与原始切题结果的配对：取重叠最多的那道题图，不要自己再裁。 */
export function pickCutIndex<T extends { box: DetectedBox }>(target: DetectedBox, cuts: T[]): number {
  let best = -1
  let bestScore = 0
  cuts.forEach((cut, index) => {
    const score = intersection(target, cut.box)
    if (score > bestScore) {
      bestScore = score
      best = index
    }
  })
  return best === -1 ? 0 : best
}
