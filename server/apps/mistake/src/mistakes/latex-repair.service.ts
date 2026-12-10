/**
 * 历史数据补 LaTeX 定界符（运维，可反复执行）。
 *
 * 2026-12-08 之前收录的错题里，模型偶尔返回裸 LaTeX（`2\frac{1}{4}x=3`）；
 * 前端只渲染定界符内的公式，详情页和列表都会露出 `\frac` 原文。
 * 这里按「文本里含反斜杠」扫出候选，补定界符，并把指纹一起重算——
 * 不重算的话，同题重收会按补齐后的题干算出另一个指纹，去重就失效了。
 *
 * 文本变了要让语义索引重建：改完当场把索引任务打回 PENDING，由 worker 接手。
 * 与补错因同一口径：不递增版本、不发事件，这段文本不参与复习调度与学情归属。
 */
import { Injectable } from '@nestjs/common'
import { logger } from '@server/log'
import { PrismaService } from '../prisma/prisma.module'
import { SemanticIndexService } from '../search/index.service'
import { fingerprintOf } from './fingerprint'
import { normalizeLatexDelimiters } from './latex-text'

export interface LatexRepairInput {
  childId?: string
  limit: number
}

export interface LatexRepairResult {
  scanned: number
  updated: number
  /** 取满一批说明后面可能还有，再调一次 */
  hasMore: boolean
}

/** 候选行：只取需要重算的文本字段与指纹输入。 */
interface RepairCandidate {
  id: string
  childId: string
  question: string
  studentAnswer: string
  explanation: string
  errorReason: string | null
  inferredErrorReason: string | null
  hasDiagram: boolean
}

@Injectable()
export class LatexRepairService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly index: SemanticIndexService,
  ) {}

  async run(input: LatexRepairInput): Promise<LatexRepairResult> {
    // 用正则而不是 Prisma 的 contains：Postgres 的 LIKE 把反斜杠当转义符，`%\%` 匹配不到含反斜杠的文本。
    const entries = await this.prisma.$queryRaw<RepairCandidate[]>`
      SELECT id, "childId", question, "studentAnswer", explanation, "errorReason", "inferredErrorReason", "hasDiagram"
      FROM "MistakeEntry"
      WHERE status = 'ACTIVE'
        AND (${input.childId ?? null}::text IS NULL OR "childId" = ${input.childId ?? null})
        AND (
          question ~ '\\\\[a-zA-Z]+'
          OR "studentAnswer" ~ '\\\\[a-zA-Z]+'
          OR explanation ~ '\\\\[a-zA-Z]+'
          OR coalesce("errorReason", '') ~ '\\\\[a-zA-Z]+'
          OR coalesce("inferredErrorReason", '') ~ '\\\\[a-zA-Z]+'
        )
      ORDER BY "collectedAt" ASC
      LIMIT ${input.limit}
    `

    let updated = 0
    for (const entry of entries) {
      const normalized = {
        question: normalizeLatexDelimiters(entry.question),
        studentAnswer: normalizeLatexDelimiters(entry.studentAnswer),
        explanation: normalizeLatexDelimiters(entry.explanation),
        errorReason: entry.errorReason === null ? null : normalizeLatexDelimiters(entry.errorReason),
        inferredErrorReason:
          entry.inferredErrorReason === null ? null : normalizeLatexDelimiters(entry.inferredErrorReason),
      }
      if (isUnchanged(entry, normalized)) {
        continue
      }
      await this.prisma.$transaction(async (transaction) => {
        await transaction.mistakeEntry.update({
          where: { id: entry.id },
          data: { ...normalized, fingerprint: fingerprintOf(normalized.question, entry.hasDiagram) },
        })
        await this.index.requeueForContentChange(transaction, entry.id, entry.childId)
      })
      updated += 1
    }

    const result: LatexRepairResult = {
      scanned: entries.length,
      updated,
      hasMore: entries.length === input.limit,
    }
    logger.info('[mistake] latex delimiter repair', result)
    return result
  }
}

/** 四个文本字段都没变就不用写库、不必重建索引。 */
function isUnchanged(
  entry: { question: string; studentAnswer: string; explanation: string; errorReason: string | null; inferredErrorReason: string | null },
  normalized: { question: string; studentAnswer: string; explanation: string; errorReason: string | null; inferredErrorReason: string | null },
): boolean {
  return (
    entry.question === normalized.question &&
    entry.studentAnswer === normalized.studentAnswer &&
    entry.explanation === normalized.explanation &&
    entry.errorReason === normalized.errorReason &&
    entry.inferredErrorReason === normalized.inferredErrorReason
  )
}
