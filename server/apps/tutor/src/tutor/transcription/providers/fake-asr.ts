/**
 * 受控转写替身（缺省）：任何录音都返回同一句话。
 *
 * 为什么不做「按字节编出一句话」的花活：替身的价值是让链路与失败交互可测，
 * 假装能识别只会让人误以为识别质量已验证。真实识别由 baidu-asr 承担。
 */
import type { AsrProvider } from '../asr.port'

export const FAKE_TRANSCRIPTION_TEXT = '这道题我会做，可是第二步不知道怎么写了'

export function createFakeAsr(): AsrProvider {
  return {
    name: 'fake-asr',
    async transcribe() {
      return FAKE_TRANSCRIPTION_TEXT
    },
  }
}
