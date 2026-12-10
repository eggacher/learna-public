/**
 * account 内部只读客户端：取年级用于出题难度。
 * 取不到就当没有年级，不阻断出题——年级只是提示词里的一个提示。
 */
import { Injectable } from '@nestjs/common'
import { internalToken } from './account.client'

@Injectable()
export class AccountProfileClient {
  private readonly baseUrl = process.env.ACCOUNT_INTERNAL_URL ?? process.env.ACCOUNT_URL ?? 'http://localhost:3001'

  async fetchGradeLevel(childId: string): Promise<string | null> {
    const url = `${this.baseUrl}/internal/children/${encodeURIComponent(childId)}/profile`
    try {
      const response = await fetch(url, {
        headers: { 'x-internal-token': internalToken() },
        signal: AbortSignal.timeout(3_000),
      })
      if (!response.ok) return null
      const body = (await response.json()) as { gradeLevel?: unknown }
      return typeof body.gradeLevel === 'string' ? body.gradeLevel : null
    } catch {
      return null
    }
  }
}
