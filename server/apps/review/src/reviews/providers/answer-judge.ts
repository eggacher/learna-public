/**
 * 判定适配器：先做本地精确比对（零成本、零延迟），对不上再请模型判等价；
 * 图片只能走多模态模型。判不了就回 UNDETERMINED 并说明缺什么，不猜、不重试到有结果。
 */
import type { JudgeInput, JudgePort, JudgeVerdict } from '../generation.port'
import { chatCompletion, parseJsonContent } from './chat'
import { normalizeAnswer } from './fake-providers'

const RESULT_ALIASES: Record<string, JudgeVerdict['result']> = {
  CORRECT: 'CORRECT',
  RIGHT: 'CORRECT',
  WRONG: 'WRONG',
  INCORRECT: 'WRONG',
  UNDETERMINED: 'UNDETERMINED',
  UNKNOWN: 'UNDETERMINED',
}

export function createLlmJudge(): JudgePort {
  return {
    async judgeText(input: JudgeInput): Promise<JudgeVerdict> {
      const answer = input.answerText?.trim() ?? ''
      if (!answer) return { result: 'UNDETERMINED', reason: '没有读到作答内容' }
      // 精确比对先行：格式差异（空格、全角、末尾句号）不该被当成答错。
      if (normalizeAnswer(answer) === normalizeAnswer(input.standardAnswer)) {
        return { result: 'CORRECT', reason: null }
      }
      // 对不上不直接判错：0.5 与 1/2、「8 个」与「8」都是等价表达。
      const prompt = [
        '你是批改小学复习题的老师。判断孩子的作答与标准答案是否等价。',
        '只比数学与语义等价性：单位写法、分数小数互化、语序不同都不算错。',
        '允许的结论：CORRECT（等价）、WRONG（确为错答）、UNDETERMINED（看不清或答非所问，判不了）。',
        '',
        `题目：${input.question}`,
        `标准答案：${input.standardAnswer}`,
        `孩子的作答：${answer}`,
        '',
        '返回严格 JSON：{"result": "CORRECT"|"WRONG"|"UNDETERMINED", "reason": string|null}',
      ].join('\n')
      return toVerdict(await chatCompletion([{ role: 'user', content: prompt }], 'judge'))
    },

    async judgeImage(input: JudgeInput): Promise<JudgeVerdict> {
      if (!input.answerImage?.content.length) {
        return { result: 'UNDETERMINED', reason: '照片没有内容' }
      }
      const dataUrl = `data:${input.answerImage.contentType};base64,${input.answerImage.content.toString('base64')}`
      const prompt = [
        '你是批改小学复习题的老师。图片是孩子在纸上写的作答，请先读出答案再判断。',
        '图片模糊、字迹不清、答案被裁掉时不要猜，直接返回 UNDETERMINED 并说明缺什么。',
        '',
        `题目：${input.question}`,
        `标准答案：${input.standardAnswer}`,
        '',
        '返回严格 JSON：{"result": "CORRECT"|"WRONG"|"UNDETERMINED", "reason": string|null}',
      ].join('\n')
      return toVerdict(
        await chatCompletion(
          [
            {
              role: 'user',
              content: [
                { type: 'text', text: prompt },
                { type: 'image_url', image_url: { url: dataUrl } },
              ],
            },
          ],
          'judge',
        ),
      )
    },
  }
}

/** 结论只认枚举；模型乱答一律视为判不了，避免把错误结论写进进度。 */
export function toVerdict(content: string): JudgeVerdict {
  const parsed = parseJsonContent(content)
  if (!parsed || typeof parsed !== 'object') return { result: 'UNDETERMINED', reason: '判定结果无法解析' }
  const fields = parsed as Record<string, unknown>
  const raw = typeof fields.result === 'string' ? fields.result.trim().toUpperCase() : ''
  const result = RESULT_ALIASES[raw]
  if (!result) return { result: 'UNDETERMINED', reason: '判定结果无法解析' }
  const reason = typeof fields.reason === 'string' && fields.reason.trim() ? fields.reason.trim() : null
  return { result, reason }
}
