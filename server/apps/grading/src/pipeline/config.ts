/**
 * 流水线可调参数：全部给默认值并从环境可覆盖，方便按打样结果调整，
 * 不在代码里散落魔法数字。
 *
 * 注意：`lowConfidenceThreshold` 与各项超时的**最终数值应由 P 的打样实测确定**；
 * 打样未关闭前这里只是「起步值」，不能当成已经验证过的调优结论。
 */
export interface PipelineOptions {
  /** 低于该置信度触发带题图复核一次。 */
  lowConfidenceThreshold: number
  /** 单次供应商调用超时。 */
  providerTimeoutMs: number
  /**
   * 超时/不可用时的总尝试次数（含首次）。1 表示不重试。
   *
   * 为什么默认 1：供应商偶尔会挂死，每多一次尝试就多一个完整超时的等待
   * （60 秒 × N），而用户侧只看得到「处理中」。挂死时快速失败、给出可重试的失败码，
   * 重试的主动权交给用户，比让人干等三分钟更好。
   */
  maxAttempts: number
  /** 重试间隔基数，按次数线性退避。 */
  retryDelayMs: number
  /** 领取超时：超过后认为原进程已挂，可被重新领取。 */
  claimTtlMs: number
  /** 单次轮询的一部分：空队列时的等待。 */
  pollIntervalMs: number
  /**
   * 并发处理的报告数（并行循环数）。
   *
   * 为什么需要 >1：单条报告卡在供应商超时上时（最长 60 秒），串行处理会让后面
   * 排队的报告一起等。多个循环各自原子领取，互不阻塞。
   *
   * 为什么默认 2 而不是更高：百度 OCR 有 QPS 配额，实测 3 并发立刻回
   * `Open api qps request limit reached`（2026-10-30，同一账号 3 份同时提交）。
   * 再往上必须先在适配器层加限流，不能只调这个数。
   */
  concurrency: number
  /**
   * 同一份作业内判题批次的并行度（与上面的报告级并发是两层，互不替代）。
   *
   * 为什么默认 3：单份大作业的判题批此前串行排队，产线实测 12 题 3 批串行累加
   * 65 秒，是大页批改慢的主因（S16）。2026-11-18 回放实测方舟 3 并发无限流
   * （8 题 3 批全并行判题 13.6s，无 429/rate limit），从保守的 2 放开到 3；
   * 换供应商前先回放验证限流表现再调。
   */
  batchParallelism: number
  /**
   * 整页图进判题请求前的长边上限（像素）：整页图只给模型当定位上下文，
   * 超限降采样转 JPEG，题图裁图不受影响（S16）。设大值即等效关闭瘦身。
   */
  pageImageMaxEdge: number
}

function num(value: string | undefined, fallback: number): number {
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

export function pipelineOptionsFromEnv(env: NodeJS.ProcessEnv = process.env): PipelineOptions {
  return {
    // 0.7 起步（S4 卡拍板的起点值，等待打样校准）。
    lowConfidenceThreshold: num(env.GRADING_LOW_CONFIDENCE, 0.7),
    providerTimeoutMs: num(env.GRADING_PROVIDER_TIMEOUT_MS, 20_000),
    maxAttempts: num(env.GRADING_MAX_ATTEMPTS, 1),
    retryDelayMs: num(env.GRADING_RETRY_DELAY_MS, 500),
    claimTtlMs: num(env.GRADING_CLAIM_TTL_MS, 120_000),
    pollIntervalMs: num(env.GRADING_POLL_INTERVAL_MS, 2_000),
    concurrency: num(env.GRADING_CONCURRENCY, 2),
    // 并行度按整数处理：小数配错（如 1.5）向下取整，配 0/负数退回默认。
    batchParallelism: Math.max(1, Math.floor(num(env.GRADING_BATCH_PARALLELISM, 3))),
    pageImageMaxEdge: num(env.GRADING_PAGE_IMAGE_MAX_EDGE, 2_000),
  }
}
