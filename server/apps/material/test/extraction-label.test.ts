/** 资料抽取的板块名容错：空名称可编辑，错误类型仍须拒绝。 */
import { describe, expect, it } from 'vitest'
import { requireDraft } from '../src/extract/extraction.port'

function draftWithLabel(label: unknown) {
  return { title: '资料', subject: 'CHINESE', sections: [{ label, entries: [] }] }
}

describe('资料抽取 > 板块名称校验', () => {
  it.each(['', '  '])('空板块名 %j 使用可编辑的默认名称', (label) => {
    expect(requireDraft(draftWithLabel(label)).sections[0].label).toBe('未命名板块 1')
  })

  it('正常名称去除两端空白', () => {
    expect(requireDraft(draftWithLabel(' 第一单元 ')).sections[0].label).toBe('第一单元')
  })

  it.each([[null, 'null'], [undefined, 'undefined'], [12, 'number'], [{}, 'object']])(
    '非字符串名称只报告类型 %s，不泄露字段值',
    (label, type) => {
      expect(() => requireDraft(draftWithLabel(label))).toThrow(
        `sections[0].label 必须是非空字符串（类型：${type}）`,
      )
    },
  )
})
