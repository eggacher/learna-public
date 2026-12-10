/**
 * 单题落库：来源校验 → 分类 → 去重 → 正式写入。
 *
 * 并发要点（B 前的最小实现）：跨照片同题的两个请求各自查重都查不到时，
 * 单靠唯一约束拦不住，会创建两条错题。因此「查重 + 写入」在同一事务里，
 * 并按孩子取事务级咨询锁串行化 —— 锁只在事务内持有，不会持锁等模型调用。
 */
import { Inject, Injectable } from '@nestjs/common'
import { EventBus, EVENT_BUS, makeEnvelope } from '@server/bus'
import { EVENT_TYPES } from '@learna/contracts'
import { newId, ProblemError } from '@server/http'
import { PrismaService } from '../prisma/prisma.module'
import { STORAGE, type StoragePort } from '../storage/storage.port'
import { entryImageKey } from '../storage/storage.keys'
import { registerErrorInferenceIfEligible } from './inference-registration'
import { normalizeLatexDelimiters } from './latex-text'
import { GradingSourceClient, type GradingFrameSnapshot } from './grading-source.client'
import { KnowledgePointsService } from './knowledge-points.service'
import { canCollectForReason, validateCollectionReason } from './collection-reason'
import { fingerprintOf } from './fingerprint'
import type { ExplanationItemSnapshot } from './grading-source.client'
import type { Prisma } from '../generated/client'

/** 分类模型不可用（未配 Key / 超时 / 5xx）与「认不出」区分开。 */

export interface WriteOutcome {
  status: 'COLLECTED' | 'DUPLICATE' | 'RESTORED' | 'REJECTED' | 'FAILED'
  mistakeId?: string
  errorCode?: string
}

export interface ReportItemInput {
  reportId: string
  frameId: string
  expectedRevision: number
  collectionReason?: string
}

export interface PhotoItemInput {
  photoId: string
  question: string
  studentAnswer: string | null
  subject: string | null
  hasDiagram: boolean | null
}

@Injectable()
export class MistakeWriter {
  constructor(
    private readonly prisma: PrismaService,
    private readonly grading: GradingSourceClient,
    private readonly knowledgePoints: KnowledgePointsService,
    @Inject(STORAGE) private readonly storage: StoragePort,
    @Inject(EVENT_BUS) private readonly bus: EventBus,
  ) {}

  async writeReportItem(
    childId: string,
    item: ReportItemInput,
    traceId: string,
  ): Promise<WriteOutcome> {
    const snapshot = await this.grading.fetchFrame(childId, item.reportId, item.frameId, traceId)
    if (!snapshot) return { status: 'REJECTED', errorCode: 'MISTAKE_SOURCE_NOT_FOUND' }
    // 版本不一致说明孩子看到的是旧判定，不能拿新版本悄悄收录。
    if (snapshot.revision !== item.expectedRevision) {
      return { status: 'REJECTED', errorCode: 'MISTAKE_SOURCE_REVISION_CONFLICT' }
    }
    // 资格由批改服务计算，客户端自报不作数；申诉中/待确认/改判正确都在这里被拒。
    const collectionReason = validateCollectionReason(item.collectionReason)
    if (!canCollectForReason(snapshot, collectionReason)) {
      return { status: 'REJECTED', errorCode: 'MISTAKE_SOURCE_NOT_ELIGIBLE' }
    }

    // INDEPENDENT 拆收：小题各自独立成题，只收判错的；一条错项都没有时回落整框，不丢错题。
    const wrongItems = this.wrongItemsOf(snapshot)
    if (wrongItems.length > 0) {
      let collected: WriteOutcome | null = null
      let last: WriteOutcome | null = null
      for (const wrongItem of wrongItems) {
        const outcome = await this.persist({
          childId,
          subject: subjectOf(snapshot),
          question: wrongItem.question || `${snapshot.question}（${wrongItem.label}）`,
          studentAnswer: wrongItem.studentLine,
          // 小题的 detail 是「这一小题为什么判错」，属于错因；整题解法不进拆收条目，避免两项重复。
          errorReason: wrongItem.detail || null,
          explanation: '',
          hasDiagram: false,
          knowledgePointId: null,
          source: {
            sourceType: 'GRADING_REPORT',
            collectionReason,
            currentResult: snapshot.result,
            reportId: item.reportId,
            frameId: item.frameId,
            frameItemLabel: wrongItem.label,
            photoId: null,
            revision: snapshot.revision,
            knowledgePointHint: snapshot.knowledgePointName,
          },
          traceId,
        })
        // 每条新收的错题都要题图留档；重复条目此前已登记过。
        if ((outcome.status === 'COLLECTED' || outcome.status === 'RESTORED') && outcome.mistakeId) {
          await this.copyReportImage(childId, item, outcome.mistakeId, traceId)
        }
        if (outcome.status !== 'DUPLICATE') collected = outcome
        last = outcome
      }
      // 收录口只报一条：有任一条新收/恢复即算收录；全部重复才算重复。
      return collected ?? last!
    }

    const outcome = await this.persist({
      childId,
      subject: subjectOf(snapshot),
      question: snapshot.question,
      studentAnswer: snapshot.studentAnswer ?? '',
      errorReason: snapshot.errorReason,
      explanation: snapshot.explanation ?? '',
      hasDiagram: false,
      knowledgePointId: null,
      source: {
        sourceType: 'GRADING_REPORT',
        collectionReason,
        currentResult: snapshot.result,
        reportId: item.reportId,
        frameId: item.frameId,
        frameItemLabel: '',
        photoId: null,
        revision: snapshot.revision,
        knowledgePointHint: snapshot.knowledgePointName,
      },
      traceId,
    })

    if (outcome.status === 'COLLECTED' && outcome.mistakeId) {
      await this.copyReportImage(childId, item, outcome.mistakeId, traceId)
    }
    return outcome
  }

