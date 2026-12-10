/**
 * 纯文字题的出题提示词（S30）：以原题为主，先分析题型结构再变题。
 * 提示词单独成文件，改文案不必翻生成流程；`analysis` 只进模型原始输出，由观测旁路留存。
 */
import type { GenerationInput } from '../generation.port'

/**
 * 有原题时以原题为主：先让模型写出「考查什么 / 题型结构 / 干扰点」，再按同一结构换情境换数值；
 * 没有原题（历史调用）才退回按知识点出题。待分类错题没有知识点，走前一条同样可用（S30）。
 */
export function buildTextPrompt(input: GenerationInput): string {
  if (!input.sourceQuestion) {
    return [
      '你在为小学生准备复习题。请围绕「主要复习知识点」出一道新题，不要照抄原题。',
      ...TEXT_RULES,
      '',
      `年级：${input.gradeLevel ?? '小学'}`,
      `学科：${input.subject}`,
      input.knowledgePointPath ? `主要复习知识点：${input.knowledgePointPath}` : '主要复习知识点：未分类，按原题判断',
      '',
      '返回严格 JSON：{"question": string, "standardAnswer": string, "judgeable": boolean, "hint": string, "explanation": string}',
    ].filter(Boolean).join('\n')
  }
  return [
    '你在帮学生把一道错题改成同类型的新题，用来检验他是否真的掌握了这道题。',
    '',
    `原题：${input.sourceQuestion}`,
    input.sourceStudentAnswer ? `孩子当时的答案：${input.sourceStudentAnswer}` : '',
    input.sourceExplanation ? `原题解析（仅供你参考，不要照抄）：${input.sourceExplanation}` : '',
    '',
    '第一步，分析原题（三行，不要跳过）：',
    '- 考查什么：这题在检验哪个概念或方法（用自己的话说）',
    '- 题型结构：条件有哪些、问的是什么、解题的关键一步',
    '- 干扰点：孩子容易在哪一步出错',
    '',
    '第二步，按同样的结构出一道新题：',
    '- 换情境、换数值，「考查什么」和「题型结构」与原题一致',
    '- 难度相当：计算量、步骤数、条件数量都不多于原题',
    '- 不照抄原题，也不只改其中一个数字',
    '',
    ...TEXT_RULES,
    '',
    `年级：${input.gradeLevel ?? '小学'}`,
    `学科：${input.subject}`,
    input.knowledgePointPath ? `已识别的知识点（仅作参考）：${input.knowledgePointPath}` : '知识点：未识别，完全按原题判断',
    '',
    '返回严格 JSON：{"analysis":{"concept":"…","structure":"…","pitfall":"…"},"question": string, "standardAnswer": string, "judgeable": boolean, "hint": string, "explanation": string}',
  ].filter(Boolean).join('\n')
}

/** 两条提示词共用的输出纪律：题干自洽、答案可比对、提示不泄答案、讲解分步。 */
const TEXT_RULES: string[] = [
  '要求：',
  '1. 题干自洽，条件完整，公式与条件不得丢字；不要出多小问。',
  '2. standardAnswer 只写最终答案本身（含单位），不要把解题过程混进去。',
  '3. judgeable：答案可逐字比较（纯数字、算式结果、单词、填空）填 true；需要开放表述填 false。',
  '4. hint 一句话点拨思路，不能泄露答案。',
  '5. explanation 是答错后给的分步讲解：先引导思路，再给完整解法，用换行分步。',
]
