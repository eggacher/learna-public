/**
 * ASR 提供方装配：ASR_PROVIDER=fake（缺省）| baidu。
 *
 * 缺省 fake 与 MISTAKE_CLASSIFIER 同纪律：门禁与本地开发不联网、不花钱；
 * 选 baidu 却没配密钥时**直接报错启动失败**，不要静默退回 fake——
 * 那会让人以为线上在真识别，实际一直在返回同一句话。
 */
import type { AsrProvider } from './asr.port'
import { createBaiduAsr } from './providers/baidu-asr'
import { createFakeAsr } from './providers/fake-asr'

export function createAsrFromEnv(): AsrProvider {
  const provider = (process.env.ASR_PROVIDER ?? 'fake').toLowerCase()
  if (provider === 'fake') return createFakeAsr()
  if (provider === 'baidu') {
    // 优先使用通用环境变量 ASR_API_KEY / ASR_SECRET_KEY，向下兼容 BAIDU_ASR_* 与 BAIDU_OCR_*
    const apiKey =
      process.env.ASR_API_KEY ??
      process.env.BAIDU_ASR_API_KEY ??
      process.env.BAIDU_OCR_API_KEY
    const secretKey =
      process.env.ASR_SECRET_KEY ??
      process.env.BAIDU_ASR_SECRET_KEY ??
      process.env.BAIDU_OCR_SECRET_KEY
    if (!apiKey || !secretKey) {
      throw new Error('ASR_PROVIDER=baidu 但缺少 ASR_API_KEY / ASR_SECRET_KEY（或 BAIDU_ASR_*）')
    }
    return createBaiduAsr({ apiKey, secretKey })
  }
  throw new Error(`未知的 ASR_PROVIDER：${provider}（只支持 fake / baidu）`)
}
