/** 门禁库验证模型调用落库与 30 天清理，不使用生产数据库。 */
import { afterAll, describe, expect, it } from 'vitest'
import { PrismaService } from '../src/prisma/prisma.module'
import { LlmObservationService } from '../src/tutor/llm-observation.service'
import { Scheduler } from '@server/scheduler'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { resolve } from 'node:path'

const execute = promisify(execFile)

const prisma = new PrismaService()
afterAll(async () => { await prisma.$disconnect() })

describe('模型调用保留期', () => {
  it('清理只删除早于 30 天的记录，保留边界内记录', async () => {
    const service = new LlmObservationService(prisma, new Scheduler())
    const marker = `cleanup-${Date.now()}-${Math.random()}`
    const base = { purpose: 'test', provider: 'test', model: 'test', status: 'OK', latencyMs: 1, requestPayload: { message: '样本' }, messageId: marker }
    await service.save(base)
    const recent = await prisma.llmCall.findFirstOrThrow({ where: { messageId: marker } })
    const old = await prisma.llmCall.create({ data: { ...base, callId: `${marker}-old`, createdAt: new Date(Date.now() - 31 * 86400000) } })
    try {
      const script = resolve(process.cwd(), '../../../scripts/llm-calls.mjs')
      const { stdout } = await execute(process.execPath, [script, '--messageId', marker, '--full'])
      const records = stdout.trim().split('\n').map(line => JSON.parse(line))
      expect(records).toHaveLength(2)
      expect(records.every(record => record.requestPayload.message === '样本')).toBe(true)
      await service.cleanExpired()
      expect(await prisma.llmCall.findUnique({ where: { callId: old.callId } })).toBeNull()
      expect(await prisma.llmCall.findUnique({ where: { callId: recent.callId } })).not.toBeNull()
    } finally {
      await prisma.llmCall.deleteMany({ where: { messageId: marker } })
    }
  })
})
