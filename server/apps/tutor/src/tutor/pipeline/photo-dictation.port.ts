/**
 * 拍照听写词条提取端口（S26）：只做 OCR 性质的「把图上的词条抄出来」。
 * 严格不补词、不改拼写、不猜释义；顺便回答「图上像不像词表」，供只发照片的轮次决定要不要问。
 */
export interface PhotoDictationInput {
  mimeType: string
  base64: string
}

export interface PhotoDictationExtraction {
  /** 图上是不是一页可听写的词表；判不准给 false，宁可少一次入口 */
  looksLikeWordList: boolean
  /** 0–1，低于阈值不问、不出卡；阈值留给实现期按真样本调 */
  confidence: number
  /** 词条原文与图上释义（没有释义就是空串），顺序按图上顺序 */
  words: { word: string; meaning: string }[]
  /**
   * 低置信度/判不准的原因，不给孩子看。适配器不单独打日志：随 LLMCall 的响应原文留痕
   * （purpose=dictation-extract，`node scripts/llm-calls.mjs --service tutor --purpose dictation-extract --full`），之后按真样本调阈值用。
   */
  reason?: string
}

export interface PhotoDictationPort {
  extract(input: PhotoDictationInput): Promise<PhotoDictationExtraction>
}
