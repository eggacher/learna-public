/**
 * 教辅解析后台处理：领取 → 文本管线 → LLM 结构化抽取 → 落草稿。
 *
 * 为什么不是「进程内 Promise 就完事」：解析分钟级，进程崩在中途必须可恢复。
 * 用「领取超时」表达恢复（与 S5 MistakeCollection 同一范式）：超过
 * STALE_CLAIM_MS 的资料会被下一次轮询重新领取，attemptCount 记录重领次数。
 *
 * 状态机：QUEUED → PROCESSING → DRAFT | FAILED。
 * 抽取是幂等的：落草稿在事务里整体覆盖旧 Section/Entry（重领不产生双份）。
 */
import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common'
import { logger, loggableMessageOf } from '@server/log'
import { newId } from '@server/http'
import { PrismaService } from '../prisma/prisma.module'
import { TextExtractionService, type TextExtractionInput } from '../pipeline/text-extraction.service'
import { STORAGE, type StoragePort } from '../storage/storage.port'
import { runWithObservation } from '@server/llm'
import { EXTRACTION, type ExtractionDraft, type ExtractionPort } from '../extract/extraction.port'
import { LlmObservationService } from '../observability/llm-observation.service'
import { toInputJson } from './payload-view'
import type { Prisma } from '../generated/client'

/** 领取超时：超过即认定持有者已崩溃，可被重新领取。 */
const STALE_CLAIM_MS = 180_000
/** 轮询间隔：兜住「启动丢失/后触发失败」的资料。 */
const POLL_INTERVAL_MS = 5_000
/** 抽取草稿写入类型：Prisma.TransactionClient 保证多行写入原子性。 */
type TxClient = Prisma.TransactionClient

@Injectable()
export class ExtractionWorker implements OnModuleInit, OnModuleDestroy {
  private timer: NodeJS.Timeout | null = null
  private readonly running = new Set<string>()

  constructor(
    private readonly prisma: PrismaService,
    private readonly textExtraction: TextExtractionService,
    @Inject(STORAGE) private readonly storage: StoragePort,
    @Inject(EXTRACTION) private readonly extraction: ExtractionPort,
    // 单测不注入时观测旁路原样跳过
    private readonly observation?: LlmObservationService,
  ) {}