  /**
   * INDEPENDENT 题框里判错的小题。question 为空时退回「整题题干（小题标签）」
   * 兼容老数据，保证拆收条目仍能独立成题。
   */
  private wrongItemsOf(snapshot: GradingFrameSnapshot): ExplanationItemSnapshot[] {
    if (snapshot.itemRelation !== 'INDEPENDENT') return []
    return (snapshot.explanationItems ?? []).filter((entry) => entry.verdict === 'WRONG')
  }

  async writePhotoItem(childId: string, item: PhotoItemInput, traceId: string): Promise<WriteOutcome> {
    const photo = await this.prisma.mistakePhoto.findFirst({
      where: { id: item.photoId, childId },
      select: { id: true, contentType: true },
    })
    // 别人的照片与不存在同一处理，不暴露存在性。
    if (!photo) return { status: 'REJECTED', errorCode: 'MISTAKE_SOURCE_NOT_FOUND' }

    const outcome = await this.persist({
      childId,
      subject: isKnownSubject(item.subject) ? item.subject : 'UNKNOWN',
      question: item.question,
      studentAnswer: item.studentAnswer ?? '',
      // 拍题只识别题干与作答，没有批改证据，不编错因。
      errorReason: null,
      explanation: '',
      // 旧请求仍需保存，但必须与已确认无图区分，交给补判处理。
      hasDiagram: item.hasDiagram ?? false,
      diagramAssessmentStatus: item.hasDiagram === null ? 'UNKNOWN' : 'CONFIRMED',
      knowledgePointId: null,
      imageStorageKey: `photos/${childId}/${item.photoId}.${photo.contentType === 'image/png' ? 'png' : 'jpg'}`,
      source: {
        sourceType: 'DIRECT_PHOTO',
        reportId: null,
        frameId: null,
        frameItemLabel: '',
        photoId: item.photoId,
        revision: 1,
      },
      traceId,
    })
    return outcome
  }

