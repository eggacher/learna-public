/** 网关自身故障使用固定路由标签，不读取请求路径。 */
import { reportHttpError } from '@server/error-tracking'

export function reportGatewayHttpError(method: unknown, status: number, problemType?: unknown): void {
  reportHttpError('PROBLEM', method, '/api/v1/*', status, problemType)
}
