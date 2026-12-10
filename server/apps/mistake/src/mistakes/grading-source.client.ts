/**
 * 批改上下文防腐层（DDD §2.4 下游服从上游）：错题服务只通过内部只读接口
 * 读取题框最新版本与资格，不直读 grading 库、不跨 schema 查表。
 *
 * 用途有两层：收录前确认来源仍可收录；提交前二次核对，缩小与申诉/调框的并发窗口。
 * 注意这仍是最终一致 —— 查询与本地提交之间没有原子事务。
 */
import { Injectable } from '@nestjs/common'
import { ProblemError } from '@server/http'

export interface GradingFrameSnapshot {
  reportId: string
  frameId: string
  childId: string
  subject: string | null
  result: string
  appealStatus: string
  revision: number
  question: string
  studentAnswer: string
  explanation: string
  errorReason: string | null
  knowledgePointName: string | null
  /** 逐小题分段；老报告或单小题为 null */
  explanationItems: ExplanationItemSnapshot[] | null
  /** 小题间依附关系；null 视同 SHARED（整框收录） */
  itemRelation: 'INDEPENDENT' | 'SHARED' | null
  /** 服务端计算的入库资格，错题服务据此判 REJECTED，不接受客户端自报 */
  canCollect: boolean
  /** 处理图上的归一化题框，用于把题图裁出来留档 */
  bbox: { x: number; y: number; width: number; height: number }
}

export interface ExplanationItemSnapshot {
  label: string
  /** 该小题自己的题干；独立小题拆收时独立成题，老数据可能缺 */
  question?: string
  studentLine: string
  verdict: 'CORRECT' | 'WRONG' | 'UNDETERMINED'
  detail: string
}

/** 批改侧裁图每次都要从 OSS 拉原图，产线实测单次 13s 上下；15s 超时会把慢的那几张判成「题图不可用」。 */
const FRAME_IMAGE_TIMEOUT_MS = 45_000

@Injectable()
export class GradingSourceClient {
  private readonly baseUrl = process.env.GRADING_INTERNAL_URL ?? 'http://localhost:3003'

  async fetchFrame(
    childId: string,
    reportId: string,
    frameId: string,
    traceId: string,
  ): Promise<GradingFrameSnapshot | null> {
    const url = `${this.baseUrl}/internal/children/${encodeURIComponent(childId)}/grading-frames/${encodeURIComponent(reportId)}/${encodeURIComponent(frameId)}`
    let response: Response
    try {
      response = await fetch(url, {
        headers: {
          'x-internal-token': process.env.INTERNAL_TOKEN ?? 'dev-internal-change-me',
          'x-trace-id': traceId,
        },
        signal: AbortSignal.timeout(10_000),
      })
    } catch {
      // 上游不可用不能当成「来源不存在」：否则会误判 REJECTED 并给用户错误提示。
      throw new ProblemError(502, 'MISTAKE_SOURCE_UNAVAILABLE', '批改服务暂不可用，请稍后重试')
    }
    if (response.status === 404) return null
    if (!response.ok) {
      throw new ProblemError(502, 'MISTAKE_SOURCE_UNAVAILABLE', '批改服务暂不可用，请稍后重试')
    }
    return (await response.json()) as GradingFrameSnapshot
  }

  /** 取原图字节用于留档；跨服务只读，不直读对方磁盘。 */
  async fetchFrameImage(
    childId: string,
    reportId: string,
    frameId: string,
    traceId: string,
    options?: { requireCrop: boolean },
  ): Promise<{ content: Buffer; contentType: string } | null> {
    const query = options?.requireCrop ? '?requireCrop=1' : ''
    const url = `${this.baseUrl}/internal/children/${encodeURIComponent(childId)}/grading-frames/${encodeURIComponent(reportId)}/${encodeURIComponent(frameId)}/image${query}`
    let response: Response
    try {
      response = await fetch(url, {
        headers: {
          'x-internal-token': process.env.INTERNAL_TOKEN ?? 'dev-internal-change-me',
          'x-trace-id': traceId,
        },
        signal: AbortSignal.timeout(FRAME_IMAGE_TIMEOUT_MS),
      })
    } catch {
      return null
    }
    if (!response.ok) return null
    const arrayBuffer = await response.arrayBuffer()
    return {
      content: Buffer.from(arrayBuffer),
      contentType: response.headers.get('content-type') ?? 'image/jpeg',
    }
  }
}
