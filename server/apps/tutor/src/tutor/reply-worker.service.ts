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
import { selectFractionLesson } from '../animation/fraction-lesson'
import { extractAnimationTopic } from '../animation/animation-request'
import { selectGeneralHorseLesson } from '../animation/general-horse-lesson'
import { AnimationPipeline } from '../animation/animation-pipeline'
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
      const childTexts = recentHistory.filter(turn => turn.role === 'CHILD').map(turn => turn.text)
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
        // 示例选择放在流水线里：要等分档确认这一轮要完整解法（按钮、独立动画句，或带着题面明确要求动画）。
        resolveLesson: () => selectFractionLesson(childTexts) ?? selectGeneralHorseLesson(childTexts),
      }, async (field, value) => {
        const data = field === 'text' ? { replyPartialText: value } : { replyPartialSolution: value }
        const updated = await this.prisma.chatMessage.updateMany({
          where: { messageId, replyState: 'PROCESSING', claimOwner },
          data: { ...data, claimedAt: new Date() },
        })
        if (!updated.count) throw new Error('回复领取已失效')
      }))

      // 流水线只在安全分类后的解法轮次里选示例，选中的示例解法已经是 draft.fullSolution。
      const lesson = draft.lesson ?? null
      const conversation = recentHistory
        .filter((item) => item.text.trim().length > 0)
        .map((item) => ({ role: item.role, text: item.text.slice(0, 1000) }))
      const latestChildText = [...conversation].reverse().find((item) => item.role === 'CHILD')?.text
      const shouldGenerateAnimation = draft.solutionRequested === true && !!draft.fullSolution && draft.intent === 'QUESTION'
        && process.env.TUTOR_ANIMATION_DISABLED !== '1' && !!latestChildText
      const assistantId = await this.complete(message, draft, shouldGenerateAnimation, claimOwner)
      logger.info('[tutor] reply completed', messageId)
      recordTurnMetrics(draft, (Date.now() - claimedAtMs) / 1000)
      // 状态与解法在同一事务写入，前端不会在启动动画前错过等待状态。
      if (shouldGenerateAnimation && latestChildText) {
        // 动画只认题面：孩子明确要求用动画讲时，请求词不进画布、标题和指纹。
        const animationProblem = lesson?.problem ?? extractAnimationTopic(latestChildText) ?? latestChildText
        void runWithObservation(observationContext, () =>
          this.requestAnimation(
            assistantId,
            animationProblem,
            lesson ? [] : conversation,
            (progress) => this.saveAnimationProgress(assistantId, progress),
            // 自由页道（S23）用它查放量闸门：shadow 只落产物，allowlist 只在名单内出卡。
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
   * 制作进度（拍板 #17）随报随存；无论成败，收尾都把进度清干净，不在出卡或「没做成」的消息上残留「第几步」。
   */
  private async requestAnimation(
    assistantMessageId: string,
    problemText: string,
    conversation: { role: 'CHILD' | 'ASSISTANT'; text: string }[],
    reportProgress: (progress: TutorAnimationProgress) => Promise<void>,
    options?: { childId?: string },
  ): Promise<void> {
    try {
      const result = await this.animation.generate(problemText, conversation, reportProgress, options)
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
          data: { animationState: 'UNAVAILABLE', animationFailReason: result.failReason, animationProgress: Prisma.DbNull },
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
   * 字段逐个抄过去而不是整个对象塞进去：契约里的可选字段不带 undefined，落库的只有阶段码和个数。
   */
  private async saveAnimationProgress(assistantMessageId: string, progress: TutorAnimationProgress): Promise<void> {
    const record: Record<string, string | number> = { phase: progress.phase }
    if (progress.step !== undefined) {
      record.step = progress.step
    }
    if (progress.plannedCuts !== undefined) {
      record.plannedCuts = progress.plannedCuts
    }
    await this.prisma.chatMessage.updateMany({
      where: { messageId: assistantMessageId, animationState: 'GENERATING' },
      data: { animationProgress: record },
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

  /** 最近若干轮原文（正序，含本轮）：先按倒序取窗口再反转，避免长会话全量拉取。 */
  private async recentHistory(message: ChatMessage): Promise<{ role: 'CHILD' | 'ASSISTANT'; text: string; stillStuck: boolean }[]> {
    const rows = await this.prisma.chatMessage.findMany({
      where: { sessionId: message.sessionId, messageId: { lte: message.messageId } },
      orderBy: { messageId: 'desc' },
      take: HISTORY_WINDOW,
      select: { role: true, text: true, stillStuck: true },
    })
    return rows
      .reverse()
      .map((row) => ({ role: row.role as 'CHILD' | 'ASSISTANT', text: row.text, stillStuck: row.stillStuck }))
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
