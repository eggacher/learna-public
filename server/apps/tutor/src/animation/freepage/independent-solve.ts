/**
 * 独立解题（卡上拍板的「一次生成」第 1 步；S34 拍板 #2 的重解也在这里）：
 * 模型不看解法自己解一遍，结果只用来核对页面上的结论。
 * 核对不过就带着问题重解一次，仍不过就是「我没算对」，不是题本身的问题。
 */
import { verifySolvedMath, type VerifiedFinal } from './math-verification'
import { solveInput, type FreePageAsk } from './prompts'

/** 独立解题的三种结局：算不了（题目本身的问题）、两次核对不过（我没算对）、解出来了。 */
export type SolveOutcome =
  | { kind: 'unsolvable'; reason: string; issues: string[] }
  | { kind: 'mismatch'; issue: string; issues: string[] }
  | { kind: 'solved'; answer: unknown; values: VerifiedFinal[] }

/** 模型说算不了时给的那句原因；没给或不是字符串就用一句兜底，留档和孩子端都不出现空串。 */
function unanswerableReasonOf(solved: unknown): string | null {
  const record = (typeof solved === 'object' && solved !== null ? solved : {}) as Record<string, unknown>
  if (record.answerable !== false) {
    return null
  }
  return typeof record.reason === 'string' && record.reason ? record.reason : '这道题算不出结果'
}

/**
 * issues 是留档用的原因清单；reason 只有在算不了时才是讲给孩子听的那一句。
 * 重解只带「核对没通过」这一层，不改题目、不透露程序期望的答案（见 solveInput）。
 */
export async function solveIndependently(ask: FreePageAsk, problemText: string): Promise<SolveOutcome> {
  const first = await ask('solve', solveInput(problemText))
  const firstUnanswerable = unanswerableReasonOf(first)
  if (firstUnanswerable) {
    return { kind: 'unsolvable', reason: firstUnanswerable, issues: [`独立解题认为这道题算不了：${firstUnanswerable}`] }
  }
  const firstVerified = verifySolvedMath(first)
  if (firstVerified.ok) {
    return { kind: 'solved', answer: first, values: firstVerified.values }
  }
  const second = await ask('solve', solveInput(problemText, [firstVerified.reason]))
  const secondUnanswerable = unanswerableReasonOf(second)
  if (secondUnanswerable) {
    return { kind: 'unsolvable', reason: secondUnanswerable, issues: [firstVerified.reason, `重解认为这道题算不了：${secondUnanswerable}`] }
  }
  const secondVerified = verifySolvedMath(second)
  if (secondVerified.ok) {
    return { kind: 'solved', answer: second, values: secondVerified.values }
  }
  return { kind: 'mismatch', issue: secondVerified.reason, issues: [firstVerified.reason, `重解仍核对不过：${secondVerified.reason}`] }
}
