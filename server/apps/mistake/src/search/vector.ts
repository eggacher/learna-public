/** 向量写入与字面量拼装：pgvector 细节不进入主索引流程。 */
export function toVectorLiteral(vector: number[]): string {
  return `[${vector.map((value) => (Number.isFinite(value) ? value : 0)).join(',')}]`
}
