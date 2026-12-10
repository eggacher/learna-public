/** 判图端口：未知不能当成无图；测试使用受控替身，不依赖真实模型。 */
export const DIAGRAM_DETECTOR = Symbol('MISTAKE_DIAGRAM_DETECTOR')

export interface DiagramDetectionInput {
  image: Buffer
  contentType: string
  /** 拆收小题可能共用题框图片，题干用于聚焦当前小题。 */
  question?: string
}

export interface DiagramDetectionPort {
  detect(input: DiagramDetectionInput): Promise<boolean | null>
}
