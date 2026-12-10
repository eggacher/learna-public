/**
 * problem+json（技术决策 D5）：type 为上下文前缀短码（如 ACCOUNT_USERNAME_TAKEN），
 * 附 traceId 便于跨服务排障。
 */
import { ArgumentsHost, Catch, ExceptionFilter, HttpException } from '@nestjs/common'
import { logger } from '@server/log'
import { reportHttpError } from '@server/error-tracking'
import type { Request, Response } from 'express'

export class ProblemError extends Error {
  constructor(
    readonly status: number,
    readonly type: string,
    readonly detail?: string,
    readonly extensions?: Record<string, unknown>,
  ) {
    super(detail ? `${type}: ${detail}` : type)
  }
}

const TITLES: Record<number, string> = {
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  409: 'Conflict',
  500: 'Internal Server Error',
}

export interface ProblemBody {
  type: string
  title: string
  status: number
  detail?: string
  traceId: string
}

@Catch()
export class ProblemExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp()
    const res = ctx.getResponse<Response>()
    const req = ctx.getRequest<Request>()
    const traceId = (req.headers['x-trace-id'] as string | undefined) ?? ''

    let status = 500
    let type = 'INTERNAL'
    let detail: string | undefined

    if (exception instanceof ProblemError) {
      ;({ status, type, detail } = exception)
    } else if (exception instanceof HttpException) {
      status = exception.getStatus()
      type = 'HTTP_ERROR'
      const body = exception.getResponse()
      detail = typeof body === 'string' ? body : (body as { message?: string }).message
    }

    // 未预期的异常必须留痕：否则线上只剩一个裸 500，排障完全无从下手。
    if (status >= 500 && !(exception instanceof ProblemError)) {
      logger.error(`[problem] unexpected error traceId=${traceId || '-'}`, exception)
    }

    if (status >= 500) {
      try {
        // 只传候选模板，追踪模块会映射到固定允许列表；不得上传原始 URL。
        reportHttpError(exception instanceof ProblemError ? 'PROBLEM' : 'UNEXPECTED', req.method, req.route?.path, status, exception instanceof ProblemError ? exception.type : undefined)
      } catch {
        // 属性访问或追踪故障不能改变原有错误响应。
      }
    }

    const extensions = exception instanceof ProblemError ? exception.extensions : undefined
    const problem: ProblemBody = { ...extensions, type, title: TITLES[status] ?? 'Error', status, detail, traceId }
    res.status(status).json(problem)
  }
}
