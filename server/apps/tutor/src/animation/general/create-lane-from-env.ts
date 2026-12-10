/**
 * 环境开关 → 通用道的装配（沿动画管线其他端口的规矩）。
 *
 * TUTOR_GENERAL_ANIMATION 列出要接的演示种类（如 pieces,wedges），没设就是整条道关闭。
 * 用真实模型要再设 TUTOR_GENERAL_MODEL（模型名）——通用道有自己的开关，不跟随 TUTOR_ANIMATION_PROVIDER：
 * 那个开关一开，旧的自动道也会每次花掉最多 20 次调用再放弃，生产一直因此不敢开；
 * 两者分开之后，旧梯照旧走廉价的替身，只有通用道用真实模型。
 * 两个模型开关都没设时走受控替身（门禁栈）。
 */
import { createGeneralAsk } from './prompts'
import { createFakeGeneralLane } from './fake-lane'
import { GENERAL_KINDS, createGeneralLane, type GeneralKind, type GeneralLanePort } from './general-lane'

export function createGeneralLaneFromEnv(env: NodeJS.ProcessEnv = process.env): GeneralLanePort | null {
  const kinds = parseGeneralKinds(env.TUTOR_GENERAL_ANIMATION)
  if (kinds.length === 0) {
    return null
  }
  const model = resolveGeneralModel(env)
  return model ? createGeneralLane(createGeneralAsk(model), kinds) : createFakeGeneralLane(kinds)
}

/** 通用道用哪个真实模型；没有就是替身。 */
export function resolveGeneralModel(env: NodeJS.ProcessEnv): string | null {
  if (env.TUTOR_GENERAL_MODEL?.trim()) {
    return env.TUTOR_GENERAL_MODEL.trim()
  }
  // 兼容：整条动画管线都开了真实模型时，通用道也跟着用同一个模型。
  if (env.TUTOR_ANIMATION_PROVIDER === 'llm') {
    return env.TUTOR_ANIMATION_MODEL ?? env.TUTOR_CLASSIFIER_MODEL ?? 'deepseek-chat'
  }
  return null
}

/** 逗号、分号或空格分隔；不认识的名字忽略，免得拼错一个词就把整条道关掉。 */
export function parseGeneralKinds(raw: string | undefined): GeneralKind[] {
  const wanted = (raw ?? '').split(/[,，;\s]+/).map((kind) => kind.trim()).filter(Boolean)
  return GENERAL_KINDS.filter((kind) => wanted.includes(kind))
}
