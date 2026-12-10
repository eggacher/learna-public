/**
 * 错题服务的模型调用观测落库与定期清理（S19 P0 逐服务迁移）。
 * 观测数据只用于排查，不参与分类、收录或复习的任何判断；写入失败由共享旁路吞掉。
 */
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common'
import { newId } from '@server/http'
import type { LlmCallRecord, LlmCallSink } from '@server/llm'
import { SCHEDULER, Scheduler } from '@server/scheduler'
import { Prisma } from '../generated/client'
import { PrismaService } from '../prisma/prisma.module'

/** 30 天保留：与 tutor 同口径，过期记录每日清理。 */
const RETENTION_DAYS = 30

@Injectable()
export class LlmObservationService implements LlmCallSink, OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(SCHEDULER) private readonly scheduler: Scheduler,
  ) {}

  onModuleInit(): void {
    this.scheduler.register({
      name: 'mistake-llm-call-cleanup',
      // 与 tutor 的 04:00 错开十分钟，避免两个服务同时压库
      cronTime: '10 4 * * *',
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
