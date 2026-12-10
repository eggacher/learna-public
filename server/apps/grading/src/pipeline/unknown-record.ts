/** 将外部未知值窄化为普通记录，供供应商响应与内部边界校验复用。 */
export function asRecord(value: unknown): Record<string, unknown> | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return null
  }
  return value as Record<string, unknown>
}
