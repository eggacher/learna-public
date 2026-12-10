/** 验证日志上下文隔离、请求标识、异常收敛及 JSON 输出。 */
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const { resolve } = require('node:path')
const { resolveLogFormat, runWithLogContext, logContext, logContextMiddleware, loggableMessageOf } = require('../dist')

test('格式由显式配置优先决定，否则按终端选择', () => {
  assert.equal(resolveLogFormat(undefined, true), 'pretty')
  assert.equal(resolveLogFormat(undefined, false), 'json')
  assert.equal(resolveLogFormat('json', true), 'json')
  assert.equal(resolveLogFormat('pretty', false), 'pretty')
})

test('并发及嵌套上下文相互隔离', async () => {
  const result = await Promise.all(['first', 'second'].map(traceId => runWithLogContext({ traceId }, async () => {
    await new Promise(resolve => setImmediate(resolve))
    const nested = runWithLogContext({ eventId: 'event' }, () => ({ ...logContext() }))
    return [logContext().traceId, nested, logContext().eventId]
  })))
  assert.deepEqual(result, [['first', { traceId: 'first', eventId: 'event' }, undefined], ['second', { traceId: 'second', eventId: 'event' }, undefined]])
  assert.equal(logContext(), undefined)
})

test('HTTP 缺少标识时补齐 header，已有标识原样透传', () => {
  for (const initial of [undefined, 'upstream-id']) {
    const request = { headers: { 'x-trace-id': initial } }
    logContextMiddleware()(request, {}, () => {
      assert.equal(logContext().traceId, request.headers['x-trace-id'])
    })
    assert.ok(request.headers['x-trace-id'])
    if (initial) assert.equal(request.headers['x-trace-id'], initial)
  }
})

test('显式 pretty 在重定向场景仍能加载并输出可读文本', () => {
  const child = spawnSync(process.execPath, ['-e', "require('./dist').logger.info('pretty-check')"], { cwd: require('node:path').resolve(__dirname, '..'), env: { ...process.env, LOG_FORMAT: 'pretty' }, encoding: 'utf8' })
  assert.equal(child.status, 0, child.stderr)
  assert.match(child.stdout, /pretty-check/)
  assert.throws(() => JSON.parse(child.stdout))
})

test('未初始化也可输出 JSON，初始化后带服务名和上下文', () => {
  const script = `const {logger, initLogger, runWithLogContext}=require('./dist'); logger.info('before'); initLogger('tutor'); runWithLogContext({traceId:'trace-test'},()=>logger.error('failure',new Error('bad')))`
  const child = spawnSync(process.execPath, ['-e', script], { cwd: require('node:path').resolve(__dirname, '..'), env: { ...process.env, LOG_FORMAT: 'json' }, encoding: 'utf8' })
  assert.equal(child.status, 0, child.stderr)
  const [before, after] = child.stdout.trim().split('\n').map(JSON.parse)
  assert.equal(before.msg, 'before')
  assert.equal(after.service, 'tutor')
  assert.equal(after.traceId, 'trace-test')
  assert.equal(after.details[0].message, 'bad')
})

test('异常进日志前收敛：普通异常保留 message，调用参数与输入片段不写入，cause 链走同一套规则', () => {
  const fixture = resolve(__dirname, 'loggable-errors.fixture.cjs')
  const child = spawnSync(process.execPath, [fixture], { env: { ...process.env, LOG_FORMAT: 'json' }, encoding: 'utf8' })
  assert.equal(child.status, 0, child.stderr)
  const events = child.stdout.trim().split('\n').map(JSON.parse)
  assert.deepEqual(events.map(event => event.msg), ['plain', 'prisma', 'syntax', 'refused'])
  const [plain, prisma, syntax, refused] = events.map(event => event.details[0])
  assert.equal(plain.message, '普通异常文案')
  assert.ok(plain.stack.startsWith('    at '))
  assert.equal(prisma.type, 'PrismaClientValidationError')
  assert.equal(prisma.message, 'Invalid `prisma.child.create()` invocation')
  assert.equal(syntax.type, 'SyntaxError')
  assert.equal(syntax.message, undefined)
  assert.equal(refused.message, 'fetch failed')
  assert.equal(refused.cause.message, 'connect ECONNREFUSED 127.0.0.1:8000')
  assert.doesNotMatch(child.stdout, /虚构标记/)
})

test('只取 message 的调用点走同一套保留规则', () => {
  const prismaValidation = new Error('Invalid `prisma.child.update()` invocation:\n{ data: { nickname: "虚构标记-参数值" } }')
  prismaValidation.name = 'PrismaClientValidationError'
  let jsonSyntax
  try {
    JSON.parse('{"text":"虚构标记-输入片段"?}')
  } catch (error) {
    jsonSyntax = error
  }
  const unknownRequest = new Error('Raw query failed. Code: `22P02`. Message: `invalid input syntax for type uuid: "虚构标记-输入值"`')
  unknownRequest.name = 'PrismaClientUnknownRequestError'
  assert.equal(loggableMessageOf(new Error('普通异常文案')), '普通异常文案')
  assert.equal(loggableMessageOf(prismaValidation), 'Invalid `prisma.child.update()` invocation')
  assert.equal(loggableMessageOf(jsonSyntax), 'SyntaxError')
  assert.equal(loggableMessageOf(unknownRequest), 'PrismaClientUnknownRequestError')
  assert.doesNotMatch(loggableMessageOf(prismaValidation) + loggableMessageOf(jsonSyntax) + loggableMessageOf(unknownRequest), /虚构标记/)
})
