/**
 * 提供任务设备占用：获取、心跳续租、释放与强制解除。
 * 暂停不自动释放（S2 拍板）；60 秒无心跳视为异常断开，可被其他设备接管。
 */
import { Injectable } from '@nestjs/common'
import { ProblemError } from '@server/http'
import { PrismaService } from '../prisma/prisma.module'
import { validateDeviceId } from './focus-validation'
import { requireStartableTask, requireTaskForChild } from './task-access'
import {
  dropOccupancy,
  isOccupancyActive,
  lockTaskRow,
  refreshOccupancy,
  takeOccupancy,
} from './task-occupancy-lease'

@Injectable()
export class TaskOccupancyService {
  constructor(private readonly prisma: PrismaService) {}

  async acquire(childId: string, taskId: string, device: unknown) {
    const deviceId = validateDeviceId(device)
    return this.prisma.$transaction(async (tx) => {
      await lockTaskRow(tx, taskId)
      await requireStartableTask(tx, childId, taskId)
      const now = new Date()
      const current = await tx.taskOccupancy.findUnique({ where: { taskId } })
      // 活跃占用属于他设备才禁止抢占；已过期的占用由本次获取接管（异常断开恢复）。
      if (current && current.deviceId !== deviceId && isOccupancyActive(current, now)) {
        throw new ProblemError(409, 'TASK_OCCUPIED', '任务正在另一台设备使用', { deviceId: current.deviceId })
      }
      const lease = current?.deviceId === deviceId
        ? await refreshOccupancy(tx, taskId, now)
        : await takeOccupancy(tx, taskId, deviceId, now)
      return { taskId, deviceId, leaseId: lease.leaseId, expiresAt: lease.expiresAt?.toISOString() ?? null }
    })
  }

  /** 心跳只对当前持有设备有效；续期失败说明占用已被接管，由客户端回到开始专注。 */
  async heartbeat(childId: string, taskId: string, device: unknown) {
    const deviceId = validateDeviceId(device)
    return this.prisma.$transaction(async (tx) => {
      await lockTaskRow(tx, taskId)
      await requireTaskForChild(tx, childId, taskId)
      const current = await tx.taskOccupancy.findUnique({ where: { taskId } })
      if (!current) {
        throw new ProblemError(404, 'TASK_OCCUPANCY_NOT_FOUND', '没有设备占用这个任务')
      }
      if (current.deviceId !== deviceId) {
        throw new ProblemError(409, 'TASK_OCCUPIED', '任务正在另一台设备使用', { deviceId: current.deviceId })
      }
      const renewed = await refreshOccupancy(tx, taskId, new Date())
      return { expiresAt: renewalDeadline(renewed.expiresAt) }
    })
  }

  async release(childId: string, taskId: string, device: unknown, leaseId: unknown) {
    const deviceId = validateDeviceId(device)
    const lease = requireLeaseId(leaseId)
    return this.prisma.$transaction(async (tx) => {
      await lockTaskRow(tx, taskId)
      await requireTaskForChild(tx, childId, taskId)
      const current = await tx.taskOccupancy.findUnique({ where: { taskId } })
      if (current && current.deviceId !== deviceId) {
        throw new ProblemError(409, 'TASK_OCCUPIED', '任务正在另一台设备使用', { deviceId: current.deviceId })
      }
      if (current && current.leaseId !== lease) {
        throw new ProblemError(409, 'TASK_LEASE_CHANGED', '占用状态已变化，请刷新后重试')
      }
      if (current) {
        await dropOccupancy(tx, taskId)
      }
      return { ok: true }
    })
  }

  async inspect(childId: string, taskId: string) {
    const task = await this.prisma.task.findUnique({ where: { id: taskId }, include: { occupancy: true } })
    if (!task) {
      throw new ProblemError(404, 'TASK_NOT_FOUND', '任务不存在')
    }
    if (task.childId !== childId) {
      throw new ProblemError(403, 'TASK_NOT_OWNED', '任务不属于当前孩子')
    }
    return {
      occupancy: task.occupancy
        ? {
            deviceId: task.occupancy.deviceId,
            leaseId: task.occupancy.leaseId,
            expiresAt: renewalDeadline(task.occupancy.expiresAt),
          }
        : null,
    }
  }

  /** 强制解除：只凭租约凭据，用于原设备已不可用（丢失/换机）时的兜底。 */
  async forceRelease(childId: string, taskId: string, leaseId: unknown) {
    const lease = requireLeaseId(leaseId)
    return this.prisma.$transaction(async (tx) => {
      await lockTaskRow(tx, taskId)
      await requireTaskForChild(tx, childId, taskId)
      const current = await tx.taskOccupancy.findUnique({ where: { taskId } })
      if (!current || current.leaseId !== lease) {
        throw new ProblemError(409, 'TASK_LEASE_CHANGED', '占用状态已变化，请刷新后重试')
      }
      await dropOccupancy(tx, taskId)
      return { ok: true }
    })
  }
}

function requireLeaseId(value: unknown): string {
  if (typeof value !== 'string' || !value) {
    throw new ProblemError(400, 'TASK_LEASE_INVALID', '占用凭据无效')
  }
  return value
}

/** 存量数据可能没有到期时间，对外统一按「已过期」呈现。 */
function renewalDeadline(expiresAt: Date | null): string {
  return (expiresAt ?? new Date(0)).toISOString()
}
