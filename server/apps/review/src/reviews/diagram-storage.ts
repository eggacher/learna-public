/** 把共享契约的模板数据转换为 Prisma 可保存的 JSON，避免类型泄漏到契约包。 */
import type { ReviewQuestionDiagram } from '@learna/contracts'
import type { Prisma } from '../generated/client'

export function toPrismaDiagram(diagram: ReviewQuestionDiagram | undefined): Prisma.InputJsonValue | undefined {
  if (!diagram) {
    return undefined
  }
  if (diagram.type === 'CYLINDER_NET') {
    return { type: diagram.type, radius: diagram.radius, height: diagram.height, unit: diagram.unit }
  }
  if ('width' in diagram) {
    return { type: diagram.type, width: diagram.width, height: diagram.height, operation: diagram.operation, unit: diagram.unit }
  }
  if ('points' in diagram) {
    return { type: diagram.type, points: diagram.points, segments: diagram.segments, from: diagram.from, to: diagram.to, unit: diagram.unit }
  }
  return {
    type: diagram.type,
    title: diagram.title,
    unit: diagram.unit,
    entries: diagram.entries.map((entry) => ({ label: entry.label, value: entry.value })),
    operation: diagram.operation,
    selected: diagram.selected,
  }
}
