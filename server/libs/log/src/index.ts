/** 结构化运行日志及 HTTP、事件、调度任务共享的异步上下文。 */
import { AsyncLocalStorage } from 'node:async_hooks'
import pino, { type Logger } from 'pino'
import { ulid } from 'ulid'
import { toLoggableError } from './loggable-error'

export { loggableMessageOf, toLoggableError } from './loggable-error'
export type { LoggableError } from './loggable-error'

export interface LogContext {
  traceId?: string
  [key: string]: unknown
}

const storage = new AsyncLocalStorage<LogContext>()

/** 嵌套任务继承外层字段，同时用独立存储避免并发请求串线。 */
export function runWithLogContext<T>(fields: LogContext, callback: () => T): T {
  return storage.run({ ...storage.getStore(), ...fields }, callback)
}

export function logContext(): LogContext | undefined {
  return storage.getStore()
}

export function resolveLogFormat(format: string | undefined, isTerminal: boolean): 'pretty' | 'json' {
  if (format === 'pretty' || format === 'json') {
    return format
  }
  return isTerminal ? 'pretty' : 'json'
}

function createLogger(service?: string): Logger {
  const format = resolveLogFormat(process.env.LOG_FORMAT, Boolean(process.stdout.isTTY))
  return pino({
    ...(service ? { base: { service, pid: process.pid, hostname: process.env.HOSTNAME } } : {}),
    mixin: () => ({ ...storage.getStore() }),
    ...(format === 'pretty' ? { transport: { target: 'pino-pretty', options: { colorize: true } } } : {}),
  })
}

let activeLogger: Logger | undefined
let initializedService: string | undefined

export function initLogger(service: string): void {
  if (initializedService === service) {
    return
  }
  activeLogger = createLogger(service)
  initializedService = service
}

function writeLog(level: 'info' | 'warn' | 'error' | 'debug', message: string, details: unknown[]): void {
  activeLogger ??= createLogger()
  if (details.length === 0) {
    activeLogger[level](message)
    return
  }
  // 错误对象统一收敛：会夹带调用参数或输入片段的异常类型，不把 message 写进日志。
  const values = details.map(detail => detail instanceof Error ? toLoggableError(detail) : detail)
  activeLogger[level]({ details: values }, message)
}

/** 稳定的代理引用允许在进程初始化前导入日志器。 */
export const logger = {
  info(message: string, ...details: unknown[]): void {
    writeLog('info', message, details)
  },
  warn(message: string, ...details: unknown[]): void {
    writeLog('warn', message, details)
  },
  error(message: string, ...details: unknown[]): void {
    writeLog('error', message, details)
  },
  debug(message: string, ...details: unknown[]): void {
    writeLog('debug', message, details)
  },
}

interface TraceRequest {
  headers: { 'x-trace-id'?: string | string[] }
}

/** 缺少上游标识时生成并写回 header，使错误响应与日志使用同一 traceId。 */
export function logContextMiddleware(): (request: TraceRequest, response: unknown, next: () => void) => void {
  return (request, _response, next) => {
    const header = request.headers['x-trace-id']
    const traceId = typeof header === 'string' && header.trim() ? header : ulid()
    request.headers['x-trace-id'] = traceId
    runWithLogContext({ traceId }, next)
  }
}
