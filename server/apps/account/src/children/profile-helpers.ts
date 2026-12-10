/** 校验档案输入并转换响应，统一上海业务日期口径。 */
import type { Request } from 'express'
import type { Child } from '../generated/client'
import { verifyAccessToken } from '@server/auth'
import { ProblemError } from '@server/http'

export function requireParent(req: Request): string {
  const auth = req.headers.authorization
  if (!auth?.startsWith('Bearer ')) {
    throw new ProblemError(401, 'ACCOUNT_UNAUTHENTICATED', '缺少 Bearer 令牌')
  }
  try {
    return verifyAccessToken(
      auth.slice(7),
      process.env.JWT_SECRET ?? 'dev-secret-change-me',
    ).sub
  } catch {
    throw new ProblemError(401, 'ACCOUNT_INVALID_TOKEN', '令牌无效')
  }
}
export function traceOf(req: Request): string {
  return String(req.headers['x-trace-id'] ?? 'no-trace')
}
export function toShanghaiDate(at: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(at)
}
export function validateProfileFields(
  body: Record<string, unknown>,
  creating: boolean,
) {
  const data: {
    nickname?: string
    gradeLevel?: string
    avatarUrl?: string | null
    textbookMath?: string | null
    textbookEnglish?: string | null
  } = {}
  if (creating || body.nickname !== undefined) {
    if (typeof body.nickname !== 'string' || !body.nickname.trim()) {
      throw new ProblemError(400, 'ACCOUNT_NICKNAME_REQUIRED', '昵称必填')
    }
    data.nickname = body.nickname
  }
  if (creating || body.gradeLevel !== undefined) {
    if (
      typeof body.gradeLevel !== 'string' ||
      !/^GRADE_[3-9]$/.test(body.gradeLevel)
    ) {
      throw new ProblemError(
        400,
        'ACCOUNT_GRADE_LEVEL_INVALID',
        '年级必须为 GRADE_3 至 GRADE_9',
      )
    }
    data.gradeLevel = body.gradeLevel
  }
  for (const key of ['avatarUrl', 'textbookMath', 'textbookEnglish'] as const) {
    const value = body[key]
    if (value === undefined) {
      continue
    }
    if (value !== null && typeof value !== 'string') {
      throw new ProblemError(
        400,
        'ACCOUNT_PROFILE_FIELD_INVALID',
        key + ' 必须为字符串或 null',
      )
    }
    data[key] = value
  }
  return data
}
export function toProfileDto(row: Child) {
  return {
    childId: row.id,
    nickname: row.nickname,
    gradeLevel: row.gradeLevel,
    avatarUrl: row.avatarUrl,
    textbookMath: row.textbookMath,
    textbookEnglish: row.textbookEnglish,
    reviewLimit: row.reviewLimit,
    pendingReviewLimit: row.pendingReviewLimit,
    pendingEffectiveFrom:
      row.pendingEffectiveFrom?.toISOString().slice(0, 10) ?? null,
  }
}
