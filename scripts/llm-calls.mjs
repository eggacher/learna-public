#!/usr/bin/env node
/**
 * 运维本地只读查询各服务的模型调用（S19）；完整内容含儿童敏感信息，勿贴到公开渠道。
 *
 *   node scripts/llm-calls.mjs --service mistake --since 2h
 *   node scripts/llm-calls.mjs --service tutor --messageId 01J... --full
 *
 * tutor 带 --messageId（孩子消息）且回应带决策记录时，最后再打一行 turnTrace（S32，只有枚举、没有 callId）。
 */
import { SERVICES, clientFor, sinceDate } from './lib/llm-call-services.mjs'

const args = process.argv.slice(2)
const options = {}
for (let i = 0; i < args.length; i += 1) {
  const key = args[i]
  if (key === '--full') {
    options.full = true
  } else if (['--service', '--messageId', '--traceId', '--purpose', '--status', '--since'].includes(key) && args[i + 1]) {
    options[key.slice(2)] = args[++i]
  } else {
    throw new Error(`未知参数或缺少参数值：${key}`)
  }
}
/**
 * 孩子消息对应的那条回应上的决策记录：同会话里紧随其后的第一条小书童消息。
 * 消息主键是 ULID，按主键比较就是按创建先后，不必再比时间戳。
 */
async function turnTraceOf(client, childMessageId) {
  const child = await client.chatMessage.findUnique({ where: { messageId: childMessageId }, select: { sessionId: true } })
  if (!child) {
    return null
  }
  const reply = await client.chatMessage.findFirst({
    where: { sessionId: child.sessionId, role: 'ASSISTANT', messageId: { gt: childMessageId } },
    orderBy: { messageId: 'asc' },
    select: { messageId: true, turnTrace: true },
  })
  return reply?.turnTrace ? { replyMessageId: reply.messageId, ...reply.turnTrace } : null
}

const service = options.service ?? 'tutor'
if (!SERVICES[service]) {
  throw new Error(`未知服务：${service}（可选：${Object.keys(SERVICES).join(' / ')}）`)
}
const prisma = clientFor(service)
const where = {}
for (const key of ['messageId', 'traceId', 'purpose', 'status']) {
  if (options[key]) where[key] = options[key]
}
const since = sinceDate(options.since)
if (since) {
  where.createdAt = { gte: since }
}
try {
  const rows = await prisma.llmCall.findMany({ where, orderBy: { createdAt: 'desc' }, take: 100 })
  for (const row of rows) {
    const { requestPayload, responsePayload, imageRefs, ...summary } = row
    console.log(JSON.stringify({ service, ...(options.full ? row : summary) }))
  }
  if (service === 'tutor' && options.messageId) {
    // 只在真有回应记录时追加：这一行没有 callId，按行解析调用记录的脚本可据此区分
    const turnTrace = await turnTraceOf(prisma, options.messageId)
    if (turnTrace) {
      console.log(JSON.stringify({ service, turnTrace }))
    }
  }
} finally {
  await prisma.$disconnect()
}
