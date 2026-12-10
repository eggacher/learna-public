/**
 * 错题的键集游标（D5）：游标是排序键 (collectedAt,id) 的 base64url，不是纯 offset。
 * 列表与存量回填共用一套编码，只是扫描方向相反。
 *
 * 错题会随时间插入，offset 会漂移漏行；条件永远写成「严格越过上一行排序键」，保证不重不漏。
 */
export interface CursorRow {
  collectedAt: Date
  id: string
}

/** 列表从新到旧翻页：取排序键严格小于游标的行。 */
export function beforeCursorFilter(cursor: unknown) {
  const decoded = decodeCursor(cursor)
  if (!decoded) {
    return {}
  }
  return {
    OR: [
      { collectedAt: { lt: decoded.collectedAt } },
      { collectedAt: decoded.collectedAt, id: { lt: decoded.id } },
    ],
  }
}

/** 存量回填从旧到新扫描：取排序键严格大于游标的行。 */
export function afterCursorFilter(cursor: unknown) {
  const decoded = decodeCursor(cursor)
  if (!decoded) {
    return {}
  }
  return {
    OR: [
      { collectedAt: { gt: decoded.collectedAt } },
      { collectedAt: decoded.collectedAt, id: { gt: decoded.id } },
    ],
  }
}

/** 游标解不出来（没传、格式错、日期非法）一律当作从头开始，不替调用方报错。 */
export function decodeCursor(cursor: unknown): CursorRow | null {
  if (typeof cursor !== 'string' || !cursor) {
    return null
  }
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as {
      collectedAt?: string
      id?: string
    }
    if (!parsed.collectedAt || !parsed.id) {
      return null
    }
    const collectedAt = new Date(parsed.collectedAt)
    if (Number.isNaN(collectedAt.getTime())) {
      return null
    }
    return { collectedAt, id: parsed.id }
  } catch {
    return null
  }
}

export function encodeCursor(row: CursorRow): string {
  return Buffer.from(JSON.stringify({ collectedAt: row.collectedAt.toISOString(), id: row.id })).toString(
    'base64url',
  )
}
