/**
 * 裂项的文字解法和动画共用同一算核（S18 拍板 #14）：给出明确算式就用原题，只问知识点就用标明的示例。
 * 只看最近一句有内容的孩子消息，普通新问题不回退到上一题。
 */
import { compactWords, extractAnimationTopic } from './animation-request'
import { buildFractionTelescopeScript, extractFractionTelescopeParams, type FractionTelescopeParams } from './templates/fraction-telescope'

/** 知识点词。 */
const KNOWLEDGE_POINT = /裂项|裂解|相消/

/** 具体数字或算式的信号：带了它们就不是「只问知识点」，不能拿示例的解法当答案。 */
const PROBLEM_SPECIFICS = /\d|[+＋−\-×*xX÷/／=＝]|分之/

/** 无明确题目时使用的示例（拍板 #14）。 */
const EXAMPLE_PROBLEM = '示例：计算 1/(2×3) + 1/(3×4)'
const EXAMPLE_PARAMS: FractionTelescopeParams = { start: 2, end: 3 }

export function selectFractionLesson(childTurns: string[]): { problem: string; solution: string } | null {
  const asked = childTurns.map(text => text.trim()).filter(Boolean).at(-1)
  if (!asked) return null

  // 明确算式：用原题，动画请求词不进题面
  const expression = extractFractionTelescopeParams(asked)
  if (expression) return buildLesson(extractAnimationTopic(asked) || asked, expression)

  const words = compactWords(asked)
  if (!KNOWLEDGE_POINT.test(words) || PROBLEM_SPECIFICS.test(words)) return null
  return buildLesson(EXAMPLE_PROBLEM, EXAMPLE_PARAMS)
}

/** 题面与解法出自同一个算核：解法逐步就是动画各幕的讲解词，末行是算核算出的结果。 */
function buildLesson(problem: string, params: FractionTelescopeParams): { problem: string; solution: string } | null {
  const scene = buildFractionTelescopeScript(params, problem, '')
  const result = scene.figures.find(figure => figure.id === 'result')
  if (result?.kind !== 'label') return null
  return {
    problem,
    solution: [`**${problem}**`, ...scene.stages.map((stage, index) => `**第 ${index + 1} 步**　${stage.narration}`), result.text].join('\n\n'),
  }
}
