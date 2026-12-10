/**
 * 学情页的「AI 推断线索」：向错题服务取已经聚合好的结果，原样转给前端。
 *
 * 为什么不在学情这边重算：推断结果只存在错题服务，学情的事件投影里没有它（推断故意不发事件，
 * 免得被当成批改结论扩散）。这里只做取数与失败处理，不改变口径。
 * 上游不可用返回 503，页面按「这块暂时没有」降级，不影响学情页其他区块。
 */
import { Injectable } from '@nestjs/common'
import type { ErrorInferenceClueResponse } from '@learna/contracts'
import { ProblemError } from '@server/http'

const DEFAULT_WINDOW_DAYS = 14

@Injectable()
export class InferredClueService {
  private readonly mistakeUrl =
    process.env.MISTAKE_INTERNAL_URL ?? process.env.MISTAKE_URL ?? 'http://localhost:3004'
  private readonly internalToken = process.env.INTERNAL_TOKEN ?? 'dev-internal-change-me'

  async summarize(childId: string, days = DEFAULT_WINDOW_DAYS): Promise<ErrorInferenceClueResponse> {
    const query = `?childId=${encodeURIComponent(childId)}&days=${days}`
    let response: Response
    try {
      response = await fetch(`${this.mistakeUrl}/internal/mistakes/error-inference-clues${query}`, {
        headers: { 'x-internal-token': this.internalToken },
        signal: AbortSignal.timeout(8_000),
      })
    } catch {
      throw new ProblemError(503, 'INSIGHT_INFERENCE_UNAVAILABLE', '推断线索暂不可用')
    }
    if (!response.ok) {
      throw new ProblemError(503, 'INSIGHT_INFERENCE_UNAVAILABLE', '推断线索暂不可用')
    }
    return (await response.json()) as ErrorInferenceClueResponse
  }
}
