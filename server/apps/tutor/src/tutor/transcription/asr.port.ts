/**
 * 语音识别端口（拍板 #6：ASR 走后端供应商适配器，客户端拿不到密钥）。
 *
 * 为什么要分 UNAVAILABLE / REJECTED / EMPTY 三类失败：孩子看到的提示完全不同——
 * 供应商挂了要「先打字」，录音没声音要「再说一次」，一句话糊过去等于骗人。
 */
export const ASR_PROVIDER = Symbol('TUTOR_ASR')

export interface AsrInput {
  /** 录音原始字节（服务端存的就是客户端上传的那份） */
  content: Buffer
  contentType: string
  /** 供应商侧用来区分调用方（百度要求 cuid），用 childId 而不是设备指纹 */
  childId: string
}

export interface AsrProvider {
  /** 供应商名，随转写结果落库，出问题时能看出是哪家的识别 */
  readonly name: string
  transcribe(input: AsrInput): Promise<string>
}

export type AsrFailureCode = 'UNAVAILABLE' | 'REJECTED'

export class AsrProviderError extends Error {
  constructor(
    readonly code: AsrFailureCode,
    readonly provider: string,
    message: string,
  ) {
    super(message)
    this.name = 'AsrProviderError'
  }
}
