/**
 * 任务服务的模型调用观测落库与定期清理（S19 P0 逐服务迁移）。
 * 拍照识别与听写转写都在这里留痕：图片只存 MIME 与字节数，不存 base64。
 */
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common'
import { newId } from '@server/http'
import type { LlmCallRecord, LlmCallSink } from '@server/llm'
import { SCHEDULER, Scheduler } from '@server/scheduler'
import { Prisma } from '../generated/client'
import { PrismaService } from '../prisma/prisma.module'

/** 30 天保留：与其余服务同口径。 */
const RETENTION_DAYS = 30

@Injectable()
export class LlmObservationService implements LlmCallSink, OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(SCHEDULER) private readonly scheduler: Scheduler,
  ) {}

  onModuleInit(): void {
    this.scheduler.register({
      name: 'task-llm-call-cleanup',
      // 与 tutor 04:00、mistake 04:10、review 04:20、material 04:30、grading 04:40 错开
      cronTime: '50 4 * * *',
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
