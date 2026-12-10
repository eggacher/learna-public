/**
 * 裁判端口（S18 拍板 #5）：代码验证（模拟器断言）之外的一次模型复核。
 *
 * 裁判只看「讲得对不对、讲得像不像人话」：讲解词是否与题意相符、
 * 有没有把口语红线（A′→A 撇、乘/加念法）讲破、幕顺序是否误导。
 * 数学正确性不由裁判负责——那是模拟器断言的辖区，模型说了不算。
 */
import type { SceneScript } from '@learna/contracts'

export const ANIMATION_JUDGE = Symbol('TUTOR_ANIMATION_JUDGE')

export interface JudgeInput {
  problemText: string
  script: SceneScript
}

export interface JudgeVerdict {
  pass: boolean
  /** 不通过时的可读意见（回炉时喂回执行器；通过时为空数组） */
  comments: string[]
  modelVersion: string
}

export interface JudgePort {
  judge(input: JudgeInput): Promise<JudgeVerdict>
}
