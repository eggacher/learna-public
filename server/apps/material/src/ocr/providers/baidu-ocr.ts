/**
 * 百度通用文字识别（标准版）适配器。契约要点：
 * - token 与 S8 语音同门：OAuth client_credentials 换 access_token，缓存到过期前 5 分钟；
 * - 接口 `POST https://aip.baidubce.com/rest/2.0/ocr/v1/general_basic?access_token=...`，
 *   body 是 **x-www-form-urlencoded**，image 字段放 base64（不带 data: 前缀）；
 * - 单图上限 4MB / 最长边 4096px，调用方（管线）负责压页；
 * - 标准版不带坐标，words_result 只有行文本；阅读序问题（双栏/拼版）由 LLM 抽取兜底；
 * - error_code 存在即失败：17/19（限额）与供应商故障统一抛 MATERIAL_OCR_UNAVAILABLE，
 *   让 worker 走重领重试，而不是把「限额」伪装成「没文字」。
 */
import type { OcrInput, OcrPort } from '../ocr.port'

const OAUTH_URL = 'https://aip.baidubce.com/oauth/2.0/token'
const OCR_URL = 'https://aip.baidubce.com/rest/2.0/ocr/v1/general_basic'
const TIMEOUT_MS = 30_000
/** 标准版免费额度 QPS=2：页与页之间由管线限速，这里只防自身重试打爆。 */
const TOKEN_REFRESH_MARGIN_MS = 5 * 60_000

export interface BaiduOcrOptions {
  apiKey: string
  secretKey: string
  timeoutMs?: number
}

interface BaiduOcrResponse {
  words_result?: { words: string }[]
  error_code?: number
  error_msg?: string
}

export function createBaiduOcr(options: BaiduOcrOptions): OcrPort {
  const timeoutMs = options.timeoutMs ?? TIMEOUT_MS
  let cache: { token: string; expiresAt: number } | null = null

  const accessToken = async (): Promise<string> => {
    if (cache && cache.expiresAt > Date.now()) return cache.token
    const url = `${OAUTH_URL}?grant_type=client_credentials&client_id=${encodeURIComponent(options.apiKey)}&client_secret=${encodeURIComponent(options.secretKey)}`
    let response: Response
    try {
      response = await fetch(url, { method: 'POST', signal: AbortSignal.timeout(timeoutMs) })
    } catch {
      throw new Error('MATERIAL_OCR_UNAVAILABLE')
    }
    const body = (await response.json().catch(() => null)) as { access_token?: string; expires_in?: number } | null
    if (!response.ok || !body?.access_token) throw new Error('MATERIAL_OCR_UNAVAILABLE')
    cache = {
      token: body.access_token,
      // expires_in 是秒（30 天）；提前 5 分钟刷新，避免临界过期
      expiresAt: Date.now() + (body.expires_in ?? 2592000) * 1000 - TOKEN_REFRESH_MARGIN_MS,
    }
    return cache.token
  }

  return {
    provider: 'baidu',
    async recognize(input: OcrInput): Promise<string> {
      const token = await accessToken()
      // form 编码的 base64 直接放 image 字段；百度不收 JSON（与语音识别相反，别混用）
      const form = new URLSearchParams()
      form.set('image', input.image.toString('base64'))
      let response: Response
      try {
        response = await fetch(`${OCR_URL}?access_token=${encodeURIComponent(token)}`, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: form.toString(),
          signal: AbortSignal.timeout(timeoutMs),
        })
      } catch {
        throw new Error('MATERIAL_OCR_UNAVAILABLE')
      }
      const body = (await response.json().catch(() => null)) as BaiduOcrResponse | null
      if (!response.ok || body?.error_code || !body?.words_result) {
        throw new Error(`MATERIAL_OCR_UNAVAILABLE: ${body?.error_msg ?? `HTTP ${response.status}`}`)
      }
      // 标准版逐行返回；空行过滤后按返回序拼接（百度已是阅读序）
      return body.words_result.map((row) => row.words).filter((line) => line.trim() !== '').join('\n')
    },
  }
}
