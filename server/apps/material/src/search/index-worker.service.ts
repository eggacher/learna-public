/**
 * 索引后台处理：扫「已确认但没建好 READY chunk」的资料，逐份重建索引。
 * 领取即改 claim 字段？——索引快且幂等（整资料覆盖），不需要 claim 纪律：
 * 单进程轮询 + MaterialIndexService 自身幂等，重复跑只浪费一次 embedding。
 * 索引派生数据的失败已在 index() 内落 FAILED 占位，轮询下一轮会重试（embedding
 * 恢复后自愈），无 alert 级后果。
 */
import { Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common'
import { PrismaService } from '../prisma/prisma.module'
import { MaterialIndexService } from './index.service'

const POLL_INTERVAL_MS = 30_000

@Injectable()
export class IndexWorker implements OnModuleInit, OnModuleDestroy {
  private timer: NodeJS.Timeout | null = null
  private running = false

  constructor(
    private readonly prisma: PrismaService,
    private readonly index: MaterialIndexService,
  ) {}

  onModuleInit(): void {
    if (process.env.MATERIAL_WORKER_DISABLED === '1') return
    this.timer = setInterval(() => {
      void this.pollOnce()
    }, POLL_INTERVAL_MS)
    this.timer.unref?.()
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  async pollOnce(): Promise<void> {
    if (this.running) return
    this.running = true
    try {
      // 已确认资料里没有 READY chunk 的（未索引或上次失败）重跑；embedding 恢复后自愈
      const due = await this.prisma.material.findMany({
        where: { status: 'CONFIRMED', chunks: { none: { status: 'READY' } } },
        select: { id: true },
        take: 10,
      })
      for (const material of due) {
        await this.index.kick(material.id)
      }
    } finally {
      this.running = false
    }
  }
}
