/**
 * 精排与 embedding 替身的单测。
 * 这里验证的是「融合/精排/保底」这些逻辑，不验证模型效果：
 * 模型效果由 D 小步配好供应商后用真实样例实测。
 */
import { describe, expect, it } from 'vitest'
import { createFakeEmbedding, tokenizeForEmbedding } from '../src/search/providers/fake-embedding'
import {
  applyRerankWithKeep,
  createFakeRerank,
  normalizeOrder,
  RERANK_KEEP_FUSED,
} from '../src/search/providers/rerank-providers'
import { fuseByRrf } from '../src/search/search.service'

const candidates = [
  { chunkId: 'a', text: '长方形周长', knowledgePointPath: 'MATH/图形与几何/平面图形/长方形与正方形的周长', fusedRank: 0 },
  { chunkId: 'b', text: '三角形面积', knowledgePointPath: 'MATH/图形与几何/平面图形/三角形面积', fusedRank: 1 },
  { chunkId: 'c', text: '圆的面积', knowledgePointPath: 'MATH/图形与几何/平面图形/圆的周长与面积', fusedRank: 2 },
]

describe('RRF 融合', () => {
  it('两路都命中的块排在只被一路命中的前面', () => {
    const fused = fuseByRrf([{ chunkId: 'a' }, { chunkId: 'b' }], [{ chunkId: 'a' }, { chunkId: 'c' }])
    expect([...fused.keys()][0]).toBe('a')
    expect(fused.get('a')!).toBeGreaterThan(fused.get('b')!)
  })

  it('只用名次，不用原始分数（同一名次的两路等权）', () => {
    const fused = fuseByRrf([{ chunkId: 'x' }], [{ chunkId: 'y' }])
    expect(fused.get('x')).toBe(fused.get('y'))
  })

  it('空输入返回空结果', () => {
    expect(fuseByRrf([], []).size).toBe(0)
  })
})

describe('精排输出校验', () => {
  it('只接受已知 id，未知 id 被丢弃', () => {
    expect(normalizeOrder(JSON.stringify({ order: ['b', 'zzz', 'a', 'c'] }), candidates)).toEqual(['b', 'a', 'c'])
  })

  it('重复 id 只保留一次', () => {
    expect(normalizeOrder(JSON.stringify({ order: ['b', 'b', 'a'] }), candidates)).toEqual(['b', 'a', 'c'])
  })

  it('遗漏的候选按融合顺序补到尾部（不能少给结果）', () => {
    expect(normalizeOrder(JSON.stringify({ order: ['c'] }), candidates)).toEqual(['c', 'a', 'b'])
  })

  it('非 JSON / 结构不对时退回融合顺序', () => {
    expect(normalizeOrder('我觉得 b 更相关', candidates)).toEqual(['a', 'b', 'c'])
    expect(normalizeOrder(JSON.stringify({ list: ['b'] }), candidates)).toEqual(['a', 'b', 'c'])
    expect(normalizeOrder(undefined, candidates)).toEqual(['a', 'b', 'c'])
  })
})

describe('精排保底名额', () => {
  it('融合头部不会被整体冲掉', () => {
    // 精排把 c 排到第一、a 压到最后
    const result = applyRerankWithKeep(['c', 'b', 'a'], candidates)
    // 融合前 RERANK_KEEP_FUSED 名（a,b）必须保住头部位置
    expect(result.slice(0, RERANK_KEEP_FUSED)).toEqual(['a', 'b'])
    expect(result).toHaveLength(3)
    expect(new Set(result)).toEqual(new Set(['a', 'b', 'c']))
  })

  it('精排顺序与融合一致时不改动', () => {
    expect(applyRerankWithKeep(['a', 'b', 'c'], candidates)).toEqual(['a', 'b', 'c'])
  })

  it('空精排结果原样返回，不制造空列表', () => {
    expect(applyRerankWithKeep([], candidates)).toEqual([])
  })
})

describe('受控精排', () => {
  it('按词面重叠真的改变顺序', async () => {
    const rerank = createFakeRerank()
    const order = await rerank.rerank('三角形面积怎么算', [...candidates].reverse())
    // b 是三角形面积，应被精排顶到第一（原融合顺序里它排第二）
    expect(order[0]).toBe('b')
  })
})

describe('受控 embedding', () => {
  it('同维度、归一化、确定性', async () => {
    const embedding = createFakeEmbedding()
    const [first] = await embedding.embed(['长方形周长怎么算'])
    const [again] = await embedding.embed(['长方形周长怎么算'])
    expect(first).toEqual(again)
    expect(first).toHaveLength(embedding.dim)
    const norm = Math.sqrt(first.reduce((sum, value) => sum + value * value, 0))
    expect(norm).toBeCloseTo(1, 6)
  })

  it('共享词越多余弦越近', async () => {
    const embedding = createFakeEmbedding()
    const [query, similar, different] = await embedding.embed([
      '长方形周长',
      '长方形的周长怎么算',
      '三角形面积公式',
    ])
    const cosine = (a: number[], b: number[]) => a.reduce((sum, value, index) => sum + value * b[index]!, 0)
    expect(cosine(query, similar)).toBeGreaterThan(cosine(query, different))
  })

  it('中文按 1-gram 与 2-gram 切，数字与符号保留', () => {
    const tokens = tokenizeForEmbedding('12 × 8 = ▢')
    expect(tokens).toContain('12')
    expect(tokens).toContain('×')
    expect(tokens).toContain('8')
  })
})
