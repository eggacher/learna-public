/**
 * 会话：创建（含专注求助同任务复用）、列表、详情。
 *
 * 两条纪律：
 * 1. 专注求助「一任务一条未关闭会话」靠部分唯一索引 + 事务内 advisory lock 兜并发：
 *    两个请求同时发现「没有会话」会双双去建，一个撞唯一键、孩子看到报错。
 * 2. 幂等键命中就直接返回原会话（reused=true）：前端据此不重置滚动位置，不会感觉「对话丢了」。
 */
import { Injectable } from '@nestjs/common'
import type {
  CreateTutorSessionResponse,
  ListTutorSessionsResponse,
  TutorSessionDetail,
} from '@learna/contracts'
import { ProblemError, newId } from '@server/http'
import { PrismaService } from '../prisma/prisma.module'
import type { Prisma, TutorSession } from '../generated/client'
import { assertSameRequest, hashRequest, normalizeIdempotencyKey } from './idempotency'
import { isUniqueViolation } from './prisma-errors'
import { decodeSessionCursor, encodeSessionCursor } from './session-cursor'
import { parseCreateSession, parseLimit } from './tutor-request'
import { toSessionDetail, toSessionSummary } from './tutor-view'
import type { ParsedCreateSession } from './tutor-request'

/** 解惑会话的初始标题：首条孩子消息到达后才换成真实摘要。 */
export const DEFAULT_GENERAL_TITLE = '新的对话'

@Injectable()
export class SessionsService {
  constructor(private readonly prisma: PrismaService) {}

  async create(
    childId: string,
    body: Record<string, unknown>,
    idempotencyKey: string | undefined,
  ): Promise<CreateTutorSessionResponse> {
    const parsed = parseCreateSession(body)
    const requestKey = normalizeIdempotencyKey(idempotencyKey)
    const requestHash = hashRequest({
      type: parsed.type,
      taskId: parsed.taskId,
      taskTitle: parsed.taskTitle,
      subject: parsed.subject,
    })

    if (requestKey) {
      const existing = await this.prisma.tutorSession.findUnique({
        where: { childId_requestKey: { childId, requestKey } },
      })
      if (existing) {
        assertSameRequest(existing.requestHash, requestHash)
        return { sessionId: existing.sessionId, type: parsed.type, reused: true }
      }
    }

    if (parsed.type === 'FOCUS_HELP') {
      return this.reuseOrCreateFocusSession(childId, parsed, requestKey, requestHash)
    }
    return this.createGeneralSession(childId, parsed, requestKey, requestHash)
  }

  async list(childId: string, cursorRaw: unknown, limitRaw: unknown): Promise<ListTutorSessionsResponse> {
    const limit = parseLimit(limitRaw, 20, 50)
    const cursor = decodeSessionCursor(cursorRaw)
    const rows = await this.prisma.tutorSession.findMany({
      where: {
        childId,
        // 没发过消息的不算对话：进了聊天页就建会话，孩子一条没说
        // 就退出去，这种空壳不该出现在「以前的对话」里。
        messages: { some: {} },
        ...(cursor
          ? {
              OR: [
                { lastMessageAt: { lt: cursor.lastMessageAt } },
                { lastMessageAt: cursor.lastMessageAt, sessionId: { lt: cursor.sessionId } },
              ],
            }
          : {}),
      },
      orderBy: [{ lastMessageAt: 'desc' }, { sessionId: 'desc' }],
      take: limit + 1,
    })
    const page = rows.slice(0, limit)
    return {
      items: page.map(toSessionSummary),
      nextCursor: rows.length > limit ? encodeSessionCursor(toSessionSummary(page[page.length - 1]!)) : null,
    }
  }

  async get(childId: string, sessionId: string): Promise<TutorSessionDetail> {
    const row = await this.requireSession(childId, sessionId)
    return toSessionDetail(row)
  }

  /** 发消息前的会话校验：不属于当前孩子一律 404（不区分「不存在」与「不是你的」）。 */
  async requireSession(childId: string, sessionId: string): Promise<TutorSession> {
    const row = await this.prisma.tutorSession.findFirst({ where: { sessionId, childId } })
    if (!row) throw new ProblemError(404, 'TUTOR_SESSION_NOT_FOUND', '会话不存在')
    return row
  }

  async requireOpenSession(childId: string, sessionId: string): Promise<TutorSession> {
    const row = await this.requireSession(childId, sessionId)
    if (row.status !== 'OPEN') {
      throw new ProblemError(409, 'TUTOR_SESSION_CLOSED', '会话已结束，请新开一个对话')
    }
    return row
  }

  private async createGeneralSession(
    childId: string,
    parsed: ParsedCreateSession,
    requestKey: string | null,
    requestHash: string,
  ): Promise<CreateTutorSessionResponse> {
    try {
      const created = await this.prisma.tutorSession.create({
        data: {
          sessionId: newId(),
          childId,
          type: parsed.type,
          relatedTaskId: null,
          taskTitle: null,
          subject: parsed.subject,
          requestKey,
          requestHash,
          title: DEFAULT_GENERAL_TITLE,
        },
      })
      return { sessionId: created.sessionId, type: 'GENERAL_CHAT', reused: false }
    } catch (error) {
      // 幂等键并发写入：另一个请求已经建好了，直接返回它（同 key 同参，语义就是复用）。
      if (isUniqueViolation(error, 'requestKey') && requestKey) {
        const existing = await this.prisma.tutorSession.findUnique({
          where: { childId_requestKey: { childId, requestKey } },
        })
        if (existing) {
          assertSameRequest(existing.requestHash, requestHash)
          return { sessionId: existing.sessionId, type: 'GENERAL_CHAT', reused: true }
        }
      }
      throw error
    }
  }

  private async reuseOrCreateFocusSession(
    childId: string,
    parsed: ParsedCreateSession,
    requestKey: string | null,
    requestHash: string,
  ): Promise<CreateTutorSessionResponse> {
    const created = await this.prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      // advisory lock 把「查未关闭会话 → 建」串起来，避免两个请求撞部分唯一索引。
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${childId}), hashtext(${parsed.taskId ?? ''}))`
      const existing = await tx.tutorSession.findFirst({
        where: { childId, type: 'FOCUS_HELP', relatedTaskId: parsed.taskId, status: 'OPEN' },
      })
      if (existing) return { session: existing, reused: true }

      const session = await tx.tutorSession.create({
        data: {
          sessionId: newId(),
          childId,
          type: 'FOCUS_HELP',
          relatedTaskId: parsed.taskId,
          taskTitle: parsed.taskTitle,
          subject: parsed.subject,
          requestKey,
          requestHash,
          // 专注求助的标题就是任务标题：列表里一眼看出「为了哪道题卡的」。
          title: parsed.taskTitle ?? '专注求助',
        },
      })
      return { session, reused: false }
    })
    return { sessionId: created.session.sessionId, type: 'FOCUS_HELP', reused: created.reused }
  }
}
