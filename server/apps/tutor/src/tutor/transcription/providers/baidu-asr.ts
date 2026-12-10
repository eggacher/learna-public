/**
 * 百度短语音识别适配器（C 步首选家，理由见 docs/research/S8-ASR供应商选型调研.md）。
 *
 * 契约要点（已用真实录音实测接通）：
 * - 接口 `POST https://vop.baidu.com/server_api`，**必须 JSON body**（format/rate/channel/cuid/token/speech/len）——
 *   同一参数用 form 表单（x-www-form-urlencoded）提交百度会报 err_no=3300「json read error」，别改回去；
 * - `speech` 是 base64 音频，`len` 是**原始字节数**（不是 base64 长度）；
 * - 音频容器 m4a 实测可识别（不必转 pcm/wav）；成功 `err_no === 0`，文本在 `result[0]`；
 * - 采样率必须与录音一致：本片前端按 16 kHz 单声道录音（`rate=16000`）。
 *
 * token 缓存到过期前 5 分钟再换：有效期 30 天，按次换会放大登录调用。
 */
import { AsrProviderError, type AsrInput, type AsrProvider } from '../asr.port'

const OAUTH_URL = 'https://aip.baidubce.com/oauth/2.0/token'
const ASR_URL = 'https://vop.baidu.com/server_api'
/** 短语音识别一次上限 60 秒；前端按住说话远短于此，超时只作防御。 */
const TIMEOUT_MS = 20_000
/** 16 kHz 单声道：与前端录音参数一致，不一致会把语音识别成一串噪声。 */
const SAMPLE_RATE = 16_000

export interface BaiduAsrOptions {
  apiKey: string
  secretKey: string
  timeoutMs?: number
}

export function createBaiduAsr(options: BaiduAsrOptions): AsrProvider {
  const timeoutMs = options.timeoutMs ?? TIMEOUT_MS
  let cache: { token: string; expiresAt: number } | null = null

  async function accessToken(): Promise<string> {
    if (cache && cache.expiresAt > Date.now()) return cache.token
    const url = `${OAUTH_URL}?grant_type=client_credentials&client_id=${encodeURIComponent(options.apiKey)}&client_secret=${encodeURIComponent(options.secretKey)}`
    const response = await fetchWithTimeout(url, { method: 'POST' }, timeoutMs, 'baidu-asr-token')
    const body = (await safeJson(response)) as { access_token?: string; expires_in?: number; error_description?: string } | null
    if (!response.ok || !body?.access_token) {
      throw new AsrProviderError(
        response.status >= 500 ? 'UNAVAILABLE' : 'REJECTED',
        'baidu',
        `取 token 失败：${body?.error_description ?? response.status}`,
      )
    }
    cache = {
      token: body.access_token,
      expiresAt: Date.now() + Math.max(60, (body.expires_in ?? 2_592_000) - 300) * 1000,
    }
    return cache.token
  }

  return {
    name: 'baidu-asr',
    async transcribe(input: AsrInput): Promise<string> {
      const token = await accessToken()
      const payload = {
        format: formatOf(input.contentType),
        rate: SAMPLE_RATE,
        channel: 1,
        cuid: input.childId,
        token,
        speech: input.content.toString('base64'),
        len: input.content.length,
      }
      const response = await fetchWithTimeout(
        ASR_URL,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(payload),
        },
        timeoutMs,
        'baidu-asr',
      )
      const body = (await safeJson(response)) as { err_no?: number; err_msg?: string; result?: string[] } | null
      if (!response.ok || !body) {
        throw new AsrProviderError(response.status >= 500 ? 'UNAVAILABLE' : 'REJECTED', 'baidu', `HTTP ${response.status}`)
      }
      if (body.err_no !== 0) {
        const errNo = body.err_no ?? -1
        // 3301 = 音频里没有可识别的语音（太短/静音/噪声）：返回空串，上层报「没听清」，不算故障；
        // 3303/3304/3305 是服务端繁忙或限流：按「暂时用不了」处理（503），孩子先打字，稍后再说。
        if (errNo === 3301) return ''
        const providerDown = [3303, 3304, 3305].includes(errNo)
        throw new AsrProviderError(
          providerDown ? 'UNAVAILABLE' : 'REJECTED',
          'baidu',
          `err_no=${body.err_no} ${body.err_msg ?? ''}`.trim(),
        )
      }
      return body.result?.[0]?.trim() ?? ''
    },
  }
}

/** 百度按扩展名判格式：m4a 走 m4a，其余按容器名传，认不出就按 m4a 试。 */
function formatOf(contentType: string): string {
  if (contentType.includes('wav')) return 'wav'
  if (contentType.includes('mpeg')) return 'm4a'
  if (contentType.includes('ogg')) return 'm4a'
  return 'm4a'
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number, provider: string): Promise<Response> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetch(url, { ...init, signal: controller.signal })
  } catch (error) {
    // 超时与连接失败对孩子是同一件事：这会儿识别用不了，先打字
    throw new AsrProviderError('UNAVAILABLE', provider, error instanceof Error ? error.message : '网络错误')
  } finally {
    clearTimeout(timer)
  }
}

async function safeJson(response: Response): Promise<unknown> {
  try {
    return await response.json()
  } catch {
    return null
  }
}