  onModuleInit(): void {
    // 门禁不自动轮询，避免与用例竞争领取；测试里显式 kick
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

  /** 上传后立即触发；失败不影响接口返回，轮询会兜住。 */
  async kick(materialId: string): Promise<void> {
    try {
      await this.process(materialId)
    } catch (error) {
      logger.warn('[material] extraction failed', materialId, error)
    }
  }

  /** 扫待领取的资料（QUEUED 与超时的 PROCESSING）。 */
  async pollOnce(): Promise<void> {
    const staleBefore = new Date(Date.now() - STALE_CLAIM_MS)
    const due = await this.prisma.material.findMany({
      where: {
        status: { in: ['QUEUED', 'PROCESSING'] },
        OR: [
          { status: 'QUEUED' },
          { claimedAt: null },
          { claimedAt: { lt: staleBefore } },
        ],
      },
      select: { id: true },
      take: 5,
    })
    for (const row of due) {
      await this.kick(row.id)
    }
  }

  async process(materialId: string): Promise<void> {
    // 同进程内同一资料只允许一个处理器，避免轮询与即刻触发重复处理
    if (this.running.has(materialId)) return
    this.running.add(materialId)
    try {
      const claimOwner = `${process.pid}-${newId()}`
      const staleBefore = new Date(Date.now() - STALE_CLAIM_MS)
      const claimed = await this.prisma.material.updateMany({
        where: {
          id: materialId,
          status: { in: ['QUEUED', 'PROCESSING'] },
          OR: [
            { status: 'QUEUED' },
            { claimedAt: null },
            { claimedAt: { lt: staleBefore } },
          ],
        },
        data: { status: 'PROCESSING', claimedAt: new Date(), claimOwner, attemptCount: { increment: 1 } },
      })
      if (claimed.count === 0) return

      const material = await this.prisma.material.findUnique({
        where: { id: materialId },
        include: { files: true },
      })
      // 用户在 claim 与读取之间删除了资料：直接退出，不回写任何状态
      if (!material) return
      const file = material.files[0]
      if (!file) {
        await this.fail(materialId, 'MATERIAL_FILE_MISSING')
        return
      }

      let extraction: ExtractionDraft
      try {
        const stored = await this.readStoredFile(file.storageKey)
        const text = await this.textExtraction.extract({
          sourceType: material.sourceType as TextExtractionInput['sourceType'],
          content: stored,
          fileName: file.storageKey.split('/').pop() ?? 'upload',
        })
        // S19 P0：抽取调用挂观测上下文（用资料 id 关联）
        extraction = await runWithObservation(
          { sink: this.observation ?? { save: async () => undefined }, traceId: `material-extract:${materialId}` },
          () => this.extraction.extract({ text: text.text }),
        )
        await this.persistDraft(materialId, material.title, text.pageCount, extraction)
      } catch (error) {
        logger.warn('[material] extraction failed', materialId, error instanceof Error ? loggableMessageOf(error) : error)
        await this.fail(materialId, failureCodeOf(error))
        return
      }
      logger.info('[material] extraction done', materialId, `${extraction.sections.length} sections`, `${extraction.sections.reduce((total, section) => total + section.entries.length, 0)} entries`)
    } finally {
      this.running.delete(materialId)
    }
  }

  private async readStoredFile(storageKey: string): Promise<Buffer> {
    // 存储读取失败统一成资料域错误码（worker 不感知存储细节）
    try {
      const { content } = await this.storage.read(storageKey)
      return content
    } catch {
      throw new Error('MATERIAL_FILE_MISSING')
    }
  }

  /** 落草稿：整体替换旧板块/条目（重领幂等），标题与学科由 LLM 结论覆盖。 */
  private async persistDraft(
    materialId: string,
    previousTitle: string,
    pageCount: number | null,
    extraction: ExtractionDraft,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx: TxClient) => {
      await tx.materialSection.deleteMany({ where: { materialId } })
      for (const [sectionIndex, section] of extraction.sections.entries()) {
        const sectionId = newId()
        await tx.materialSection.create({
          data: {
            id: sectionId,
            materialId,
            label: section.label,
            order: sectionIndex + 1,
          },
        })
        for (const [entryIndex, entry] of section.entries.entries()) {
          await tx.materialEntry.create({
            data: {
              id: newId(),
              materialId,
              sectionId,
              kind: entry.kind,
              payload: toInputJson(entry.payload),
              order: entryIndex + 1,
            },
          })
        }
      }
      await tx.materialFile.updateMany({ where: { materialId }, data: { pageCount } })
      await tx.material.update({
        where: { id: materialId },
        data: {
          title: extraction.title || previousTitle,
          subject: extraction.subject,
          status: 'DRAFT',
          failureCode: null,
          claimedAt: null,
          claimOwner: null,
        },
      })
    })
  }

  /** 终态失败：记 failureCode 让前端给对应话术（解析失败 ≠ 没资料）。 */
  private async fail(materialId: string, code: string): Promise<void> {
    await this.prisma.material.update({
      where: { id: materialId },
      data: { status: 'FAILED', failureCode: code, claimedAt: null, claimOwner: null },
    })
  }
}

/** 管线错误 → 资料域错误码：管线各层抛 Error('MATERIAL_*')，其他一律内部错误。 */
function failureCodeOf(error: unknown): string {
  if (error instanceof Error) {
    const firstToken = error.message.split(':')[0] ?? ''
    if (/^(MATERIAL|OFFICE)_[A-Z_]+$/.test(firstToken)) return firstToken
  }
  return 'MATERIAL_INTERNAL_ERROR'
}
