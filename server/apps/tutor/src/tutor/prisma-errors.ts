/**
 * Prisma 错误归类：唯一键冲突要分清「撞的是幂等键」还是别的约束，
 * 前者可以复用已有行，后者必须原样上抛，不能一律吞掉。
 */
export function isUniqueViolation(error: unknown, field: string): boolean {
  const code = (error as { code?: string }).code
  if (code !== 'P2002') return false
  const target = (error as { meta?: { target?: unknown } }).meta?.target
  if (target === undefined) return true
  return Array.isArray(target) ? target.includes(field) : String(target).includes(field)
}
