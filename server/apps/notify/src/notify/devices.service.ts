/**
 * 设备绑定（拍板 #4、#5）：RegistrationID 直推，不做别名/标签。
 *
 * 三件事都在这里：登录后上报（同 ID 重复上报 = 刷新心跳）、登出解绑（软删）、
 * 换账号登录时的绑定迁移（同一台设备不该留下两条有效绑定，否则前一个账号还能推到它）。
 */
import { Injectable } from '@nestjs/common'
import { newId, ProblemError } from '@server/http'
import type {
  ListNotifyDevicesResponse,
  NotifyDeviceView,
  RegisterNotifyDeviceRequest,
  RegisterNotifyDeviceResponse,
} from '@learna/contracts'
import { PrismaService } from '../prisma/prisma.module'
import { isUniqueViolation } from './prisma-errors'

/** 极光 RegistrationID 实际是 20 位左右的字母数字；给宽一点，但拒绝空白与超长。 */
const REGISTRATION_ID_MIN = 8
const REGISTRATION_ID_MAX = 128
const REGISTRATION_ID_PATTERN = /^[A-Za-z0-9_-]+$/
const MAX_KEY_LENGTH = 128

@Injectable()
export class DevicesService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * 上报设备。语义：同一个 RegistrationID 只保留一条绑定。
   * - 没绑定过 → 新建（201）
   * - 已绑本账号 → 只刷新 lastSeenAt（200，refreshed=true）
   * - 已绑别的账号（同一台手机换了账号登录）→ 迁移到当前账号，旧账号此后收不到（200）
   */
  async register(
    accountId: string,
    body: Record<string, unknown>,
    idempotencyKey: string | undefined,
  ): Promise<{ response: RegisterNotifyDeviceResponse; created: boolean }> {
    const input = validateRegisterRequest(body)
    const requestKey = normalizeIdempotencyKey(idempotencyKey)

    // 幂等键属于账号维度：同 key 换了内容说明客户端把两件事当成了一件，先拒绝再写库，
    // 否则会撞 (accountId, requestKey) 唯一约束，把一个明确的 409 变成 500
    if (requestKey) {
      await this.assertIdempotencyKeyMatches(accountId, requestKey, input.registrationId)
    }

    const existing = await this.prisma.deviceRegistration.findUnique({
      where: { registrationId: input.registrationId },
    })

    if (!existing) {
      const created = await this.createOrRejectDuplicate(accountId, input, requestKey).catch((error: unknown) => {
        // 并发同键竞争：另一个请求先落库了，重查一次交给「刷新心跳」分支处理
        if (isUniqueViolation(error, 'requestKey')) return null
        throw error
      })
      if (!created) {
        await this.assertIdempotencyKeyMatches(accountId, requestKey!, input.registrationId)
        throw new ProblemError(409, 'NOTIFY_IDEMPOTENCY_CONFLICT', '同一幂等键携带了不同设备')
      }
      return {
        created: true,
        response: { deviceId: created.deviceId, refreshed: false, lastSeenAt: created.lastSeenAt.toISOString() },
      }
    }

    const updated = await this.prisma.deviceRegistration.update({
      where: { registrationId: input.registrationId },
      data: {
        accountId,
        platform: input.platform,
        lastSeenAt: new Date(),
        // 换账号登录时把旧绑定迁移过来：解绑标记清掉，旧账号不再能推到这台设备
        unboundAt: null,
        requestKey: requestKey ?? existing.requestKey,
      },
    })
    return {
      created: false,
      response: { deviceId: updated.deviceId, refreshed: true, lastSeenAt: updated.lastSeenAt.toISOString() },
    }
  }

  private async createOrRejectDuplicate(
    accountId: string,
    input: RegisterNotifyDeviceRequest,
    requestKey: string | null,
  ) {
    return this.prisma.deviceRegistration.create({
      data: {
        deviceId: newId(),
        registrationId: input.registrationId,
        accountId,
        platform: input.platform,
        requestKey,
      },
    })
  }

  /** 同账号下这个幂等键若已绑到别的 RegistrationID，就是「同 key 异参」：明确 409。 */
  private async assertIdempotencyKeyMatches(
    accountId: string,
    requestKey: string,
    registrationId: string,
  ): Promise<void> {
    const keyOwner = await this.prisma.deviceRegistration.findFirst({
      where: { accountId, requestKey },
      select: { registrationId: true },
    })
    if (keyOwner && keyOwner.registrationId !== registrationId) {
      throw new ProblemError(409, 'NOTIFY_IDEMPOTENCY_CONFLICT', '同一幂等键携带了不同设备')
    }
  }

  /**
   * 解绑（登出）。软删：保留历史便于排查，同时立刻不再推送。
   * 幂等：没绑过、已解绑、或这条 ID 属于别的账号，都返回 200 且 unbound=false
   * ——不泄漏「这台设备是否属于别人」。
   */
  async unregister(accountId: string, registrationId: string): Promise<{ unbound: boolean }> {
    if (!isValidRegistrationId(registrationId)) {
      throw new ProblemError(400, 'NOTIFY_DEVICE_INVALID', '设备标识无效')
    }
    const result = await this.prisma.deviceRegistration.updateMany({
      where: { registrationId, accountId, unboundAt: null },
      data: { unboundAt: new Date() },
    })
    return { unbound: result.count > 0 }
  }

  /** 排查用：当前账号仍有效的设备。已解绑的不返回。 */
  async list(accountId: string): Promise<ListNotifyDevicesResponse> {
    const rows = await this.prisma.deviceRegistration.findMany({
      where: { accountId, unboundAt: null },
      orderBy: { lastSeenAt: 'desc' },
    })
    return { items: rows.map(toDeviceView) }
  }
}

function toDeviceView(row: {
  registrationId: string
  platform: string
  lastSeenAt: Date
  createdAt: Date
}): NotifyDeviceView {
  return {
    registrationId: row.registrationId,
    platform: row.platform === 'IOS' ? 'IOS' : 'ANDROID',
    lastSeenAt: row.lastSeenAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
  }
}

/** body 以 unknown 收进来再窄化（strict，不依赖运行时校验库，与仓库范式一致）。 */
function validateRegisterRequest(body: Record<string, unknown>): RegisterNotifyDeviceRequest {
  const registrationId = body.registrationId
  if (typeof registrationId !== 'string' || !isValidRegistrationId(registrationId)) {
    throw new ProblemError(400, 'NOTIFY_DEVICE_INVALID', '设备标识无效')
  }
  const platform = body.platform
  if (platform !== 'ANDROID' && platform !== 'IOS') {
    throw new ProblemError(400, 'NOTIFY_DEVICE_INVALID', '设备平台无效')
  }
  return { registrationId, platform }
}

function isValidRegistrationId(value: string): boolean {
  return (
    value.length >= REGISTRATION_ID_MIN &&
    value.length <= REGISTRATION_ID_MAX &&
    REGISTRATION_ID_PATTERN.test(value)
  )
}

/** 空串视同没带：缺省时不做幂等（重复上报本来就是刷新心跳，天然幂等）。 */
function normalizeIdempotencyKey(raw: string | undefined): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  if (trimmed.length > MAX_KEY_LENGTH) {
    throw new ProblemError(400, 'NOTIFY_IDEMPOTENCY_KEY_INVALID', '幂等键过长')
  }
  return trimmed
}
