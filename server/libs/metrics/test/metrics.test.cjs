/** 验证指标名称、有限标签及默认进程指标。 */
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { Counter } = require('prom-client')
const { metricsMiddleware, recordHttp, recordMessage, recordCron, recordLlm, recordTutorTurn, recordTutorTool, registerJob, renderMetrics } = require('../dist')

test('按低基数标签记录各类指标', async () => {
  recordHttp('GET', '/children/:childId', 200, 0.01)
  recordMessage('ok', 0.02)
  registerJob('task.daily-rollover')
  recordCron('task.daily-rollover', 'ok')
  recordLlm('openai-compatible', 'classify', 'FALLBACK')
  const text = await renderMetrics()
  assert.match(text, /process_cpu_user_seconds_total/)
  assert.match(text, /learna_http_requests_total\{method="GET",route="\/children\/:childId",status="200"\} 1/)
  assert.match(text, /learna_mq_consumed_total\{status="ok"\} 1/)
  assert.match(text, /learna_cron_runs_total\{job="task.daily-rollover",status="ok"\} 1/)
  assert.match(text, /learna_llm_calls_total\{provider="openai-compatible",purpose="classify",status="FALLBACK"\} 1/)
})

test('S32 解惑轮次与会话工具指标只用允许列表里的标签', async () => {
  recordTutorTurn('DICTATION', 'TOOL_CARD', 2.5)
  recordTutorTurn('模型编的意图', '奇怪分支', 1)
  recordTutorTool('prepare_dictation', 'NOT_QUOTED')
  recordTutorTool('rm_rf', 'EXECUTED')
  const text = await renderMetrics()
  assert.match(text, /learna_tutor_turns_total\{intent="DICTATION",branch="TOOL_CARD"\} 1/)
  assert.match(text, /learna_tutor_turns_total\{intent="other",branch="other"\} 1/)
  assert.match(text, /learna_tutor_turn_duration_seconds_bucket\{le="3",intent="DICTATION"\} 1/)
  assert.match(text, /learna_tutor_tool_calls_total\{name="prepare_dictation",outcome="NOT_QUOTED"\} 1/)
  assert.match(text, /learna_tutor_tool_calls_total\{name="other",outcome="EXECUTED"\} 1/)
  assert.doesNotMatch(text, /模型编的意图|rm_rf/)
})

test('网关代理路径不泄漏实际标识，结束和关闭不会重复计数', async () => {
  const response = new EventEmitter()
  response.statusCode = 200
  metricsMiddleware()({ method: 'GET', path: '/api/v1/children/secret-id', originalUrl: '/api/v1/children/secret-id' }, response, () => {})
  response.emit('finish')
  response.emit('close')
  const text = await renderMetrics()
  assert.doesNotMatch(text, /secret-id/)
  assert.match(text, /learna_http_requests_total\{method="GET",route="\/api\/v1\/\*",status="200"\} 1/)
})

test('指标库异常不向业务调用方传播', () => {
  const originalIncrement = Counter.prototype.inc
  Counter.prototype.inc = () => { throw new Error('模拟指标故障') }
  try {
    assert.doesNotThrow(() => recordHttp('GET', '/healthz', 200, 0.01))
    assert.doesNotThrow(() => recordMessage('ok', 0.01))
    assert.doesNotThrow(() => recordCron('task.daily-rollover', 'ok'))
    assert.doesNotThrow(() => recordLlm('fake', 'classify', 'OK'))
    assert.doesNotThrow(() => recordTutorTurn('QUESTION', 'GENERATED', 1))
    assert.doesNotThrow(() => recordTutorTool('prepare_dictation', 'EXECUTED'))
  } finally {
    Counter.prototype.inc = originalIncrement
  }
})

test('未知供应商、用途和未注册任务归入 other', async () => {
  recordLlm('sensitive-provider', 'sensitive-purpose', 'ERROR')
  recordCron('unknown-job', 'error')
  const text = await renderMetrics()
  assert.doesNotMatch(text, /sensitive-provider|sensitive-purpose|unknown-job/)
  assert.match(text, /learna_llm_calls_total\{provider="other",purpose="other",status="ERROR"\} 1/)
  assert.match(text, /learna_cron_runs_total\{job="other",status="error"\} 1/)
})
