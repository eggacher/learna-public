/**
 * OCR 装配：按 OCR_PROVIDER 选实现（fake | baidu，缺省 fake）。
 * 开关在服务进程启动那一刻定格，改 .env 需重启（D 纪律）。
 */
import { Module } from '@nestjs/common'
import { OCR } from './ocr.port'
import { createFakeOcr } from './providers/fake-ocr'
import { createBaiduOcr } from './providers/baidu-ocr'

export function createOcrPort() {
  if ((process.env.OCR_PROVIDER ?? 'fake') === 'baidu') {
    const apiKey = process.env.BAIDU_OCR_API_KEY
    const secretKey = process.env.BAIDU_OCR_SECRET_KEY
    if (!apiKey || !secretKey) throw new Error('MATERIAL_OCR_NOT_CONFIGURED')
    return createBaiduOcr({ apiKey, secretKey })
  }
  return createFakeOcr()
}

@Module({
  providers: [{ provide: OCR, useFactory: createOcrPort }],
  exports: [OCR],
})
export class OcrModule {}
