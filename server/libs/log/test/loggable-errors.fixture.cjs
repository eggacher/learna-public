/** 供 log.test.cjs 的子进程加载：把四类异常经真实 logger 输出成 JSON，每行一个事件。 */
const { logger } = require('../dist')

const prismaValidation = new Error(
  [
    'Invalid `prisma.child.create()` invocation:',
    '{',
    '  data: {',
    '    nickname: "虚构标记-参数值",',
    '  }',
    '}',
    'Argument `gradeLevel` is missing.',
  ].join('\n'),
)
prismaValidation.name = 'PrismaClientValidationError'

let jsonSyntax
try {
  JSON.parse('{"text": "虚构标记-输入片段"?}')
} catch (error) {
  jsonSyntax = error
}

const refused = new TypeError('fetch failed', { cause: new Error('connect ECONNREFUSED 127.0.0.1:8000') })

logger.error('plain', new Error('普通异常文案'))
logger.error('prisma', prismaValidation)
logger.error('syntax', jsonSyntax)
logger.error('refused', refused)
