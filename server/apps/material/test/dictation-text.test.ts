/** 听写词条检索的命中判定（S26）：拉丁词按整词匹配，没有词界的查询词按文本包含。纯函数，无 LLM、无 IO。 */
import { describe, expect, it } from 'vitest'
import {
  makeDictationTokenMatcher,
  normalizeDictationWord,
  splitDictationQuery,
  type DictationSearchableEntry,
} from '../src/search/dictation.service'

function entry(word: string, meaning = ''): DictationSearchableEntry {
  return { wordKey: normalizeDictationWord(word), word, meaning }
}

describe('拉丁词按整词匹配', () => {
  it('整词相等才命中：app 不命中 apple、pineapple；week 不命中 weekend', () => {
    const app = makeDictationTokenMatcher('app')
    expect(app(entry('app'))).toBe(true)
    expect(app(entry('apple'))).toBe(false)
    expect(app(entry('pineapple'))).toBe(false)
    expect(makeDictationTokenMatcher('week')(entry('weekend'))).toBe(false)
  })

  it('在词组、句子里作为一个完整的词出现也算', () => {
    const school = makeDictationTokenMatcher('school')
    expect(school(entry('go to school'))).toBe(true)
    expect(school(entry('schoolbag'))).toBe(false)
    expect(makeDictationTokenMatcher('apple')(entry('An apple a day'))).toBe(true)
  })

  it('大小写不影响', () => {
    expect(makeDictationTokenMatcher('apple')(entry('Apple'))).toBe(true)
  })

  it('连字符是词的一部分：ice 不命中 ice-cream；ice-cream 命中自己，不命中 ice-cream-sunday', () => {
    expect(makeDictationTokenMatcher('ice')(entry('ice-cream'))).toBe(false)
    expect(makeDictationTokenMatcher('ice-cream')(entry('ice-cream-sunday'))).toBe(false)
    expect(makeDictationTokenMatcher('ice-cream')(entry('ice-cream'))).toBe(true)
  })

  it('不做词形还原：apples 不命中 apple 词条，apple 也不命中 apples 词条', () => {
    expect(makeDictationTokenMatcher('apples')(entry('apple'))).toBe(false)
    expect(makeDictationTokenMatcher('apple')(entry('apples'))).toBe(false)
  })
})

describe('没有词界的查询词', () => {
  it('中文查询词按「词 + 释义」文本包含匹配', () => {
    const pingguo = makeDictationTokenMatcher('苹果')
    expect(pingguo(entry('apple', '苹果'))).toBe(true)
    expect(pingguo(entry('pear', '梨'))).toBe(false)
  })
})

describe('查询分词', () => {
  it('按空白、标点和常见连接词拆开，统一小写', () => {
    expect(splitDictationQuery('responsible 和 pollute，Apple')).toEqual(['responsible', 'pollute', 'apple'])
  })
})
