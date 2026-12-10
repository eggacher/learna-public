/**
 * 资料服务的模型调用观测落库与定期清理（S19 P0 逐服务迁移）。
 * 抽取链路把接口地址、prompt 与 usage 记进 LlmCall，排查「少抽了单元」时不用再翻日志。
 */
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common'
import { newId } from '@server/http'
import type { LlmCallRecord, LlmCallSink } from '@server/llm'
import { SCHEDULER, Scheduler } from '@server/scheduler'
import { Prisma } from '../generated/client'
import { PrismaService } from '../prisma/prisma.module'

/** 30 天保留：与 tutor/mistake/review 同口径。 */
const RETENTION_DAYS = 30

@Injectable()
export class LlmObservationService implements LlmCallSink, OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(SCHEDULER) private readonly scheduler: Scheduler,
  ) {}

  onModuleInit(): void {
    this.scheduler.register({
      name: 'material-llm-call-cleanup',
      // 与 tutor 04:00、mistake 04:10、review 04:20 错开
      cronTime: '30 4 * * *',
      handler: async () => {
        await this.cleanExpired()
      },
    })
  }

  async cleanExpired(now = new Date()): Promise<number> {
    const cutoff = new Date(now.getTime() - RETENTION_DAYS * 24 * 60 * 60 * 1000)
    const result = await this.prisma.llmCall.deleteMany({ where: { createdAt: { lt: cutoff } } })
    return result.count
  }

  async save(record: LlmCallRecord): Promise<void> {
    await this.prisma.llmCall.create({
      data: {
        callId: newId(),
        purpose: record.purpose,
        provider: record.provider,
        model: record.model,
        status: record.status,
        latencyMs: record.latencyMs,
        httpStatus: record.httpStatus,
        promptTokens: record.promptTokens,
        completionTokens: record.completionTokens,
        errorSummary: record.errorSummary,
        traceId: record.traceId,
        messageId: record.messageId,
        sessionId: record.sessionId,
        requestPayload: record.requestPayload as Prisma.InputJsonValue,
        responsePayload: record.responsePayload == null ? undefined : record.responsePayload as Prisma.InputJsonValue,
        imageRefs: record.imageRefs == null ? undefined : record.imageRefs as Prisma.InputJsonValue,
      },
    })
  }
}
