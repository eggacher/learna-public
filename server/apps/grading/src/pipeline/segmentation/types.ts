/** 单页切题规划契约：内容归属先于裁图，多区域避免外接框吞入邻题。 */
import type { DetectedBox } from '../ports'

export interface PageBlock {
  id: string
  box: DetectedBox
  kind: 'content' | 'material' | 'decoration'
}

export interface QuestionCandidate {
  id: string
  parentId?: string
  /** 由版面识别提供的阅读序，不用全页 y 坐标交错左右栏。 */
  order: number
  role: 'question' | 'example'
  independence: 'independent' | 'dependent' | 'unknown'
  blockIds: string[]
  materialIds: string[]
}

export interface PageSegmentationInput {
  blocks: PageBlock[]
  candidates: QuestionCandidate[]
  /** 上游明确确认内容覆盖完整；OCR 识别到若干行不能等同于完整。 */
  coverage: 'complete' | 'unknown'
}

export interface PlannedQuestion {
  id: string
  regions: DetectedBox[]
  materialIds: string[]
}

export type SegmentationPlan = {
  status: 'ready'
  questions: PlannedQuestion[]
  examples: PlannedQuestion[]
  materials: PageBlock[]
} | {
  status: 'needs-review'
  reasons: string[]
  /** 保留原始输入供确认，禁止用失败后的部分框继续批改。 */
  source: PageSegmentationInput
}
