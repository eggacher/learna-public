/** 把异常收敛成可进日志的摘要：默认保留类型、message 与调用帧，会夹带数据的异常不输出 message。 */

/** 可进日志的异常摘要。stack 只含调用帧，多行 message 不会在 stack 首部再出现一遍。 */
export interface LoggableError {
  type: string
  message?: string
  stack?: string
  cause?: LoggableError
}

/**
 * 这些异常类型的 message 整段不保留：
 * - SyntaxError：JSON 解析失败会带一段输入片段。
 * - PrismaClientUnknownRequestError：数据库原生报错文本，可能带非法输入的值。
 *   已知请求错误（P2002 等）的 message 是不含值的固定模板，不在名单里。
 */
const MESSAGE_WITHHELD_TYPES = new Set(['SyntaxError', 'PrismaClientUnknownRequestError'])

/** Prisma 参数校验错误的 message 会打印整份调用参数，只保留不含参数值的首行。 */
const PRISMA_VALIDATION_ERROR = 'PrismaClientValidationError'
// 匹配到的文本只有模型名与操作名，取不到（例如原生查询）时整个 message 都不保留。
const PRISMA_INVOCATION_LINE = /Invalid `prisma\.[\w.]+\(\)` invocation/

/** fetch 的「connect ECONNREFUSED 主机:端口」只存在于 cause 里，排障离不开；层数封顶避免自引用成环。 */
const MAX_CAUSE_DEPTH = 3

/** 按异常类型决定可进日志的 message：未知类型原样保留，已知会夹带数据的只留安全首行或不留。 */
function retainedMessageOf(error: Error): string | undefined {
  if (MESSAGE_WITHHELD_TYPES.has(error.name)) {
    return undefined
  }
  if (error.name === PRISMA_VALIDATION_ERROR) {
    return PRISMA_INVOCATION_LINE.exec(error.message)?.[0]
  }
  return error.message
}

/** 只取以 at 开头的调用帧。 */
function callFramesOf(error: Error): string | undefined {
  if (!error.stack) {
    return undefined
  }
  const frames = error.stack.split('\n').filter((line) => line.trimStart().startsWith('at '))
  return frames.length > 0 ? frames.join('\n') : undefined
}

export function toLoggableError(error: Error, causeDepth = 0): LoggableError {
  const loggable: LoggableError = { type: error.name || 'Error' }
  const message = retainedMessageOf(error)
  if (message !== undefined) {
    loggable.message = message
  }
  loggable.stack = callFramesOf(error)
  if (error.cause instanceof Error && causeDepth < MAX_CAUSE_DEPTH) {
    loggable.cause = toLoggableError(error.cause, causeDepth + 1)
  }
  return loggable
}

/** 只需要 message 的调用点使用，与 toLoggableError 是同一套保留规则。 */
export function loggableMessageOf(error: Error): string {
  return retainedMessageOf(error) ?? (error.name || 'Error')
}
