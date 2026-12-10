/** 检测题号断档：作为漏题告警，不能用无断档反推整页识别完整。 */
import type { CutQuestion } from '../ports'
import { auditObservedLayout } from './layout-audit'

export function missingMajorNumbers(cuts: CutQuestion[]): number[] {
  const anchors = auditObservedLayout(cuts).anchors.filter((anchor) => anchor.level === 'major')
  const numbers = [...new Set(anchors.map((anchor) => anchor.number))].sort((first, second) => first - second)
  if (numbers.length < 3) {
    return []
  }
  const missing: number[] = []
  for (let number = numbers[0]!; number <= numbers[numbers.length - 1]!; number += 1) {
    if (!numbers.includes(number)) {
      missing.push(number)
    }
  }
  return missing
}