  /**
   * 去重与正式写入。
   * 第一层「同孩子同来源」由来源唯一索引兜住；第二层按规范化指纹找候选项，
   * 命中的前提是整题语义边界一致（指纹保留数字、否定词与图表标记）。
   */
  private async persist(input: {
    childId: string
    subject: 'MATH' | 'CHINESE' | 'ENGLISH' | 'UNKNOWN'
    question: string
    studentAnswer: string
    errorReason: string | null
    explanation: string
    hasDiagram: boolean
    diagramAssessmentStatus?: 'UNKNOWN' | 'CONFIRMED'
    knowledgePointId: string | null
    imageStorageKey?: string | null
    source: {
      sourceType: 'GRADING_REPORT' | 'DIRECT_PHOTO'
      collectionReason?: string
      currentResult?: string
      reportId: string | null
      frameId: string | null
      /** 同一题框拆收的小题标签；整框收录为空串 */
      frameItemLabel: string
      photoId: string | null
      revision: number
      /** 批改侧的候选知识点名，只作分类提示 */
      knowledgePointHint?: string | null
    }
    traceId: string
  }): Promise<WriteOutcome> {
    // 裸 LaTeX 补定界符：前端只渲染 `$…$` 内的公式，不补的话 `\frac` 会原样露出来。
    // 指纹也按补齐后的题干算，否则同题重收会算出两个指纹、去重失效（2026-12-08 拍板 A）。
    const content = {
      question: normalizeLatexDelimiters(input.question),
      studentAnswer: normalizeLatexDelimiters(input.studentAnswer),
      errorReason: input.errorReason === null ? null : normalizeLatexDelimiters(input.errorReason),
      explanation: normalizeLatexDelimiters(input.explanation),
    }
    const fingerprint = fingerprintOf(content.question, input.hasDiagram)

    return this.prisma.$transaction(async (tx) => {
      // 按孩子串行化：跨照片的同题提交不能各自创建一条错题。事务结束自动释放。
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${input.childId}))`

      const sameSource = await tx.mistakeSource.findFirst({
        where: {
          childId: input.childId,
          sourceType: input.source.sourceType,
          reportId: input.source.reportId,
          frameId: input.source.frameId,
          frameItemLabel: input.source.frameItemLabel,
          photoId: input.source.photoId,
        },
      })
      if (sameSource) {
        await this.registerImageCopy(tx, input, sameSource.mistakeId)
        await this.registerErrorInference(tx, input, sameSource.mistakeId)
        if (input.source.collectionReason && input.source.collectionReason !== 'WRONG') {
          const entry = await tx.mistakeEntry.findUniqueOrThrow({ where: { id: sameSource.mistakeId } })
          await tx.mistakeSource.update({ where: { id: sameSource.id }, data: {
            collectionReason: input.source.collectionReason, currentResult: input.source.currentResult,
            eligibility: 'ACTIVE', revision: input.source.revision, eligibilityVersion: { increment: 1 },
            // 改判后批改侧可能重算候选名，重收时以新值为准
            ...(input.source.knowledgePointHint ? { knowledgePointHint: input.source.knowledgePointHint } : {}),
          } })
          await tx.mistakeEntry.update({ where: { id: entry.id }, data: { status: 'ACTIVE', version: { increment: 1 } } })
          return { status: entry.status === 'REMOVED_BY_OVERTURNING' ? 'RESTORED' as const : 'DUPLICATE' as const,
            mistakeId: sameSource.mistakeId }
        }
        return { status: 'DUPLICATE' as const, mistakeId: sameSource.mistakeId }
      }

      // 拍板（2026-12-01）：有图或未判清的题不按指纹跨来源合并——同文不同图不是同一道题，
      // 合并会让孩子丢掉另一张图。同一来源重复收录仍被第一层拦住；代价是换照片再收会多一条。
      const crossSourceDiagramGuard = input.source.sourceType === 'DIRECT_PHOTO' &&
        (input.hasDiagram || input.diagramAssessmentStatus !== 'CONFIRMED')
      const candidate = crossSourceDiagramGuard ? null : await tx.mistakeEntry.findFirst({
        where: { childId: input.childId, fingerprint, status: 'ACTIVE' },
      })
      if (candidate) {
        await this.registerImageCopy(tx, input, candidate.id)
        await this.registerErrorInference(tx, input, candidate.id)
        // 已有同题：只追加来源映射，不新增副本、不重复发收录事件（拍板 1）。
        await tx.mistakeSource.create({
          data: {
            id: newId(),
            childId: input.childId,
            mistakeId: candidate.id,
            sourceType: input.source.sourceType,
            collectionReason: input.source.collectionReason ?? 'WRONG',
            currentResult: input.source.currentResult,
            reportId: input.source.reportId,
            frameId: input.source.frameId,
            frameItemLabel: input.source.frameItemLabel,
            photoId: input.source.photoId,
            revision: input.source.revision,
            knowledgePointHint: input.source.knowledgePointHint ?? null,
          },
        })
        if (!candidate.imageStorageKey && input.imageStorageKey) {
          await tx.mistakeEntry.update({
            where: { id: candidate.id },
            data: { imageStorageKey: input.imageStorageKey },
          })
        }
        return { status: 'DUPLICATE' as const, mistakeId: candidate.id }
      }

      // 移出后重新确认收录：必须复用同一 mistakeId（卡片 AC-057），不能当普通重复静默处理。
      const removed = await tx.mistakeEntry.findFirst({
        where: { childId: input.childId, fingerprint, status: 'REMOVED_BY_OVERTURNING' },
        orderBy: { collectedAt: 'desc' },
      })
      if (removed) {
        await this.registerImageCopy(tx, input, removed.id)
        await this.registerErrorInference(tx, input, removed.id)
        await tx.mistakeEntry.update({
          where: { id: removed.id },
          data: {
            status: 'ACTIVE',
            version: { increment: 1 },
            // 孩子重新确认过的内容以本次为准（原解析可能已因改判失效）
            studentAnswer: content.studentAnswer,
            errorReason: content.errorReason,
            explanation: content.explanation,
            ...(input.knowledgePointId ? { knowledgePointId: input.knowledgePointId } : {}),
            imageStorageKey: input.imageStorageKey ?? removed.imageStorageKey,
          },
        })
        await tx.mistakeSource.create({
          data: {
            id: newId(),
            childId: input.childId,
            mistakeId: removed.id,
            sourceType: input.source.sourceType,
            collectionReason: input.source.collectionReason ?? 'WRONG',
            currentResult: input.source.currentResult,
            reportId: input.source.reportId,
            frameId: input.source.frameId,
            frameItemLabel: input.source.frameItemLabel,
            photoId: input.source.photoId,
            revision: input.source.revision,
            knowledgePointHint: input.source.knowledgePointHint ?? null,
          },
        })
        return { status: 'RESTORED' as const, mistakeId: removed.id }
      }

      const mistakeId = newId()
      await tx.mistakeEntry.create({
        data: {
          id: mistakeId,
          childId: input.childId,
          subject: input.subject,
          question: content.question,
          studentAnswer: content.studentAnswer,
          errorReason: content.errorReason,
          explanation: content.explanation,
          hasDiagram: input.hasDiagram,
          diagramAssessmentStatus: input.diagramAssessmentStatus ?? 'UNKNOWN',
          knowledgePointId: input.knowledgePointId,
          fingerprint,
          imageStorageKey: input.imageStorageKey ?? null,
        },
      })
      await tx.mistakeSource.create({
        data: {
          id: newId(),
          childId: input.childId,
          mistakeId,
          sourceType: input.source.sourceType,
          collectionReason: input.source.collectionReason ?? 'WRONG',
          currentResult: input.source.currentResult,
          reportId: input.source.reportId,
          frameId: input.source.frameId,
          frameItemLabel: input.source.frameItemLabel,
          photoId: input.source.photoId,
          revision: input.source.revision,
          knowledgePointHint: input.source.knowledgePointHint ?? null,
        },
      })

      await this.registerImageCopy(tx, input, mistakeId)
      await this.registerErrorInference(tx, input, mistakeId)

      return { status: 'COLLECTED' as const, mistakeId }
    }).then(async (outcome) => {
      // 事件在事务提交之后发布（D3）：提交成功但发布中断属已知间隙，由对账兜底。
      if ((outcome.status === 'COLLECTED' || outcome.status === 'RESTORED') && outcome.mistakeId) {
        await this.publishCollectOutcome(input, outcome.mistakeId, outcome.status)
      }
      return outcome
    })
  }

  /**
   * 错因推断任务与收录同事务登记：事务提交即有任务，进程崩溃也不会漏。
   * 有批改错因的题以批改错因为准、不推断；拍题与批改来源按同一口径判定，见 inference-registration.ts。
   */
  private async registerErrorInference(
    tx: Prisma.TransactionClient,
    input: { childId: string; errorReason: string | null },
    mistakeId: string,
  ): Promise<void> {
    if (input.errorReason !== null) {
      return
    }
    await registerErrorInferenceIfEligible(tx, input.childId, mistakeId)
  }

  /** 任务和来源同事务登记；进程中断或首次取图失败后仍可恢复。 */
  private async registerImageCopy(
    tx: Prisma.TransactionClient,
    input: { childId: string; source: { sourceType: string; reportId: string | null; frameId: string | null } },
    mistakeId: string,
  ): Promise<void> {
    if (input.source.sourceType !== 'GRADING_REPORT' || !input.source.reportId || !input.source.frameId) {
      return
    }
    const entry = await tx.mistakeEntry.findUnique({ where: { id: mistakeId }, select: { imageStorageKey: true } })
    if (!entry || entry.imageStorageKey) {
      return
    }
    await tx.mistakeImageCopyJob.upsert({ where: { mistakeId }, create: {
      mistakeId, childId: input.childId, reportId: input.source.reportId, frameId: input.source.frameId,
    }, update: {} })
  }

  async publishCollectOutcome(
    input: { childId: string; subject: string; knowledgePointId: string | null; source: { sourceType: string; reportId: string | null; frameId: string | null; photoId: string | null; revision: number } },
    mistakeId: string,
    status: 'COLLECTED' | 'RESTORED',
    delivery?: { eventId: string; version: number; collectedAt: Date },
  ): Promise<void> {
    const sourceRef = {
      type: input.source.sourceType,
      ...(input.source.reportId ? { reportId: input.source.reportId } : {}),
      ...(input.source.frameId ? { frameId: input.source.frameId } : {}),
      ...(input.source.photoId ? { photoId: input.source.photoId } : {}),
      revision: input.source.revision,
    }
    const entry = await this.prisma.mistakeEntry.findUnique({
      where: { id: mistakeId },
      // collectedAt 是 S6 的 D+1 锚点（拍板 2026-10-31）：事件在分类完成后才发，
      // 必须携带孩子确认收录的原始时刻，否则分类退避跨天会排晚一天。
      select: { version: true, collectedAt: true },
    })
    const version = delivery?.version ?? entry?.version ?? 1

    // 移出后重新收录复用同一 mistakeId，必须发 restored 而不是 collected，
    // 否则 S6/S7 会把它当成新错题重新排复习计划。
    if (status === 'RESTORED') {
      await this.bus.publish(
        makeEnvelope({
          eventType: EVENT_TYPES.mistakeRestored,
          actor: { type: 'CHILD', id: input.childId },
          traceId: newId(),
          childId: input.childId,
          payload: { mistakeId, childId: input.childId, sourceRef, version },
        }),
      )
      return
    }

    if (!input.knowledgePointId) return
    const knowledgePoint = await this.knowledgePoints.findById(input.knowledgePointId)
    if (!knowledgePoint) return

    const envelope = makeEnvelope({
        eventType: EVENT_TYPES.mistakeCollected,
        actor: { type: 'CHILD', id: input.childId },
        traceId: newId(),
        childId: input.childId,
        payload: {
          mistakeId,
          childId: input.childId,
          subject: input.subject,
          knowledgePoint,
          sourceRef,
          // entry 刚写入必然存在；兜底仅为类型完备，正常不会走到。
          collectedAt: (delivery?.collectedAt ?? entry?.collectedAt ?? new Date()).toISOString(),
          version,
        },
      })
    if (delivery) {
      // 分类结果和事件标识已同事务写入，重复投递必须使用同一个 eventId。
      envelope.eventId = delivery.eventId
    }
    await this.bus.publish(envelope)
  }

  /** 从批改服务取该题裁图留档；失败只影响展示，不让收录失败。 */
  private async copyReportImage(
    childId: string,
    item: ReportItemInput,
    mistakeId: string,
    traceId: string,
  ): Promise<void> {
    try {
      const image = await this.grading.fetchFrameImage(childId, item.reportId, item.frameId, traceId)
      if (!image) return
      const key = entryImageKey(childId, mistakeId, image.contentType)
      await this.storage.put(key, image.content, image.contentType)
      await this.prisma.mistakeEntry.update({ where: { id: mistakeId }, data: { imageStorageKey: key } })
      // 批改来源的原图是收录后才到位的：图到位才够格推断，在这里补登记一次。
      await registerErrorInferenceIfEligible(this.prisma, childId, mistakeId)
    } catch (error) {
      if (error instanceof ProblemError) return
      // 存储写入的重复键等异常同样不改写收录结论。
    }
  }
}

/** 快照学科收窄到错题本支持的枚举，认不出归 UNKNOWN（与拍照收录同口径）。 */
/** 拍题确认的学科：只认契约里的三个学科，其余归待分类。 */
function isKnownSubject(value: string | null): value is 'MATH' | 'CHINESE' | 'ENGLISH' {
  return value === 'MATH' || value === 'CHINESE' || value === 'ENGLISH'
}

function subjectOf(snapshot: GradingFrameSnapshot): 'MATH' | 'ENGLISH' | 'UNKNOWN' {
  return snapshot.subject === 'MATH' || snapshot.subject === 'ENGLISH' ? snapshot.subject : 'UNKNOWN'
}
