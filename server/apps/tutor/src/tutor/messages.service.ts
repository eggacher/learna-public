/**
 * 消息：孩子发消息（幂等落库 → 交给 worker 异步生成回应）、消息列表（轮询）、失败重试。
 *
 * 为什么回应是异步的（拍板 #12）：非流式整段生成，客户端轮询到终态一次渲染，
 * 等待期显示「小书童正在想…」——WebView 富文本不适合逐 token 重排。
 */
import { Inject, Injectable } from '@nestjs/common'
import type { ChatMessage } from '../generated/client'
import type {
  ListTutorMessagesResponse,
  SendTutorMessageResponse,
  TutorAnimationCard,
  TutorReplyStatus,
} from '@learna/contracts'
import { ARTIFACT_STORE, type ArtifactStorePort } from '../animation/artifact-store'
import { ProblemError, newId } from '@server/http'
import { PrismaService } from '../prisma/prisma.module'
import { assertSameRequest, hashRequest, normalizeIdempotencyKey } from './idempotency'
import { MEDIA_URL_TTL_SEC, MediaService } from './media.service'
import { isUniqueViolation } from './prisma-errors'
import { ReplyWorker } from './reply-worker.service'
import { DEFAULT_GENERAL_TITLE, SessionsService } from './sessions.service'
import { parseLimit, parseSendMessage, summarizeTitle } from './tutor-request'
import { asReplyStatus, toAnimationCard, toMessageView } from './tutor-view'

