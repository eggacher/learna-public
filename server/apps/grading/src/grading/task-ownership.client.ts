/**
 * 任务归属只读校验：批改服务不落跨库外键，也不写任务服务。
 * 走内部端点（x-internal-token），与 account 的 childId 归属校验同一模式。
 */
import { ProblemError } from '@server/http'

export async function requireTaskOwnership(
  childId: string,
  taskId: string,
  traceId: string,
): Promise<void> {
  const base = process.env.TASK_URL ?? 'http://localhost:3002'
  let response: Response
  try {
    response = await fetch(`${base}/internal/children/${childId}/tasks/${taskId}/ownership`, {
      headers: {
        'x-trace-id': traceId,
        'x-internal-token': process.env.INTERNAL_TOKEN ?? 'dev-internal-change-me',
      },
    })
  } catch {
    throw new ProblemError(502, 'GRADING_TASK_SERVICE_UNAVAILABLE', '任务服务暂不可用')
  }
  if (response.status === 404) {
    throw new ProblemError(404, 'GRADING_TASK_NOT_FOUND', '任务不存在或不属于该孩子')
  }
  if (!response.ok) {
    throw new ProblemError(502, 'GRADING_TASK_SERVICE_UNAVAILABLE', '任务服务暂不可用')
  }
}
