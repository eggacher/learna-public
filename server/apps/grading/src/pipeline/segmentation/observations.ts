/** 检测器的原始观测：保留文字、几何与来源，不能直接当作已确认的题目归属。 */
import type { DetectedBox } from '../ports'

export interface ObservedWord {
  id: string
  text: string
  box: DetectedBox
  writing: 'print' | 'handwriting' | 'unknown'
}

export interface ObservedElement {
  id: string
  /** 原供应商类型码保留作证据；不把类型码自动映射成业务上的题目。 */
  sourceType: string | null
  confidence: number | null
  box: DetectedBox | null
  words: ObservedWord[]
}

export interface QuestionObservation {
  id: string
  source: 'baidu-paper-cut' | 'baidu-accurate-recovery'
  sourceType: string | null
  confidence: number | null
  elements: ObservedElement[]
  /** 缺字段、非法坐标等只记录固定码，不将题目正文写入服务日志。 */
  issues: string[]
}
