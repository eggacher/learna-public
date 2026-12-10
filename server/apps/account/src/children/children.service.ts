/** 管理档案读写、归属和复习上限，事务提交后发布事件。 */
import { Inject, Injectable } from '@nestjs/common'
import type { Child, Prisma } from '../generated/client'
import { EVENT_TYPES } from '@learna/contracts'
import { EVENT_BUS, EventBus, makeEnvelope } from '@server/bus'
import { ProblemError, newId } from '@server/http'
import { PrismaService } from '../prisma/prisma.module'
import {
  validateProfileFields,
  toProfileDto,
  toShanghaiDate,
} from './profile-helpers'

@Injectable()
export class ChildrenService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(EVENT_BUS) private readonly bus: EventBus,
  ) {}

  // 每个孩子先锁行；到期兑现与新配置写入共用事务，防止并发读取覆盖新 pending。
  private async withOwnedProfileLock<T>(
    id: string,
    parentId: string,
    work: (
      tx: Prisma.TransactionClient,
      row: Child,
      today: string,
    ) => Promise<T>,
  ): Promise<T> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM account."Child" WHERE id = ${id} FOR UPDATE`
      let row = await tx.child.findUnique({ where: { id } })
      if (!row) {
        throw new ProblemError(404, 'ACCOUNT_CHILD_NOT_FOUND', '孩子档案不存在')
      }
      if (row.parentId !== parentId) {
        throw new ProblemError(
          403,
          'ACCOUNT_CHILD_NOT_OWNED',
          'childId 不属于当前账号',
        )
      }
      const today = toShanghaiDate(new Date())
      if (
        row.pendingEffectiveFrom &&
        row.pendingEffectiveFrom.toISOString().slice(0, 10) <= today
      ) {
        row = await tx.child.update({
          where: { id },
          data: {
            reviewLimit: row.pendingReviewLimit!,
            pendingReviewLimit: null,
            pendingEffectiveFrom: null,
          },
        })
      }
      return work(tx, row, today)
    })
  }
  async createChild(
    parentId: string,
    body: Record<string, unknown>,
    traceId: string,
  ) {
    const data = validateProfileFields(body, true)
    const row = await this.prisma.child.create({
      data: {
        ...data,
        id: newId(),
        parentId,
        nickname: data.nickname!,
        gradeLevel: data.gradeLevel!,
      },
    })
    await this.bus.publish(
      makeEnvelope({
        eventType: EVENT_TYPES.accountChildProfileCreated,
        childId: row.id,
        actor: { type: 'PARENT', id: parentId },
        traceId,
        payload: { childId: row.id, gradeLevel: row.gradeLevel },
      }),
    )
    return toProfileDto(row)
  }
  async listChildren(parentId: string) {
    // ULID 自带时间顺序，按 id 排序使档案列表保持创建顺序。
    const rows = await this.prisma.child.findMany({
      where: { parentId },
      orderBy: { id: 'asc' },
    })
    return {
      children: await Promise.all(
        rows.map((row) =>
          this.withOwnedProfileLock(row.id, parentId, async (_, current) =>
            toProfileDto(current),
          ),
        ),
      ),
    }
  }
  async updateChild(
    id: string,
    parentId: string,
    body: Record<string, unknown>,
  ) {
    const data = validateProfileFields(body, false)
    return this.withOwnedProfileLock(id, parentId, async (tx) =>
      toProfileDto(await tx.child.update({ where: { id }, data })),
    )
  }
  async setReviewLimit(
    id: string,
    parentId: string,
    value: unknown,
    traceId: string,
  ) {
    if (
      typeof value !== 'number' ||
      !Number.isInteger(value) ||
      value < 10 ||
      value > 100
    ) {
      throw new ProblemError(
        400,
        'ACCOUNT_REVIEW_LIMIT_OUT_OF_RANGE',
        '复习上限必须为 10–100 整数',
      )
    }
    const result = await this.withOwnedProfileLock(
      id,
      parentId,
      async (tx, row, today) => {
        // 用 UTC 日期容器推进上海日历日，避免依赖服务器本地时区。
        const tomorrow = new Date(today + 'T00:00:00Z')
        tomorrow.setUTCDate(tomorrow.getUTCDate() + 1)
        const next = await tx.child.update({
          where: { id },
          data: { pendingReviewLimit: value, pendingEffectiveFrom: tomorrow },
        })
        return { profile: toProfileDto(next), oldValue: row.reviewLimit }
      },
    )
    await this.bus.publish(
      makeEnvelope({
        eventType: EVENT_TYPES.accountReviewLimitChanged,
        childId: id,
        actor: { type: 'PARENT', id: parentId },
        traceId,
        payload: {
          childId: id,
          oldValue: result.oldValue,
          newValue: value,
          effectiveFrom: result.profile.pendingEffectiveFrom!,
        },
      }),
    )
    return result.profile
  }
  async getOwnership(id: string) {
    const row = await this.prisma.child.findUnique({ where: { id } })
    if (!row) {
      throw new ProblemError(404, 'ACCOUNT_CHILD_NOT_FOUND', '孩子档案不存在')
    }
    return { childId: id, parentId: row.parentId }
  }

  /**
   * 内部只读：当日生效的每日复习上限（S6 凌晨 05:00 排计划时读）。
   * 到期未推进的 pending 在这里一并兑现，与家长侧惰性推进同一语义；
   * 先锁行再读，避免与家长改配置的并发写入相互覆盖。
   */
  /** 出题用的最小档案：只要年级，避免把展示字段带进跨服务链路。 */
  async getProfile(id: string) {
    const row = await this.prisma.child.findUnique({ where: { id } })
    if (!row) {
      throw new ProblemError(404, 'ACCOUNT_CHILD_NOT_FOUND', '孩子档案不存在')
    }
    return { childId: id, gradeLevel: row.gradeLevel }
  }

  /**
   * S9 推送收件人：按 childId 找账号与昵称。
   * 只给通知服务用（内部令牌），只回这两个字段——横幅靠昵称区分多孩，
   * 推送靠 parentId 找该账号的设备；科目、正确率之类一律不在这里出现。
   */
  async getNotifyTarget(id: string) {
    const row = await this.prisma.child.findUnique({
      where: { id },
      select: { parentId: true, nickname: true },
    })
    if (!row) {
      throw new ProblemError(404, 'ACCOUNT_CHILD_NOT_FOUND', '孩子档案不存在')
    }
    return { parentId: row.parentId, nickname: row.nickname }
  }

  async getEffectiveReviewLimit(id: string) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM account."Child" WHERE id = ${id} FOR UPDATE`
      const row = await tx.child.findUnique({ where: { id } })
      if (!row) {
        throw new ProblemError(404, 'ACCOUNT_CHILD_NOT_FOUND', '孩子档案不存在')
      }
      const today = toShanghaiDate(new Date())
      const due =
        row.pendingEffectiveFrom !== null &&
        row.pendingEffectiveFrom.toISOString().slice(0, 10) <= today
      const effective = due ? row.pendingReviewLimit! : row.reviewLimit
      if (due) {
        await tx.child.update({
          where: { id },
          data: { reviewLimit: effective, pendingReviewLimit: null, pendingEffectiveFrom: null },
        })
      }
      return { childId: id, reviewLimit: effective, date: today }
    })
  }
}
