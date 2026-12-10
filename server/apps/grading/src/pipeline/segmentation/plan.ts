/** 校验内容覆盖与题目归属，生成单页多区域切题规划；不猜测 OCR 未提供的语义。 */
import type { DetectedBox } from '../ports'
import type { PageSegmentationInput, PlannedQuestion, QuestionCandidate, SegmentationPlan } from './types'

function isValidBox(box: DetectedBox): boolean {
  return [box.x, box.y, box.width, box.height].every(Number.isFinite) &&
    box.x >= 0 && box.y >= 0 && box.width > 0 && box.height > 0 &&
    box.x + box.width <= 100 && box.y + box.height <= 100
}

function overlaps(first: DetectedBox, second: DetectedBox): boolean {
  return first.x < second.x + second.width && second.x < first.x + first.width &&
    first.y < second.y + second.height && second.y < first.y + first.height
}

export function planPageSegmentation(input: PageSegmentationInput): SegmentationPlan {
  const reasons = new Set<string>()
  const blocks = new Map(input.blocks.map((block) => [block.id, block]))
  const candidates = new Map(input.candidates.map((candidate) => [candidate.id, candidate]))
  if (input.coverage !== 'complete') {
    reasons.add('内容覆盖尚未确认')
  }
  if (blocks.size !== input.blocks.length || candidates.size !== input.candidates.length) {
    reasons.add('内容块或题目 ID 重复')
  }
  for (const block of input.blocks) {
    if (!block.id || !isValidBox(block.box)) {
      reasons.add('内容块 ID 或坐标无效')
    }
  }
  const owners = new Map<string, string>()
  const usedMaterials = new Set<string>()
  const questions: PlannedQuestion[] = []
  const examples: PlannedQuestion[] = []
  const orders = new Set<number>()

  for (const candidate of input.candidates) {
    if (!candidate.id || !Number.isFinite(candidate.order) || orders.has(candidate.order)) {
      reasons.add('题目 ID 或阅读顺序无效')
    }
    orders.add(candidate.order)
    const ancestry = collectAncestry(candidate, candidates, reasons)
    if (candidate.independence === 'unknown') {
      reasons.add(`题目独立性不明：${candidate.id}`)
    }
    if (candidate.independence === 'dependent' && !candidate.parentId) {
      reasons.add(`依附题缺少父题：${candidate.id}`)
    }
    // 依附的小空或推导步骤归到最近的独立父题，避免按题号机械拆分。
    const owner = ancestry.find((ancestor) => ancestor.independence === 'independent')
    if (!owner) {
      reasons.add(`没有独立作答单元：${candidate.id}`)
      continue
    }
    if (owner.role !== candidate.role) {
      reasons.add(`例题与作答归属冲突：${candidate.id}`)
    }
    const destination = owner.role === 'example' ? examples : questions
    let planned = destination.find((question) => question.id === owner.id)
    if (!planned) {
      planned = { id: owner.id, regions: [], materialIds: [] }
      destination.push(planned)
    }
    for (const blockId of candidate.blockIds) {
      const block = blocks.get(blockId)
      if (!block || block.kind !== 'content') {
        reasons.add(`作答内容引用无效：${blockId}`)
        continue
      }
      const previousOwner = owners.get(blockId)
      if (previousOwner && previousOwner !== owner.id) {
        reasons.add(`内容归属冲突：${blockId}`)
      }
      if (!previousOwner) {
        planned.regions.push({ ...block.box })
      }
      owners.set(blockId, owner.id)
    }
    // 独立子问仍继承父题材料，材料不应只留给第一问。
    for (const ancestor of ancestry) {
      for (const materialId of ancestor.materialIds) {
        if (blocks.get(materialId)?.kind !== 'material') {
          reasons.add(`共同材料引用无效：${materialId}`)
          continue
        }
        usedMaterials.add(materialId)
        if (!planned.materialIds.includes(materialId)) {
          planned.materialIds.push(materialId)
        }
      }
    }
  }
  for (const block of input.blocks) {
    if (block.kind === 'content' && !owners.has(block.id)) {
      reasons.add(`内容未归属：${block.id}`)
    }
    if (block.kind === 'material' && !usedMaterials.has(block.id)) {
      reasons.add(`材料未关联：${block.id}`)
    }
  }
  const contentBlocks = input.blocks.filter((block) => owners.has(block.id))
  for (let index = 0; index < contentBlocks.length; index += 1) {
    const first = contentBlocks[index]!
    for (const second of contentBlocks.slice(index + 1)) {
      if (owners.get(first.id) !== owners.get(second.id) && overlaps(first.box, second.box)) {
        reasons.add(`不同题内容区域重叠：${first.id}/${second.id}`)
      }
    }
  }
  if (questions.length === 0 || [...questions, ...examples].some((question) => question.regions.length === 0)) {
    reasons.add('缺少可批改题目或题目内容为空')
  }
  if (reasons.size > 0) {
    return { status: 'needs-review', reasons: [...reasons], source: input }
  }
  const byOrder = (first: PlannedQuestion, second: PlannedQuestion): number =>
    candidates.get(first.id)!.order - candidates.get(second.id)!.order
  return {
    status: 'ready', questions: questions.sort(byOrder), examples: examples.sort(byOrder),
    materials: input.blocks.filter((block) => usedMaterials.has(block.id)),
  }
}

function collectAncestry(
  candidate: QuestionCandidate,
  candidates: Map<string, QuestionCandidate>,
  reasons: Set<string>,
): QuestionCandidate[] {
  const ancestry: QuestionCandidate[] = []
  let current: QuestionCandidate | undefined = candidate
  const visited = new Set<string>()
  while (current) {
    if (visited.has(current.id)) {
      reasons.add(`题目层级成环：${candidate.id}`)
      break
    }
    visited.add(current.id)
    ancestry.push(current)
    if (current.parentId && !candidates.has(current.parentId)) {
      reasons.add(`父题不存在：${current.id}`)
    }
    current = current.parentId ? candidates.get(current.parentId) : undefined
  }
  return ancestry
}
