/**
 * 通用演示单测共用的替身：按提示里的【角色】标记依次作答，并记下每次收到的输入，供断言反馈内容。
 * 不花真实调用；作答用完就报错，避免测试在无意中跑到别的分支。
 */
import type { GeneralAsk, GeneralPromptTag } from '../src/animation/general/prompts'

export type Script = Array<[GeneralPromptTag, unknown]>

export interface ScriptedAsk extends GeneralAsk {
  inputs(): { tag: GeneralPromptTag; input: Record<string, unknown> }[]
}

export function createScriptedAsk(script: Script): ScriptedAsk {
  const queues = new Map<GeneralPromptTag, unknown[]>()
  for (const [tag, answer] of script) {
    queues.set(tag, [...(queues.get(tag) ?? []), answer])
  }
  const inputs: { tag: GeneralPromptTag; input: Record<string, unknown> }[] = []
  const ask: GeneralAsk = async (tag, input) => {
    inputs.push({ tag, input })
    const queue = queues.get(tag)
    const ordinal = inputs.filter((entry) => entry.tag === tag).length
    if (!queue || queue.length === 0) {
      throw new Error(`替身没有为 ${tag} 准备第 ${ordinal} 个作答`)
    }
    return structuredClone(queue.shift())
  }
  return Object.assign(ask, { inputs: () => inputs })
}
