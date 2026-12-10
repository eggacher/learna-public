/**
 * 用真实的 Prisma 错误类核对日志库的收敛规则：升级 Prisma 后若类名变了，收敛不能悄悄失效。
 * 不连数据库，只构造错误实例。
 */
import { describe, expect, it } from 'vitest'
import { toLoggableError } from '@server/log'
import { PrismaClientUnknownRequestError, PrismaClientValidationError } from '../src/generated/client'

describe('日志隐私收敛', () => {
  it('真实的 Prisma 参数校验错误只留调用行，不带调用参数', () => {
    const message = [
      'Invalid `prisma.child.create()` invocation:',
      '{',
      '  data: {',
      '    nickname: "虚构标记-参数值",',
      '  }',
      '}',
      'Argument `parentId` is missing.',
    ].join('\n')
    const error = new PrismaClientValidationError(message, { clientVersion: 'test' })

    const loggable = toLoggableError(error)

    expect(loggable.type).toBe('PrismaClientValidationError')
    expect(loggable.message).toBe('Invalid `prisma.child.create()` invocation')
    expect(JSON.stringify(loggable)).not.toContain('虚构标记-参数值')
  })

  it('真实的 Prisma 未知请求错误只留类型，不带数据库原生报错文本', () => {
    const error = new PrismaClientUnknownRequestError(
      'Raw query failed. Code: `22P02`. Message: `invalid input syntax for type uuid: "虚构标记-输入值"`',
      { clientVersion: 'test' },
    )

    const loggable = toLoggableError(error)

    expect(loggable.type).toBe('PrismaClientUnknownRequestError')
    expect(loggable.message).toBeUndefined()
    expect(JSON.stringify(loggable)).not.toContain('虚构标记-输入值')
  })
})
