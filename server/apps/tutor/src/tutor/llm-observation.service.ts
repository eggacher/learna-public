/** tutor 模型观测持久化及定期清理；观测数据不参与业务判断。 */
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common'
import { newId } from '@server/http'
import { SCHEDULER, Scheduler } from '@server/scheduler'
import type { LlmCallRecord, LlmCallSink } from '@server/llm'
import { Prisma } from '../generated/client'
import { PrismaService } from '../prisma/prisma.module'

@Injectable()
export class LlmObservationService implements LlmCallSink, OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(SCHEDULER) private readonly scheduler: Scheduler,
  ) {}

  onModuleInit(): void {
    this.scheduler.register({
      name: 'tutor-llm-call-cleanup',
      cronTime: '0 4 * * *',
      handler: async () => {
        await this.cleanExpired()
      },
    })
  }

  async cleanExpired(now = new Date()): Promise<number> {
    const cutoff = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000)
    const result = await this.prisma.llmCall.deleteMany({ where: { createdAt: { lt: cutoff } } })
    return result.count
  }

  async save(record: LlmCallRecord): Promise<void> {
    await this.prisma.llmCall.create({
      data: {
        callId: newId(), purpose: record.purpose, provider: record.provider, model: record.model,
        status: record.status, latencyMs: record.latencyMs, httpStatus: record.httpStatus,
        promptTokens: record.promptTokens, completionTokens: record.completionTokens,
        errorSummary: record.errorSummary, traceId: record.traceId, messageId: record.messageId,
        sessionId: record.sessionId, requestPayload: record.requestPayload as Prisma.InputJsonValue,
        responsePayload: record.responsePayload == null ? undefined : record.responsePayload as Prisma.InputJsonValue,
        imageRefs: record.imageRefs == null ? undefined : record.imageRefs as Prisma.InputJsonValue,
      },
    })
  }
}
