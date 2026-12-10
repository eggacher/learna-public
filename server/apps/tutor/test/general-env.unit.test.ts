/**
 * 通用道环境开关联测：没设就整条道关闭；只接列出的种类；
 * 真实模型由通用道自己的 TUTOR_GENERAL_MODEL 决定，不跟着旧动画开关走。
 */
import { describe, expect, it } from 'vitest'
import { createGeneralLaneFromEnv, parseGeneralKinds, resolveGeneralModel } from '../src/animation/general/create-lane-from-env'
import { GENERAL_PROMPTS, GENERAL_MODEL_PURPOSE, generalSystemPrompt, type GeneralPromptTag } from '../src/animation/general/prompts'
import { GENERAL_PIECES_MODEL } from '../src/animation/general/pieces-scene'

describe('通用道环境开关与提示', () => {
  it('没设 TUTOR_GENERAL_ANIMATION 就没有通用道', () => {
    expect(createGeneralLaneFromEnv({})).toBeNull()
    expect(createGeneralLaneFromEnv({ TUTOR_GENERAL_MODEL: 'some-model' })).toBeNull()
    expect(createGeneralLaneFromEnv({ TUTOR_GENERAL_ANIMATION: 'quantity' })).toBeNull()
  })

  it('种类列表认逗号、分号、空格和中文逗号，不认识的名字忽略', () => {
    expect(parseGeneralKinds('pieces,wedges')).toEqual(['pieces', 'wedges'])
    expect(parseGeneralKinds('wedges; pieces')).toEqual(['pieces', 'wedges'])
    expect(parseGeneralKinds('pieces，quantity')).toEqual(['pieces'])
    expect(parseGeneralKinds(undefined)).toEqual([])
  })

  it('真实模型只认通用道自己的开关；旧动画开关没开也不影响', () => {
    expect(resolveGeneralModel({ TUTOR_ANIMATION_PROVIDER: 'fake' })).toBeNull()
    expect(resolveGeneralModel({ TUTOR_GENERAL_MODEL: ' m1 ' })).toBe('m1')
    expect(resolveGeneralModel({ TUTOR_ANIMATION_PROVIDER: 'llm', TUTOR_CLASSIFIER_MODEL: 'm2' })).toBe('m2')
    expect(resolveGeneralModel({ TUTOR_ANIMATION_PROVIDER: 'llm', TUTOR_GENERAL_MODEL: 'm1', TUTOR_CLASSIFIER_MODEL: 'm2' })).toBe('m1')
  })

  it('没给模型名时走替身：形状固定的纸题能出剪拼脚本，别的题如实做不成', async () => {
    const lane = createGeneralLaneFromEnv({ TUTOR_GENERAL_ANIMATION: 'pieces' })
    const done = await lane?.generate('用动画讲讲：横10厘米竖2厘米的纸，剪一刀后能拼成横5竖4的长方形吗？')
    expect(done?.script?.meta.model).toBe(GENERAL_PIECES_MODEL)
    const missed = await lane?.generate('用动画讲讲什么是互质数')
    expect(missed?.script).toBeNull()
    expect(missed?.reason).toContain('替身只会做形状固定的题')
    const onlyWedges = createGeneralLaneFromEnv({ TUTOR_GENERAL_ANIMATION: 'wedges' })
    expect((await onlyWedges?.generate('横10厘米竖2厘米的纸，剪一刀后能拼成横5竖4的长方形吗？'))?.reason).toContain('替身只会做形状固定的题')
  })
})

describe('通用道的提示', () => {
  const tags: GeneralPromptTag[] = ['router', 'pieces-plan', 'pieces-act', 'wedges']

  it('每条系统提示都带「JSON」一词：供应商的 JSON 模式缺了它就直接拒答', () => {
    for (const tag of tags) {
      expect(generalSystemPrompt(tag)).toMatch(/json/i)
      expect(generalSystemPrompt(tag)).toContain(GENERAL_PROMPTS[tag])
      expect(GENERAL_PROMPTS[tag].startsWith(`【${tag}】`)).toBe(true)
      expect(GENERAL_MODEL_PURPOSE[tag]).toMatch(/^general-/)
    }
  })

  it('提示里写明：方向由程序穷举、转是最终方向、剪开不算停滞、读题要忠实原题', () => {
    expect(GENERAL_PROMPTS['pieces-act']).toContain('每块转不转不用你操心')
    expect(GENERAL_PROMPTS['pieces-act']).toContain('最终的方向')
    expect(GENERAL_PROMPTS['pieces-act']).toContain('{"op":"reset"}')
    expect(GENERAL_PROMPTS.router).toContain('不补条件、不改题')
    expect(GENERAL_PROMPTS.router).not.toContain('quantity')
  })
})
