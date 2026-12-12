/**
 * 回应生成 worker：领取 → 装配上下文 → 调生成端口 → 落回应 → 事务提交后发情绪事件。
 *
 * 参照 S4/S5 的「持久化 → 领取 → 超时重领」：进程崩在中途时，
 * 超过 STALE_CLAIM_MS 的消息会被下一轮轮询重新领取；失败按次数落 FAILED，
 * 明确告诉孩子「没想出来 + 可重试」，绝不用一条正常样子的假回应糊过去。
 */
import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common'
import { EVENT_BUS, makeEnvelope, type EventBus } from '@server/bus'
import {
  EVENT_TYPES,
  type DictationWordCard,
  type TutorAnimationProgress,
  type TutorSevereEmotionDetectedPayload,
} from '@learna/contracts'
import { newId } from '@server/http'
import { runWithObservation } from '@server/llm'
import { logger, runWithLogContext } from '@server/log'
import { recordTutorTool, recordTutorTurn } from '@server/metrics'
import { LlmObservationService } from './llm-observation.service'
import { PrismaService } from '../prisma/prisma.module'
import { type ChatMessage, Prisma } from '../generated/client'
import { budgetHistory } from './pipeline/context-budget'
import { resolveAnimationProblem } from '../animation/animation-request'
import { AnimationPipeline, type AnimationAbandoned } from '../animation/animation-pipeline'
import { MediaService } from './media.service'
import { REPLY_PIPELINE, type ReplyPipelinePort, type TutorReplyDraft } from './reply-pipeline.port'
import { asEmotionLevel, parseDictationCard } from './tutor-view'
import { wordCardFromSectionCard } from './pipeline/dictation-rules'

/** 领取超时：超过即认定持有者已崩溃，可被重新领取。 */
const STALE_CLAIM_MS = 30_000
/** 轮询间隔：兜住「提交后触发丢失」与重试。 */
const POLL_INTERVAL_MS = 3_000
/** 生成失败自动重试次数上限；超过就落 FAILED，由孩子点重试（拍板 #14 兜底不卡死）。 */
const MAX_ATTEMPTS = 3
/** 送进提示词的历史轮数（拍板 #14 的「最近 N 轮原文」起点，B 步按预算细化）。 */
const HISTORY_WINDOW = 20
/** 读进模型的题图原始字节上限：超过就降级为「有图但没能读取」，别把请求撑爆。 */
const IMAGE_MAX_BYTES = 6 * 1024 * 1024

/** 回应落库后才记指标：失败重试的轮次不计入，指标只数孩子真正收到的回应。 */
function recordTurnMetrics(draft: TutorReplyDraft, seconds: number): void {
  recordTutorTurn(draft.intent, draft.turnTrace.branch, seconds)
  if (draft.turnTrace.tool) {
    recordTutorTool(draft.turnTrace.tool.name, draft.turnTrace.tool.outcome)
  }
}

@Injectable()
export class ReplyWorker implements OnModuleInit, OnModuleDestroy {
  private timer: NodeJS.Timeout | null = null
  private readonly running = new Set<string>()

  constructor(
    private readonly prisma: PrismaService,
    private readonly media: MediaService,
    private readonly animation: AnimationPipeline,
    private readonly observation: LlmObservationService,
    @Inject(REPLY_PIPELINE) private readonly pipeline: ReplyPipelinePort,
    @Inject(EVENT_BUS) private readonly bus: EventBus,
  ) {}

