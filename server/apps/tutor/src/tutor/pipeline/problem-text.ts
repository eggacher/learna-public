/**
 * 题面校验（S35）：模型在生成那一轮自述「这轮讲的是哪道题」，这里只放行有来历的那一份。
 *
 * 沿用 S27 会话工具的纪律——模型选、程序验：题面必须是本轮原话或历史某轮原文的逐字摘录；
 * 本轮带图时信任转写。通过不了就丢弃，由取题面的正则兜底，行为不比加这一层之前差。
 * 只在服务端用：题面不上手机端、不进 HTTP 契约，只落孩子消息供之后几轮和动画使用。
 */
import { animationProblemCandidates } from '../../animation/animation-request'
import type { HistoryMessage } from './context-budget'

/** 题面的来历（只写固定枚举，不含原文，可以进报表与指标）。 */
export type ProblemSource = 'OWN_TEXT' | 'HISTORY_QUOTE' | 'IMAGE_TRANSCRIPT' | 'NONE' | 'REJECTED'

export interface ProblemTextInput {
  /** 模型自述的题面：null 表示它认为这一轮没有具体题目。 */
  candidate: string | null | undefined
  /** 本轮孩子原话。 */
  ownText: string
  /** 预算内的历史（含本轮），正序。 */
  history: readonly HistoryMessage[]
  /** 本轮带图且图读出来了：转写没有第二份原文可比对，信任模型。 */
  imageReadable: boolean
}

export interface ProblemTextOutcome {
  /** 采用的那一份（去首尾空白）；没有或没通过校验时为 null。 */
  problemText: string | null
  source: ProblemSource
}

/** 题面上限：与孩子消息同量级，超出说明模型在瞎编，直接不要。 */
const PROBLEM_TEXT_MAX = 1_000
/** 太短的摘录区分不出是不是原文的一部分（「1」能匹配任何含 1 的句子），不认。 */
const PROBLEM_TEXT_MIN = 2

/** 比较时忽略空白：模型转写和原文的空格、换行常不一样，不该因此判成编造。 */
function normalize(text: string): string {
  return text.replace(/\s+/g, '')
}

export function validateProblemText(input: ProblemTextInput): ProblemTextOutcome {
  const problemText = input.candidate?.trim() ?? ''
  if (!problemText) {
    return { problemText: null, source: 'NONE' }
  }
  if (problemText.length > PROBLEM_TEXT_MAX || normalize(problemText).length < PROBLEM_TEXT_MIN) {
    return { problemText: null, source: 'REJECTED' }
  }

  const quoted = normalize(problemText)
  // ① 本轮原话里就有这道题（「用动画讲讲 <题面>」）：逐字摘录，请求词不进题面。
  if (normalize(input.ownText).includes(quoted)) {
    return { problemText, source: 'OWN_TEXT' }
  }

  // ② 指回之前某一轮：那一轮必须真的带题面，请求句与纯指代都不行。
  for (let index = input.history.length - 1; index >= 0; index -= 1) {
    const candidates = animationProblemCandidates(input.history[index]!)
    if (candidates.some(source => normalize(source).includes(quoted))) {
      return { problemText, source: 'HISTORY_QUOTE' }
    }
  }

  // ③ 拍图题的转写：图里的字没有第二份原文，只能信任模型（读错则动画跟着错，与解法同源同错）。
  if (input.imageReadable) {
    return { problemText, source: 'IMAGE_TRANSCRIPT' }
  }

  return { problemText: null, source: 'REJECTED' }
}
