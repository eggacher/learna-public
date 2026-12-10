/**
 * OCR 端口（ADR-0003 拍板：百度通用文字识别标准版）：输入图片字节，输出按阅读序
 * 重排后的纯文本。教辅是印刷体，标准版够用；版面分析（双栏/表格）交给 LLM 抽取兜底。
 */
export const OCR = Symbol('MATERIAL_OCR')

export interface OcrInput {
  /** 图片原始字节（JPEG/PNG），由管线从 PDF 页或用户上传原图转出 */
  image: Buffer
}

export interface OcrPort {
  /** 供应商标识（fake/baidu），落日志便于排障 */
  readonly provider: string
  /** 识别失败抛 MATERIAL_OCR_UNAVAILABLE（供应商故障/限流），由 worker 记 failureCode */
  recognize(input: OcrInput): Promise<string>
}
