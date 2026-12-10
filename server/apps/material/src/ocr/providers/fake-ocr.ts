/**
 * 门禁用确定性 OCR 替身（OCR_PROVIDER=fake）：不调外网。
 * 返回的文本带可断言的固定内容，供「图 → 文本 → 抽取」链路测试走通。
 */
import type { OcrInput, OcrPort } from '../ocr.port'

export function createFakeOcr(): OcrPort {
  return {
    provider: 'fake',
    async recognize(_input: OcrInput): Promise<string> {
      return [
        '# Unit 1 Where do people live?',
        '重点单词',
        'city: 城市',
        'country: 国家',
        '重点短语',
        'live in: 居住在',
        '核心语法',
        '一般现在时表示经常发生的动作。',
      ].join('\n')
    },
  }
}
