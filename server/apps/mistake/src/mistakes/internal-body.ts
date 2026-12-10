/**
 * 内部运维接口的请求体窄化：body 以 unknown 接收、手工校验（仓库约定，不依赖运行时校验库）。
 * 分类重排与错因回填两个内部端点共用，避免各写一份「必须是对象 / childId 非空」。
 */
import { ProblemError } from '@server/http'

/** 没传 body（undefined/null）视作空对象；传了就必须是对象。提示语由调用方给。 */
export function recordOf(body: unknown, detail: string): Record<string, unknown> {
  if (body === undefined || body === null) {
    return {}
  }
  if (typeof body !== 'object') {
    throw new ProblemError(400, 'MISTAKE_INVALID_BODY', detail)
  }
  return body as Record<string, unknown>
}

/** 可选的 childId：缺省或 null 都表示「不按孩子过滤」，与 auth 样板的 validateDeviceLabel 同口径。 */
export function optionalChildIdOf(record: Record<string, unknown>): { childId?: string } {
  const childId = record.childId
  if (childId === undefined || childId === null) {
    return {}
  }
  if (typeof childId !== 'string' || !childId.trim()) {
    throw new ProblemError(400, 'MISTAKE_INVALID_BODY', 'childId 必须是非空字符串')
  }
  return { childId: childId.trim() }
}
