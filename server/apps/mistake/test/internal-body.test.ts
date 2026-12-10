/** 内部运维接口的请求体窄化：分类重排与错因回填共用一份规则，这里把「没传 / null / 传了但不合法」钉住。 */
import { expect, it } from 'vitest'
import { ProblemError } from '@server/http'
import { optionalChildIdOf, recordOf } from '../src/mistakes/internal-body'

function problemOf(run: () => unknown): ProblemError {
  try {
    run()
  } catch (error) {
    return error as ProblemError
  }
  throw new Error('应当抛出 ProblemError')
}

it('没传 body 视作空对象', () => {
  expect(recordOf(undefined, '请求体必须是对象')).toEqual({})
  expect(recordOf(null, '请求体必须是对象')).toEqual({})
  expect(recordOf({ childId: 'c1' }, '请求体必须是对象')).toEqual({ childId: 'c1' })
})

it('传了 body 就必须是对象，否则 400 MISTAKE_INVALID_BODY 并带上调用方的提示', () => {
  for (const body of ['childId', 7, true]) {
    const problem = problemOf(() => recordOf(body, '请求体必须是对象'))
    expect(problem.status).toBe(400)
    expect(problem.type).toBe('MISTAKE_INVALID_BODY')
    expect(problem.detail).toBe('请求体必须是对象')
  }
})

it('可选的 childId：缺省与 null 都是不按孩子过滤，传了就得是非空字符串', () => {
  expect(optionalChildIdOf({})).toEqual({})
  expect(optionalChildIdOf({ childId: null })).toEqual({})
  expect(optionalChildIdOf({ childId: ' c1 ' })).toEqual({ childId: 'c1' })
  for (const childId of ['', '   ', 7]) {
    const problem = problemOf(() => optionalChildIdOf({ childId }))
    expect(problem.status).toBe(400)
    expect(problem.type).toBe('MISTAKE_INVALID_BODY')
  }
})