@Injectable()
export class MessagesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionsService,
    private readonly media: MediaService,
    private readonly worker: ReplyWorker,
    @Inject(ARTIFACT_STORE) private readonly artifacts: ArtifactStorePort,
  ) {}

  async send(
    childId: string,
    sessionId: string,
    body: Record<string, unknown>,
    idempotencyKey: string | undefined,
    traceId: string,
  ): Promise<SendTutorMessageResponse> {
    const session = await this.sessions.requireOpenSession(childId, sessionId)
    const parsed = parseSendMessage(body)
    const requestKey = normalizeIdempotencyKey(idempotencyKey)
    const requestHash = hashRequest({
      text: parsed.text,
      imageId: parsed.imageId,
      stillStuck: parsed.stillStuck,
    })

    if (requestKey) {
      const existing = await this.prisma.chatMessage.findUnique({
        where: { sessionId_requestKey: { sessionId, requestKey } },
      })
      if (existing) {
        assertSameRequest(existing.requestHash, requestHash)
        return {
          messageId: existing.messageId,
          replyStatus: asReplyStatus(existing.replyState) ?? 'PROCESSING',
        }
      }
    }
    if (parsed.imageId) await this.media.requireImage(childId, parsed.imageId)

    const messageId = newId()
    const now = new Date()
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.chatMessage.create({
          data: {
            messageId,
            sessionId,
            childId,
            role: 'CHILD',
            text: parsed.text,
            imageRef: parsed.imageId,
            stillStuck: parsed.stillStuck,
            replyState: 'PROCESSING',
            requestKey,
            requestHash,
            traceId,
            createdAt: now,
          },
        })
        await tx.tutorSession.update({
          where: { sessionId },
          data: {
            lastMessageAt: now,
            // 解惑会话的首条文字消息顺便成为列表标题：列表一眼看出聊过什么。
            ...(session.type === 'GENERAL_CHAT' &&
            session.title === DEFAULT_GENERAL_TITLE &&
            parsed.text
              ? { title: summarizeTitle(parsed.text) }
              : {}),
          },
        })
      })
    } catch (error) {
      if (isUniqueViolation(error, 'requestKey') && requestKey) {
        const existing = await this.prisma.chatMessage.findUnique({
          where: { sessionId_requestKey: { sessionId, requestKey } },
        })
        if (existing) {
          assertSameRequest(existing.requestHash, requestHash)
          return {
            messageId: existing.messageId,
            replyStatus: asReplyStatus(existing.replyState) ?? 'PROCESSING',
          }
        }
      }
      throw error
    }

    // 立刻触发一次；失败不影响接口返回，轮询会兜住（同 S5 收录 worker 的做法）。
    void this.worker.kick(messageId)
    return { messageId, replyStatus: 'PROCESSING' }
  }

  /**
   * 消息分页：三种取法，返回都是时间正序（客户端不必关心方向）。
   * - 都不传：取**最新**一页（首次进对话要从眼前这句看起，不能从会话开头翻）；
   * - `afterMessageId`：向后取更新的（轮询补新消息）；
   * - `beforeMessageId`：向前取更早的（上滑加载历史）。
   */
  async list(
    childId: string,
    sessionId: string,
    afterMessageId: unknown,
    beforeMessageId: unknown,
    limitRaw: unknown,
    supportsSafeAnimationBridge = false,
  ): Promise<ListTutorMessagesResponse> {
    await this.sessions.requireSession(childId, sessionId)
    const limit = parseLimit(limitRaw, 30, 100)
    const after = typeof afterMessageId === 'string' && afterMessageId ? afterMessageId : null
    const before = typeof beforeMessageId === 'string' && beforeMessageId ? beforeMessageId : null
    // 向后与向前同时给是自相矛盾的请求：宁可报错，也不要猜他想看哪一段
    if (after && before) {
      throw new ProblemError(400, 'TUTOR_MESSAGE_CURSOR_CONFLICT', '不能同时指定前后两个游标')
    }

    // 先算在途状态、再取消息，顺序不能换：两条查询各看一个快照，
    // 若回应恰好在两次查询之间落库，「先 items 后 replyStatus」会得到
    // 「没有在途回应 + 也没有回应」的自相矛盾结果，前端会就此停止轮询。
    // 反过来最坏只是「有回应但仍报处理中」，下一次轮询即可修正。
    const replyStatus = await this.pendingReplyStatus(sessionId)

    // 向后取（含默认的最新一页）从大到小取一页再反转；向前取则按正序直接取
    const olderFirst = after === null
    const rows = await this.prisma.chatMessage.findMany({
      where: {
        sessionId,
        ...(after ? { messageId: { gt: after } } : {}),
        ...(before ? { messageId: { lt: before } } : {}),
      },
      orderBy: { messageId: olderFirst ? 'desc' : 'asc' },
      take: limit + 1,
    })
    const hasMore = rows.length > limit
    const page = (hasMore ? rows.slice(0, limit) : rows).slice()
    // 只有「从大到小取」的那一种要翻回时间正序；按 asc 取的再反一次就变成倒序了
    // （真机走查：轮询补到的新消息被倒着 append，回应排到了孩子消息上面）
    if (olderFirst) page.reverse()
    const urls = await this.media.imageUrls(
      childId,
      page.flatMap((row) => (row.imageRef ? [row.imageRef] : [])),
    )
    const cards = await this.animationCards(page, supportsSafeAnimationBridge)

    return {
      items: page.map((row) =>
        toMessageView(
          row,
          row.imageRef ? urls.get(row.imageRef) ?? null : null,
          row.animationRef ? cards.get(row.animationRef) ?? null : null,
        ),
      ),
      // 轮询状态按会话全局算，不按当前页：翻到旧消息时仍要知道「最新一问还在生成」
      replyStatus,
      // 只有向后取（after）才可能有更新的消息
      nextCursor: after && hasMore ? page[page.length - 1]!.messageId : null,
      // 只有向前取（before）或默认最新页才可能有更早的消息
      previousCursor: olderFirst && hasMore ? page[0]!.messageId : null,
    }
  }

  /** 生成失败的重试：只允许重试失败的孩子消息，不给已成功的消息「再生成一次」。 */
  async retryReply(
    childId: string,
    sessionId: string,
    messageId: string,
  ): Promise<SendTutorMessageResponse> {
    await this.sessions.requireSession(childId, sessionId)
    const message = await this.prisma.chatMessage.findFirst({
      where: { messageId, sessionId, childId, role: 'CHILD' },
    })
    if (!message) throw new ProblemError(404, 'TUTOR_MESSAGE_NOT_FOUND', '消息不存在')
    if (message.replyState !== 'FAILED') {
      throw new ProblemError(409, 'TUTOR_REPLY_NOT_FAILED', '这条消息没有失败，不需要重试')
    }

    await this.prisma.chatMessage.update({
      where: { messageId },
      data: {
        replyState: 'PROCESSING',
        replyErrorCode: null,
        // 重试重新给足次数：孩子点重试，不该马上又落回失败。
        attemptCount: 0,
        claimedAt: null,
        claimOwner: null,
      },
    })
    void this.worker.kick(messageId)
    return { messageId, replyStatus: 'PROCESSING' }
  }

  private async pendingReplyStatus(sessionId: string): Promise<TutorReplyStatus | null> {
    const pending = await this.prisma.chatMessage.findFirst({
      where: { sessionId, role: 'CHILD', replyState: { not: 'COMPLETED' } },
      orderBy: { messageId: 'desc' },
      select: { replyState: true },
    })
    return pending ? asReplyStatus(pending.replyState) : null
  }

  /**
   * 动画卡后补（拍板 #13 方案 B）：只给 READY 的产物出卡；
   * GENERATING/ABANDONED 在视图里等于没卡，前端等下一轮轮询或永远不出现。
   */
  private async animationCards(page: ChatMessage[], supportsSafeAnimationBridge: boolean): Promise<Map<string, TutorAnimationCard>> {
    const refs = [...new Set(page.flatMap((row) => (row.animationRef ? [row.animationRef] : [])))]
    if (refs.length === 0) return new Map()
    const cards = await Promise.all(
      refs.map(async (artifactId) => {
        const artifact = await this.artifacts.findReadyById(artifactId)
        if (!artifact?.ossKey) return null
        // 防止同一孩子在旧设备读到新设备生成的自由页；未知产物类型也保守隐藏。
        if (artifact.kind !== 'scene' && !supportsSafeAnimationBridge) {
          return null
        }
        const url = await this.artifacts.signedUrl(artifact, MEDIA_URL_TTL_SEC)
        if (!url) return null
        return [artifactId, toAnimationCard(artifact, url)] as const
      }),
    )
    return new Map(cards.filter((card): card is readonly [string, TutorAnimationCard] => card !== null))
  }
}
