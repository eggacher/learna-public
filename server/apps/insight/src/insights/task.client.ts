/**
 * task 内部周统计查询（拍板 #5）：任务口径由 task 计算，本服务只读。
 * 拿不到就抛错让周报生成失败——**不能**把它伪装成「这周没做任务」的 0 计数。
 */
import { Injectable } from '@nestjs/common'
import type { TaskWeeklySummary } from '@learna/contracts'

@Injectable()
export class TaskClient {
  private readonly baseUrl = process.env.TASK_INTERNAL_URL ?? 'http://localhost:3002'
  private readonly internalToken = process.env.INTERNAL_TOKEN ?? 'dev-internal-change-me'

  async weeklySummary(childId: string, weekStart: string, traceId: string): Promise<TaskWeeklySummary> {
    const url = `${this.baseUrl}/internal/children/${childId}/task-weekly-summary?weekStart=${weekStart}`
    const response = await fetch(url, {
      headers: { 'x-internal-token': this.internalToken, 'x-trace-id': traceId },
    })
    if (!response.ok) {
      // 读服务故障必须显形：周报宁可失败重试，也不要写出一份「0 个任务」的假报告
      throw new Error(`task weekly summary failed: ${response.status}`)
    }
    return (await response.json()) as TaskWeeklySummary
  }
}
