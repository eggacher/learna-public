/**
 * 假出题与假判定：CI 与集成测试的默认实现（缺省即 fake，与 S5 分类器同约定）。
 * 行为必须确定——同一输入永远同一道题，测试才能断言具体题干与答案。
 * 规则：原题里认得出「a × b」就出「(a+1) × b」，答案可精确比对；认不出就出一道开放题。
 */
import type {
  GeneratedQuestion,
  GenerationInput,
  GenerationPort,
  JudgeInput,
  JudgePort,
  JudgeVerdict,
} from '../generation.port'

const MULTIPLICATION = /(\d+)\s*[×x*]\s*(\d+)/

export function createFakeGenerator(): GenerationPort {
  return {
    async generate(input: GenerationInput): Promise<GeneratedQuestion> {
      if (input.sourceImage) {
        if (input.subject !== 'MATH' || input.sourceQuestion?.includes('S25_FAKE_C')) {
          throw new Error('REVIEW_DIAGRAM_UNSUPPORTED')
        }
        return {
          question: '根据植树统计表，甲组和乙组一共是多少棵？',
          diagram: {
            type: 'TABLE', title: '植树统计表', unit: '棵',
            entries: [{ label: '甲组', value: 12 }, { label: '乙组', value: 7 }],
            operation: 'SUM', selected: [0, 1],
          },
          // 门禁反例：故意给错答案，验证 worker 不信任端口实现。
          standardAnswer: input.sourceQuestion?.includes('S25_FAKE_BAD') ? '20' : '19',
          judgeable: true,
          hint: '把两组的棵数加起来。',
          explanation: '甲组有12棵，乙组有7棵，12加7等于19棵。',
          mainKnowledgePointPath: input.knowledgePointPath,
        }
      }
      const matched = input.sourceQuestion ? MULTIPLICATION.exec(input.sourceQuestion) : null
      if (matched) {
        const left = Number(matched[1]) + 1
        const right = Number(matched[2])
        return {
          question: `${left} × ${right} = ▢`,
          standardAnswer: String(left * right),
          judgeable: true,
          hint: '先想想乘法口诀，或者把算式拆成整十加几。',
          explanation: `第一步：把 ${left} 拆成整十和几。\n第二步：分别与 ${right} 相乘。\n第三步：相加得到 ${left * right}。`,
          mainKnowledgePointPath: input.knowledgePointPath,
        }
      }
      return {
        question: '用自己的话说说这道题的解法，写在下面。',
        standardAnswer: '能说清思路即可',
        // 开放题只能靠模型判：fake 下即便是文本也会走 JUDGE 端口
        judgeable: false,
        hint: '先看题目问的是什么，再想第一步该做什么。',
        explanation: '第一步：读题，找出已知条件和问题。\n第二步：想清楚先算什么、再算什么。\n第三步：按顺序写下来并检查。',
        mainKnowledgePointPath: input.knowledgePointPath,
      }
    },
  }
}

export function createFakeJudge(): JudgePort {
  return {
    async judgeText(input: JudgeInput): Promise<JudgeVerdict> {
      // 与 exact 同规则，保证「假判定」和「精确比对」在测试里可预期。
      if (!input.answerText?.trim()) return { result: 'UNDETERMINED', reason: '没有读到作答内容' }
      return normalizeAnswer(input.answerText) === normalizeAnswer(input.standardAnswer)
        ? { result: 'CORRECT', reason: null }
        : { result: 'WRONG', reason: null }
    },
    async judgeImage(input: JudgeInput): Promise<JudgeVerdict> {
      if (!input.answerImage?.content.length) return { result: 'UNDETERMINED', reason: '照片没有内容' }
      // 图片判定在 fake 下只看字节里有没有标准答案的痕迹：测试用 PNG 造，因此恒为 UNDETERMINED。
      return { result: 'UNDETERMINED', reason: '照片不清晰，请重拍或改用文字作答' }
    },
  }
}

/** 归一化：去空白、全角转半角、去掉中文标点与句末句号，便于「1/2」与「1 / 2」等价。 */
export function normalizeAnswer(answer: string): string {
  return answer
    .normalize('NFKC')
    .replace(/\s+/g, '')
    .replace(/[。．.]+$/, '')
    .toLowerCase()
}
