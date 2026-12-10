/** pgvector 文本字面量：'[0.1,0.2]'。非有限值清零，避免脏向量污染排序。 */
export function toVectorLiteral(vector: number[]): string {
  return `[${vector.map((value) => (Number.isFinite(value) ? value : 0)).join(',')}]`
}
