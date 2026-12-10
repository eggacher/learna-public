/**
 * 占用租约的共用原语：超时口径、行内获取/释放与过期判定。
 * 专注会话的开始/继续、完成任务与跨日收口都走这里，保证串行顺序与口径一致。
 */
import type { Prisma } from '../generated/client'
import { newId } from '@server/http'

/** 30s 心跳、60s 超时（S3 卡 2026-10-30 拍板，真机验证后可调）。 */
export const OCCUPANCY_HEARTBEAT_INTERVAL_MS = 30_000
export const OCCUPANCY_TIMEOUT_MS = 60_000

export interface OccupancyLike {
  deviceId: string
  leaseId: string
  expiresAt: Date | null
}

/** 没有到期时间的记录来自 S3 之前的存量数据，按过期处理以便被安全接管。 */
export function isOccupancyActive(occupancy: OccupancyLike | null, now: Date): boolean {
  if (!occupancy || !occupancy.expiresAt) {
    return false
  }
  return occupancy.expiresAt.getTime() > now.getTime()
}

export function occupancyExpiryFrom(now: Date): Date {
  return new Date(now.getTime() + OCCUPANCY_TIMEOUT_MS)
}

/** 锁任务行，让占用、会话与完成/移除共享同一串行顺序。 */
export async function lockTaskRow(tx: Prisma.TransactionClient, taskId: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM task."Task" WHERE id = ${taskId} FOR UPDATE`
}

/** 获取或续租占用：同设备重入刷新租约凭据，接管时替换旧设备。 */
export async function takeOccupancy(
  tx: Prisma.TransactionClient,
  taskId: string,
  deviceId: string,
  now: Date,
) {
  const expiresAt = occupancyExpiryFrom(now)
  const leaseId = newId()
  return tx.taskOccupancy.upsert({
    where: { taskId },
    create: { taskId, deviceId, leaseId, acquiredAt: now, lastHeartbeatAt: now, expiresAt },
    update: { deviceId, leaseId, acquiredAt: now, lastHeartbeatAt: now, expiresAt },
  })
}

/** 释放占用；不存在时也视为成功，便于收口逻辑重复调用。 */
export async function dropOccupancy(tx: Prisma.TransactionClient, taskId: string): Promise<void> {
  await tx.taskOccupancy.deleteMany({ where: { taskId } })
}

/** 只释放本设备的占用：接管后旧会话收口时不能误删新设备刚拿到的租约。 */
export async function releaseOccupancyForDevice(
  tx: Prisma.TransactionClient,
  taskId: string,
  deviceId: string,
): Promise<void> {
  await tx.taskOccupancy.deleteMany({ where: { taskId, deviceId } })
}

/** 续期不改租约凭据：同设备重入或心跳时，App 手里的 leaseId 必须继续有效。 */
export async function refreshOccupancy(tx: Prisma.TransactionClient, taskId: string, now: Date) {
  return tx.taskOccupancy.update({
    where: { taskId },
    data: { lastHeartbeatAt: now, expiresAt: occupancyExpiryFrom(now) },
  })
}
