/**
 * Rerank 端口（R 小步，本轮纳入）。
 *
 * RRF 只融合两路排名，Rerank 再判断「查询与候选内容」的相关性，两者职责不同。
 * 采用可开关适配器：关闭时直接用 RRF 顺序，开启后失败也要降级回 RRF，
 * 不能因为精排挂了就让用户看不到结果。
 */
export const RERANK = Symbol('MISTAKE_RERANK')

export interface RerankCandidate {
  /** 语义块 id，回写排序靠它对齐 */
  chunkId: string
  text: string
  knowledgePointPath: string
  /** 融合阶段的原始名次，用于「保底名额」不被精排整体冲掉 */
  fusedRank: number
}

export interface RerankPort {
  readonly name: string
  /** 返回按相关性从高到低的 chunkId 列表；只允许重排，不新增或丢弃候选 */
  rerank(query: string, candidates: RerankCandidate[]): Promise<string[]>
}

/** 关闭精排：原样返回融合顺序。 */
export function createNoopRerank(): RerankPort {
  return {
    name: 'off',
    async rerank(_query, candidates) {
      return candidates.map((candidate) => candidate.chunkId)
    },
  }
}