  onModuleInit(): void {
    // 测试环境可关掉自动轮询，避免多个用例争抢同一条待处理消息。
    if (process.env.TUTOR_WORKER_DISABLED === '1') return
    this.timer = setInterval(() => {
      void this.pollOnce()
    }, POLL_INTERVAL_MS)
    this.timer.unref?.()
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  /** 发消息后立即触发；失败不影响接口返回，轮询会兜住。 */
  async kick(messageId: string): Promise<void> {
    try {
      await this.process(messageId)
    } catch (error) {
      logger.warn('[tutor] reply processing failed', messageId, error)
    }
  }

  /** 扫一批待处理消息（重启恢复与漏触发兜底）。 */
  async pollOnce(): Promise<void> {
    const staleBefore = new Date(Date.now() - STALE_CLAIM_MS)
    const due = await this.prisma.chatMessage.findMany({
      where: {
        role: 'CHILD',
        replyState: 'PROCESSING',
        OR: [{ claimedAt: null }, { claimedAt: { lt: staleBefore } }],
      },
      select: { messageId: true },
      take: 10,
    })
    for (const row of due) {
      await this.kick(row.messageId)
    }
  }

  async process(messageId: string): Promise<void> {
    // 轮询恢复时没有 HTTP 上下文，必须从持久化消息恢复原请求标识。
    const message = await this.prisma.chatMessage.findUnique({ where: { messageId }, select: { traceId: true } })
    await runWithLogContext({ traceId: message?.traceId ?? undefined, messageId }, () => this.processWithContext(messageId))
  }

  private async processWithContext(messageId: string): Promise<void> {
    // 同进程内同一条消息只允许一个处理器：轮询与即刻触发会同时命中。
    if (this.running.has(messageId)) return
    this.running.add(messageId)
    const claimOwner = `${process.pid}-${newId()}`
    try {
      const staleBefore = new Date(Date.now() - STALE_CLAIM_MS)
      const claimed = await this.prisma.chatMessage.updateMany({
        where: {
          messageId,
          role: 'CHILD',
          replyState: 'PROCESSING',
          OR: [{ claimedAt: null }, { claimedAt: { lt: staleBefore } }],
        },
        data: { claimedAt: new Date(), claimOwner, attemptCount: { increment: 1 }, replyPartialText: null, replyPartialSolution: null },
      })
      if (claimed.count === 0) return
      const claimedAtMs = Date.now()

      const message = await this.prisma.chatMessage.findUnique({ where: { messageId } })
      if (!message || message.replyState !== 'PROCESSING') return
      const session = await this.prisma.tutorSession.findUnique({
        where: { sessionId: message.sessionId },
      })
      if (!session) return

      const observationContext = {
        sink: this.observation,
        messageId: message.messageId,
        sessionId: message.sessionId,
        traceId: message.traceId ?? undefined,
      }
      const recentHistory = await this.recentHistory(message)
      const lastDictationCard = await this.lastDictationCard(message.sessionId)
      const draft = await runWithObservation(observationContext, async () => this.pipeline.generate({
        childId: message.childId,
        sessionId: message.sessionId,
        session: {
          type: session.type as 'GENERAL_CHAT' | 'FOCUS_HELP',
          relatedTaskId: session.relatedTaskId,
          taskTitle: session.taskTitle,
          subject: session.subject,
          rollingSummary: session.rollingSummary,
        },
        message: {
          messageId: message.messageId,
          text: message.text,
          stillStuck: message.stillStuck,
          imageId: message.imageRef,
          audioId: message.audioRef,
          image: message.imageRef ? await this.readImageForModel(message.childId, message.imageRef) : null,
        },
        recentHistory,
        lastDictationCard,
      }, async (field, value) => {
        const data = field === 'text' ? { replyPartialText: value } : { replyPartialSolution: value }
        const updated = await this.prisma.chatMessage.updateMany({
          where: { messageId, replyState: 'PROCESSING', claimOwner },
          data: { ...data, claimedAt: new Date() },
        })
        if (!updated.count) throw new Error('回复领取已失效')
      }))

      // 兜底与模型共用历史预算，避免越过窗口捡到更早的题；空正文的拍图轮也有转写。
      const animationProblem = draft.problemText ?? resolveAnimationProblem(budgetHistory(recentHistory))
      const shouldGenerateAnimation = draft.solutionRequested === true && !!draft.fullSolution && draft.intent === 'QUESTION'
        && process.env.TUTOR_ANIMATION_DISABLED !== '1' && animationProblem !== null
      const assistantId = await this.complete(message, draft, shouldGenerateAnimation, claimOwner)
      logger.info('[tutor] reply completed', messageId)
      recordTurnMetrics(draft, (Date.now() - claimedAtMs) / 1000)
      // 状态与解法在同一事务写入，前端不会在启动动画前错过等待状态。
      if (shouldGenerateAnimation && animationProblem !== null) {
        void runWithObservation(observationContext, () =>
          this.requestAnimation(
            assistantId,
            animationProblem,
            (progress) => this.saveAnimationProgress(assistantId, progress),
            // 放量闸门用它判定：shadow 只落产物，allowlist 只在名单内出卡。
            { childId: message.childId },
          ))
      }
    } catch (error) {
      await this.markFailure(messageId, claimOwner, error)
    } finally {
      this.running.delete(messageId)
    }
  }

  /**
   * 生成动画并回写到回应消息的 animationRef；失败只记日志，绝不影响已送达的解法。
   * 制作进度（拍板 #17）随报随存：出卡时清掉；没做成时留着（S34），孩子要能看到是哪一步没通过。
   */
  private async requestAnimation(
    assistantMessageId: string,
    problemText: string,
    reportProgress: (progress: TutorAnimationProgress) => Promise<void>,
    options?: { childId?: string },
  ): Promise<void> {
    try {
      // 模板下线后（S34）不再需要对话上下文：题面由调用方解析好，自由页道只看题面。
      const result = await this.animation.generate(problemText, reportProgress, options)
      if (result.status === 'ABANDONED') {
        logger.warn('[tutor] animation abandoned', {
          assistantMessageId,
          artifactId: result.artifactId || null,
          llmCalls: result.llmCalls,
          failReason: result.failReason,
          reason: result.reason ?? '详见产物校验结果或生成异常日志',
        })
        await this.prisma.chatMessage.update({
          where: { messageId: assistantMessageId },
          data: {
            animationState: 'UNAVAILABLE',
            animationFailReason: result.failReason,
            // S34：没做成时步骤表留着——孩子要能看到是哪一步没通过，而不是只剩一句「没做成」。
            animationFailDetail: this.failureDetailOf(result),
          },
        })
        return
      }
      await this.prisma.chatMessage.update({
        where: { messageId: assistantMessageId },
        data: {
          animationRef: result.artifactId,
          animationState: 'READY',
          animationProgress: Prisma.DbNull,
          animationFailReason: null,
        },
      })
    } catch (error) {
      logger.warn('[tutor] animation generation failed', assistantMessageId, error)
      await this.markAnimationUnavailable(assistantMessageId)
    }
  }

  /**
   * 哪一句原因能直接给孩子看（S34 拍板 #2）：只认道在 failDetail 里给出的那一句——目前只有
   * 「模型判断这道题算不了」时给。其余失败没有这一句，孩子端用分类文案，不把报错原文端上去。
   */
  private failureDetailOf(result: AnimationAbandoned): string | null {
    const detail = result.failDetail?.trim() ?? ''
    return detail ? detail.slice(0, 120) : null
  }

  /**
   * 动画收尾的兜底写入。它自己再失败（库不可用、客户端过期）也只能记日志：
   * 这个方法是从没人接的异步任务里调出来的，异常抛出去就是未处理的 rejection，
   * 会把整个回应 worker 打挂——解法已经送达，不该因为动画的状态写不进去而陪葬。
   * 写不进去时消息停在「制作中」，10 分钟后由视图如实标成状态未知。
   */
  private async markAnimationUnavailable(assistantMessageId: string): Promise<void> {
    try {
      await this.prisma.chatMessage.update({
        where: { messageId: assistantMessageId },
        data: { animationState: 'UNAVAILABLE', animationProgress: Prisma.DbNull },
      })
    } catch (error) {
      logger.warn('[tutor] animation state could not be saved', assistantMessageId, error)
    }
  }

  /**
   * 进度只写在这条解法还在制作的时候（拍板 #17）：动画已经收尾的消息，不会被晚到的一步改回「制作中」的样子。
   * 字段逐个抄过去而不是整个对象塞进去（S34）：落库的只有步骤码、状态和个数，放不下答案数值。
   */
  private async saveAnimationProgress(assistantMessageId: string, progress: TutorAnimationProgress): Promise<void> {
    const steps = progress.steps.map((step) => (step.count === undefined
      ? { key: step.key, status: step.status }
      : { key: step.key, status: step.status, count: step.count }))
    await this.prisma.chatMessage.updateMany({
      where: { messageId: assistantMessageId, animationState: 'GENERATING' },
      data: { animationProgress: { steps } },
    })
  }

  /**
   * 读题图给多模态模型：超限或读不到时返回 null（生成端按「有图但没能读取」说话），
   * 绝不让图片环节把整轮回应拖崩。
   */
  private async readImageForModel(childId: string, imageId: string): Promise<{ mimeType: string; base64: string } | null> {
    try {
      const { content, contentType } = await this.media.readImage(childId, imageId)
      if (content.length > IMAGE_MAX_BYTES) return null
      return { mimeType: contentType, base64: content.toString('base64') }
    } catch {
      return null
    }
  }

  /**
   * 本会话最近一次听写卡（S26 拍板 C）：只认最近一条带词的听写卡消息，候选卡没有全量词表就跳过。
   * 板块卡也折算成词条卡（「再听一遍」给全量），幂等键换成词条级的 words:——为什么不沿用板块 id 见 wordCardFromSectionCard。
   */
  private async lastDictationCard(sessionId: string): Promise<DictationWordCard | null> {
    const rows = await this.prisma.chatMessage.findMany({
      where: { sessionId, role: 'ASSISTANT' },
      orderBy: { createdAt: 'desc' },
      take: 20,
      select: { dictationCard: true },
    })
    for (const row of rows) {
      const parsed = parseDictationCard(row.dictationCard)
      if (parsed.wordCard) {
        return parsed.wordCard
      }
      if (parsed.card) {
        return wordCardFromSectionCard(parsed.card)
      }
    }
    return null
  }

  /**
   * 最近若干轮原文（正序，含本轮）：先按倒序取窗口再反转，避免长会话全量拉取。
   * 带上题面与「有没有图」（S35）：拍图题的转写在后面几轮里就是那道题，模型和动画都靠它。
   */
  private async recentHistory(message: ChatMessage): Promise<{
    role: 'CHILD' | 'ASSISTANT'
    text: string
    stillStuck: boolean
    problemText: string | null
    hasImage: boolean
  }[]> {
    const rows = await this.prisma.chatMessage.findMany({
      where: { sessionId: message.sessionId, messageId: { lte: message.messageId } },
      orderBy: { messageId: 'desc' },
      take: HISTORY_WINDOW,
      select: { role: true, text: true, stillStuck: true, problemText: true, imageRef: true },
    })
    return rows
      .reverse()
      .map((row) => ({
        role: row.role as 'CHILD' | 'ASSISTANT',
        text: row.text,
        stillStuck: row.stillStuck,
        problemText: row.problemText,
        hasImage: row.imageRef !== null,
      }))
  }

  /** 落回应 + 把孩子消息标成已完成，同一事务；情绪分档落在孩子消息上供评测与事件用。返回回应消息 ID。 */
  private async complete(message: ChatMessage, draft: TutorReplyDraft, shouldGenerateAnimation: boolean, claimOwner: string): Promise<string> {
    const now = new Date()
    const assistantId = newId()
    await this.prisma.$transaction(async (tx) => {
      await tx.chatMessage.create({
        data: {
          messageId: assistantId,
          sessionId: message.sessionId,
          childId: message.childId,
          role: 'ASSISTANT',
          text: draft.text,
          stillStuck: false,
          emotionLevel: 'NONE',
          intent: draft.intent,
          ...(draft.clarificationOptions
            ? { clarificationOptions: draft.clarificationOptions as unknown as Prisma.InputJsonValue }
            : {}),
          ...(draft.dictationCard || draft.dictationCandidates || draft.dictationWordCard
            ? {
              dictationCard: {
                card: draft.dictationCard ?? null,
                candidates: draft.dictationCandidates ?? null,
                wordCard: draft.dictationWordCard ?? null,
              } as unknown as Prisma.InputJsonValue,
            }
            : {}),
          ...(draft.webSources
            ? {
              // 来源链接与实际查询词落库：孩子端要展示，家长可核对；只存展示用的三项
              webSources: {
                query: draft.webSources.query,
                sources: draft.webSources.sources.map((source) => ({ title: source.title, url: source.url, siteName: source.siteName })),
              } as unknown as Prisma.InputJsonValue,
            }
            : {}),
          fullSolution: draft.fullSolution ?? null,
          animationState: shouldGenerateAnimation ? 'GENERATING' : null,
          speakable: draft.speakable ?? null,
          modelVersion: draft.modelVersion,
          turnTrace: draft.turnTrace as unknown as Prisma.InputJsonValue,
          replyState: 'COMPLETED',
          createdAt: now,
        },
      })
      // 超时重领后旧 worker 不得提交第二条回复或清掉新 worker 的流。
      const completed = await tx.chatMessage.updateMany({
        where: { messageId: message.messageId, replyState: 'PROCESSING', claimOwner },
        data: {
          replyState: 'COMPLETED',
          replyErrorCode: null,
          replyPartialText: null,
          replyPartialSolution: null,
          emotionLevel: draft.emotionLevel,
          intent: draft.intent,
          // 题面（S35）落在孩子消息上：之后几轮的历史与动画取题面都从这里读，不再靠句式穷举。
          ...(draft.problemText ? { problemText: draft.problemText } : {}),
          claimedAt: null,
          claimOwner: null,
        },
      })
      if (!completed.count) throw new Error('回复领取已失效')
      await tx.tutorSession.update({
        where: { sessionId: message.sessionId },
        data: { lastMessageAt: now },
      })
    })

    // D3：事件在事务提交后发布；发布失败不回滚已生成的回应，但要留痕。
    if (asEmotionLevel(draft.emotionLevel) === 'SEVERE') {
      await this.publishSevereEmotion(message)
    }
    return assistantId
  }

  private async publishSevereEmotion(message: ChatMessage): Promise<void> {
    const payload: TutorSevereEmotionDetectedPayload = {
      sessionId: message.sessionId,
      childId: message.childId,
      messageId: message.messageId,
      signalLevel: 'SEVERE',
      detectedAt: new Date().toISOString(),
    }
    try {
      await this.bus.publish(
        makeEnvelope({
          eventType: EVENT_TYPES.tutorSevereEmotionDetected,
          actor: { type: 'CHILD', id: message.childId },
          traceId: message.traceId ?? 'tutor-reply',
          childId: message.childId,
          payload,
        }),
      )
    } catch (error) {
      logger.warn('[tutor] severe emotion event publish failed', message.messageId, error)
    }
  }

  private async markFailure(messageId: string, claimOwner: string, error: unknown): Promise<void> {
    logger.warn('[tutor] reply generation failed', messageId, error)
    const row = await this.prisma.chatMessage.findUnique({
      where: { messageId },
      select: { attemptCount: true, replyState: true, claimOwner: true },
    })
    if (!row || row.replyState !== 'PROCESSING' || row.claimOwner !== claimOwner) return
    // 还有额度就放开领取（claimedAt=null），下一轮轮询自动重试；额度用尽才落 FAILED。
    await this.prisma.chatMessage.updateMany({
      where: { messageId, replyState: 'PROCESSING', claimOwner },
      data:
        row.attemptCount >= MAX_ATTEMPTS
          ? {
              replyState: 'FAILED',
              replyErrorCode: 'TUTOR_REPLY_GENERATION_FAILED',
              claimedAt: null,
              claimOwner: null,
            }
          : { claimedAt: null, claimOwner: null },
    })
  }
}
