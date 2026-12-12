/**
 * 讲解动画编排（S34）：只剩自由页一道 —— 模型独立解题 → 写页面 → 跑页面 → 核对结论。
 *
 * 为什么去掉模板与通用道（2026-12-11 拍板）：模板只覆盖鸡兔同笼、将军饮马、分数裂项三道题，
 * 识别靠三条写死的句式；通用道只接矩形剪拼与分块重排两类。两者都抢在模型之前，题面换个说法
 * 就落空——「上有35头，下有94足」就是这么被漏掉的，而真正的通用能力是「模型照题面写一页」。
 *
 * 放量闸门保留：它不是模板专用的开关，而是控制「这一道要不要花模型调用、结果给不给孩子看」的
 * 运行期阀门（off / shadow / allowlist / all）。闸门缺失或档位是 off 时不出动画。
 *
 * 全程不阻塞解法：本编排器由 worker 在回应落库后异步触发（拍板 #13 方案 B）。
 * 每条放弃路径都带原因归类（给孩子看哪句话由它定），原因原文只进日志；
 * 只有「模型说这道题算不了」另带一句能直接给孩子看的话（failDetail，S34 拍板 #2）。
 */
import { Inject, Injectable, Optional } from '@nestjs/common'
import { logger } from '@server/log'
import type { TutorAnimationFailReason } from '@learna/contracts'
import { createProgressReporter, type ReportAnimationProgress } from './pipeline/progress'
import { FREE_PAGE_GATE, type FreePageGate } from './freepage/create-lane-from-env'
import { FREE_PAGE_LANE, type FreePageLanePort } from './freepage/freepage-lane'

/** 放弃的结果一定带原因归类（拍板 #17）：前端据此换文案，所以做成必填而不是可选。 */
export interface AnimationAbandoned {
  artifactId: string
  status: 'ABANDONED'
  /** 本轮 LLM 调用数（观测用；没跑道时为 0） */
  llmCalls: number
  /** 未创建产物时也要保留降级原因，避免日志只剩状态。 */
  reason?: string
  /** 能直接给孩子看的那一句（S34 拍板 #2）：目前只有「模型说这道题算不了」时带，由道给出。 */
  failDetail?: string
  /** 孩子能看懂的原因分类；细节看 reason。 */
  failReason: TutorAnimationFailReason
}

export type AnimationGenerateResult =
  | { artifactId: string; status: 'READY'; llmCalls: number }
  | AnimationAbandoned

@Injectable()
export class AnimationPipeline {
  constructor(
    // 自由页道：档位是 off 或没装配时这里是 null，整条管线不出动画。
    @Optional() @Inject(FREE_PAGE_LANE) private readonly freePage: FreePageLanePort | null = null,
    // 放量闸门与道同开同关（同一批环境开关）。
    @Optional() @Inject(FREE_PAGE_GATE) private readonly freePageGate: FreePageGate | null = null,
  ) {}

  /**
   * 入口：题面 → 自由页道 → 产物状态。永不抛异常（动画失败不该拖垮回应链路）。
   * reportProgress 由调用方落库（拍板 #17），不传就只生成不报。
   * options.childId 供放量闸门判定；不传视为未放量，不出动画。
   */
  async generate(
    problemText: string,
    reportProgress?: ReportAnimationProgress,
    options?: { childId?: string },
  ): Promise<AnimationGenerateResult> {
    const report = createProgressReporter(reportProgress)
    const text = problemText.trim()
    try {
      if (text.length === 0) {
        return this.abandon('题面为空，无法制作动画', 'PROBLEM_UNCLEAR')
      }
      if (!this.freePage || !this.freePageGate) {
        logger.info('[tutor] animation skipped', {
          assembled: this.freePage !== null,
          gated: this.freePageGate !== null,
        })
        return this.abandon('自由页道没装配（TUTOR_FREE_PAGE_ANIMATION 关着或缺浏览器），本轮不做动画', 'UNAVAILABLE')
      }
      if (!options?.childId) {
        return this.abandon('缺少 childId，放量闸门无法判定', 'UNAVAILABLE')
      }
      if (!this.freePageGate.shouldRun(options.childId)) {
        logger.info('[tutor] animation skipped', { reason: 'gate-closed', mode: this.freePageGate.mode })
        return this.abandon(`放量档位是 ${this.freePageGate.mode}，这个孩子不在名单内`, 'UNAVAILABLE')
      }
      // shadow 档只跑只落结果：不给孩子报步骤，孩子侧看到的和 off 档逐项一致。
      // S34 起没做成的消息会保留步骤表，所以这里必须不传回调——否则影子档的孩子会看到四个 ✓ 再接一句「没做成」。
      const shadow = !this.freePageGate.shouldAttach(options.childId)
      const produced = await this.freePage.generate(text, shadow ? undefined : report)
      logger.info('[tutor] animation free-page lane finished', {
        ok: produced.ok,
        artifactId: produced.ok ? produced.artifactId : null,
        llmCalls: produced.llmCalls,
        failReason: produced.ok ? undefined : produced.failReason,
        reason: produced.ok ? undefined : produced.reason,
        shadow,
      })
      if (!produced.ok) {
        return {
          artifactId: '',
          status: 'ABANDONED',
          llmCalls: produced.llmCalls,
          reason: produced.reason,
          failDetail: produced.failDetail,
          failReason: produced.failReason,
        }
      }
      if (shadow) {
        return this.abandon('影子档只记录产物，不出卡', 'UNAVAILABLE', produced.llmCalls)
      }
      return { artifactId: produced.artifactId, status: 'READY', llmCalls: produced.llmCalls }
    } catch (error) {
      logger.warn('[tutor] animation generation failed', error)
      return { artifactId: '', status: 'ABANDONED', llmCalls: 0, failReason: 'UNAVAILABLE' }
    }
  }

  private abandon(reason: string, failReason: TutorAnimationFailReason, llmCalls = 0): AnimationAbandoned {
    return { artifactId: '', status: 'ABANDONED', llmCalls, reason, failReason }
  }
}
