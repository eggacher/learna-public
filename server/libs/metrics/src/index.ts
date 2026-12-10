/** 低基数业务指标；采集失败始终与业务执行隔离。 */
import { collectDefaultMetrics, Counter, Histogram, Registry } from 'prom-client'

const registry = new Registry()
collectDefaultMetrics({ register: registry })

const requests = new Counter({
  name: 'learna_http_requests_total', help: 'HTTP 请求数', labelNames: ['method', 'route', 'status'], registers: [registry],
})
const requestDuration = new Histogram({
  name: 'learna_http_request_duration_seconds', help: 'HTTP 请求时长（秒）', labelNames: ['method', 'route', 'status'], registers: [registry],
})
const events = new Counter({
  name: 'learna_mq_consumed_total', help: 'MQ 消费数', labelNames: ['status'], registers: [registry],
})
const eventDuration = new Histogram({
  name: 'learna_mq_consume_duration_seconds', help: 'MQ 消费时长（秒）', labelNames: ['status'], registers: [registry],
})
const cronRuns = new Counter({
  name: 'learna_cron_runs_total', help: '定时任务执行数', labelNames: ['job', 'status'], registers: [registry],
})
const llmCalls = new Counter({
  name: 'learna_llm_calls_total', help: '已接入观测链路的 LLM 调用数', labelNames: ['provider', 'purpose', 'status'], registers: [registry],
})
const tutorTurns = new Counter({
  name: 'learna_tutor_turns_total', help: '解惑回应轮数（按意图与出路）', labelNames: ['intent', 'branch'], registers: [registry],
})
const tutorTurnDuration = new Histogram({
  name: 'learna_tutor_turn_duration_seconds',
  help: '解惑每轮从领取孩子消息到回应落库的时长（秒）',
  labelNames: ['intent'],
  // 一轮含分类与生成两次模型调用，默认桶（上限 10 秒）分不清慢在哪一档
  buckets: [0.5, 1, 2, 3, 5, 8, 13, 20, 30, 60],
  registers: [registry],
})
const tutorToolCalls = new Counter({
  name: 'learna_tutor_tool_calls_total', help: '解惑会话工具提议数（按执行结果）', labelNames: ['name', 'outcome'], registers: [registry],
})
const errorTrackingOutcomes = new Counter({
  name: 'learna_error_tracking_outcomes_total', help: '错误追踪发送与丢弃次数', labelNames: ['reason'], registers: [registry],
})

/** 指标是旁路，不能因采集异常中断请求、消息确认或任务。 */
function safelyRecord(action: () => void): void {
  try {
    action()
  } catch {
    // 指标系统异常不影响业务，也不打印可能包含敏感信息的标签。
  }
}

export function recordHttp(method: string, route: string, status: number, seconds: number): void {
  safelyRecord(() => {
    const normalizedMethod = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'HEAD'].includes(method) ? method : 'OTHER'
    const labels = { method: normalizedMethod, route, status: String(status) }
    requests.inc(labels)
    requestDuration.observe(labels, seconds)
  })
}

export function recordMessage(status: 'ok' | 'error' | 'duplicate' | 'invalid', seconds: number): void {
  safelyRecord(() => {
    events.inc({ status })
    eventDuration.observe({ status }, seconds)
  })
}

const jobNames = new Set<string>()

/** 仅使用代码注册的任务名；数量上限避免动态任务名造成标签膨胀。 */
export function registerJob(name: string): void {
  if (jobNames.size < 100 && /^[a-z0-9][a-z0-9._-]{0,79}$/.test(name)) {
    jobNames.add(name)
  }
}

export function recordCron(name: string, status: 'ok' | 'error'): void {
  safelyRecord(() => cronRuns.inc({ job: jobNames.has(name) ? name : 'other', status }))
}

export function recordLlm(provider: string, purpose: string, status: 'OK' | 'ERROR' | 'TIMEOUT' | 'FALLBACK' | 'CANCELLED'): void {
  safelyRecord(() => {
    const normalizedProvider = ['openai-compatible', 'fake', 'fake-asr', 'baidu-asr'].includes(provider) ? provider : 'other'
    const normalizedPurpose = ['classify', 'generate', 'asr'].includes(purpose) ? purpose : 'other'
    llmCalls.inc({ provider: normalizedProvider, purpose: normalizedPurpose, status })
  })
}

const TUTOR_INTENTS = ['QUESTION', 'MISTAKE_REVIEW', 'INSIGHT_ANALYSIS', 'TASK_HELP', 'SMALL_TALK', 'DICTATION', 'SAFETY_REFUSAL']
const TUTOR_BRANCHES = ['SAFETY_TEMPLATE', 'TOOL_CARD', 'CLARIFICATION', 'GENERATED']
const TUTOR_TOOLS = ['prepare_dictation']
const TUTOR_TOOL_OUTCOMES = ['EXECUTED', 'INVALID_ARGS', 'BAD_SOURCE_TURN', 'NOT_QUOTED', 'UNKNOWN_TOOL', 'SKIPPED']

/** 取值不在允许列表里一律记 other：标签只能来自代码常量，不能被模型输出撑大。 */
function allowedLabel(value: string, allowed: string[]): string {
  return allowed.includes(value) ? value : 'other'
}

export function recordTutorTurn(intent: string, branch: string, seconds: number): void {
  safelyRecord(() => {
    const normalizedIntent = allowedLabel(intent, TUTOR_INTENTS)
    tutorTurns.inc({ intent: normalizedIntent, branch: allowedLabel(branch, TUTOR_BRANCHES) })
    tutorTurnDuration.observe({ intent: normalizedIntent }, seconds)
  })
}

export function recordTutorTool(name: string, outcome: string): void {
  safelyRecord(() => tutorToolCalls.inc({ name: allowedLabel(name, TUTOR_TOOLS), outcome: allowedLabel(outcome, TUTOR_TOOL_OUTCOMES) }))
}

export type ErrorTrackingOutcome = 'SENT' | 'RATE_LIMITED' | 'QUEUE_FULL' | 'CHECK_FAILED' | 'SEND_FAILED' | 'DISABLED' | 'INVALID_SOURCE'

/** 只接受固定原因码，避免把事件内容作为指标标签。 */
export function recordErrorTracking(outcome: ErrorTrackingOutcome): void {
  safelyRecord(() => errorTrackingOutcomes.inc({ reason: outcome }))
}

export function metricsContentType(): string {
  return registry.contentType
}

export function renderMetrics(): Promise<string> {
  return registry.metrics()
}

export { metricsMiddleware, startMetricsServer } from './http'
