/**
 * 拍照听写提取替身（S26）：门禁与本地开发不联网。
 *
 * 约定的词表照片：图片字节里带 `S26-WORDLIST-PHOTO` 标记（测试把 PNG 与这串 ASCII 拼在一起上传）。
 * 其他照片一律「不像词表」——宁可少一次入口，也不拿一道数学题问孩子要不要听写。
 */
import type { PhotoDictationExtraction, PhotoDictationInput, PhotoDictationPort } from '../photo-dictation.port'

const WORDLIST_MARKER = 'S26-WORDLIST-PHOTO'

export function createFakePhotoDictation(): PhotoDictationPort {
  return {
    async extract(input: PhotoDictationInput): Promise<PhotoDictationExtraction> {
      const bytes = Buffer.from(input.base64, 'base64')
      if (!bytes.includes(WORDLIST_MARKER)) {
        return { looksLikeWordList: false, confidence: 0.2, words: [], reason: 'FAKE_NOT_WORDLIST' }
      }
      return {
        looksLikeWordList: true,
        confidence: 0.95,
        words: [
          { word: 'apple', meaning: '苹果' },
          { word: 'banana', meaning: '香蕉' },
          { word: 'cherry', meaning: '樱桃' },
        ],
      }
    },
  }
}

/** 测试用：在 1×1 PNG 后面拼上词表标记，得到一张替身认得出的「词表照片」。 */
export const FAKE_WORDLIST_MARKER = WORDLIST_MARKER
