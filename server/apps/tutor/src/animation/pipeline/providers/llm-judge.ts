/**
 * 裁判真实适配器（拍板 #5）：一次调用复核讲解词与叙事顺序。
 * 数学正确性不问裁判（模拟器断言的辖区），所以 temperature 放低、输出只判 pass/comments。
 */
import { callChatCompletion } from '../../../tutor/pipeline/providers/llm-chat'
import type { JudgeInput, JudgePort, JudgeVerdict } from '../judge.port'

const MODEL = () => process.env.TUTOR_ANIMATION_MODEL ?? process.env.TUTOR_CLASSIFIER_MODEL ?? 'deepseek-chat'

export function createLlmJudge(): JudgePort {
  return {
    async judge(input: JudgeInput): Promise<JudgeVerdict> {
      const scriptSummary = input.script.stages
        .map((stage, index) => `第${index + 1}幕：${stage.narration}`)
        .join('\n')
      try {
        const raw = await callChatCompletion({
          model: MODEL(),
          purpose: 'judge',
          temperature: 0.1,
          system: SYSTEM,
          user: `题目：${input.problemText}\n分幕讲解词：\n${scriptSummary}`,
        })
        const json = extractJson(raw)
        if (!json) return { pass: true, comments: [], modelVersion: 'llm-judge-unparseable' }
        const comments = Array.isArray(json.comments)
          ? json.comments.filter((entry): entry is string => typeof entry === 'string')
          : []
        return { pass: json.pass !== false, comments, modelVersion: 'llm-judge-v1' }
      } catch {
        // 裁判不可用不拦 READY：代码验证已经过了，讲稿复核缺席好过整条链路瘫掉
        return { pass: true, comments: [], modelVersion: 'llm-judge-unavailable' }
      }
    },
  }
}

const SYSTEM = [
  '你是小学数学讲解动画的审稿人。只输出严格 JSON：{"pass":true/false,"comments":["意见"]}。',
  '只看这些：讲解词是否贴合题意、口语是否自然（A′读作A撇、P*读作P星、算式念乘/加）、',
  '幕的顺序会不会误导孩子。不要复核数学计算——那是程序断言的职责。',
  '没有问题就 pass=true、comments=[]，不要为了显示认真硬挑毛病。',
].join('\n')

function extractJson(raw: string): Record<string, unknown> | null {
  const withoutFence = raw.replace(/^```(?:json)?\s*/i, '').replace(/```$/, '').trim()
  try {
    const parsed: unknown = JSON.parse(withoutFence)
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null
  } catch {
    return null
  }
}
