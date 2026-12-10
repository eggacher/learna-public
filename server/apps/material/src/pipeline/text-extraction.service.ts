/**
 * 文件 → 纯文本管线（ADR-0003 录入链路的第一段）：
 * - 数字 PDF 直接抽文本层（pdftotext），零成本零延迟；
 * - 扫描 PDF 转页图（pdftoppm）逐页 OCR；照片直接 OCR；
 * - Word 先经 office 容器转 PDF，再走 PDF 分流；
 * - 纯文本原样通过。文本层「看起来有字但其实是空壳」（扫描件伪装的 PDF）靠
 *   均摊阈值识别：每页均摊字符太少就判定为扫描件，落到 OCR 路径。
 *
 * 中间产物（页图、中间 PDF）只活在临时目录，处理完即删；确认页回看的
 * 始终是用户上传的原图（存储里的原始对象）。
 */
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Inject, Injectable } from '@nestjs/common'
import { promisify } from 'node:util'
import { OCR } from '../ocr/ocr.port'
import type { OcrPort } from '../ocr/ocr.port'

const execFileAsync = promisify(execFile)

/** 文本层有效性阈值：每页均摊字符低于该值视为扫描件（30 字符≈一页版头）。 */
const TEXT_LAYER_MIN_CHARS_PER_PAGE = 30
/** 单份资料页数上限：防整本书把 OCR 配额与耗时打爆（拍板：确认页改不完也没意义）。 */
// 为什么 120：习作指导/范文合集类语文教辅常见 60+ 页（实测四上习作指导 66 页）；
// 文字版 PDF 走文本层抽取，页数只线性影响 LLM 输入 token，deepseek flash 下成本可忽略
export const MAX_PAGES = 120
/** OCR 页间限速（标准版 QPS=2）：500ms 一页的保守节奏。 */
const OCR_PAGE_INTERVAL_MS = 500

export interface TextExtractionInput {
  sourceType: 'PHOTO' | 'PDF' | 'WORD' | 'TEXT'
  /** 文件原始字节 */
  content: Buffer
  /** 原始文件名（office 转换要靠扩展名识别格式） */
  fileName: string
}

export interface TextExtractionResult {
  text: string
  pageCount: number | null
}

@Injectable()
export class TextExtractionService {
  constructor(@Inject(OCR) private readonly ocr: OcrPort) {}

  async extract(input: TextExtractionInput): Promise<TextExtractionResult> {
    switch (input.sourceType) {
      case 'TEXT':
        return { text: input.content.toString('utf8').trim(), pageCount: null }
      case 'PHOTO':
        return { text: await this.recognizeImage(input.content), pageCount: null }
      case 'PDF':
        return this.extractPdf(input.content)
      case 'WORD':
        return this.extractWord(input.content, input.fileName)
    }
  }

  /** PDF：先试文本层，不达标转页图走 OCR。 */
  private async extractPdf(content: Buffer): Promise<TextExtractionResult> {
    const workDir = await mkdtemp(path.join(os.tmpdir(), 'material-pdf-'))
    try {
      const pdfPath = path.join(workDir, 'input.pdf')
      await writeFile(pdfPath, content)
      const pageCount = await this.pdfPageCount(pdfPath)
      if (pageCount > MAX_PAGES) throw new Error('MATERIAL_TOO_MANY_PAGES')

      const { stdout } = await execFileAsync('pdftotext', [pdfPath, '-']).catch(() => ({ stdout: '' }))
      const text = stdout.trim()
      if (text.length >= pageCount * TEXT_LAYER_MIN_CHARS_PER_PAGE) {
        return { text, pageCount }
      }
      // 文本层是空壳：逐页转图 OCR
      const pages = await this.pdfToPageImages(pdfPath, workDir)
      const parts: string[] = []
      for (const page of pages) {
        const image = await readFile(page)
        parts.push(await this.recognizeImage(image))
        await this.paceOcr()
      }
      return { text: parts.join('\n'), pageCount }
    } finally {
      await rm(workDir, { recursive: true, force: true })
    }
  }

  /** Word：office 容器转 PDF 后走 PDF 分流（容器不可用即失败，话术层有对应文案）。 */
  private async extractWord(content: Buffer, fileName: string): Promise<TextExtractionResult> {
    const officeUrl = process.env.OFFICE_URL ?? 'http://localhost:3110'
    let response: Response
    try {
      response = await fetch(`${officeUrl}/convert?filename=${encodeURIComponent(fileName)}`, {
        method: 'POST',
        headers: { 'content-type': 'application/octet-stream' },
        body: new Uint8Array(content),
        signal: AbortSignal.timeout(120_000),
      })
    } catch {
      throw new Error('OFFICE_UNAVAILABLE')
    }
    if (!response.ok) {
      // 415 = 格式不支持（用户能解决的），其余按容器故障处理
      if (response.status === 415) throw new Error('MATERIAL_UNSUPPORTED_FILE_TYPE')
      throw new Error('OFFICE_UNAVAILABLE')
    }
    const pdf = Buffer.from(await response.arrayBuffer())
    return this.extractPdf(pdf)
  }

  /** 照片 OCR：超限先压缩（百度单图 4MB/4096px）。 */
  private async recognizeImage(image: Buffer): Promise<string> {
    const prepared = await this.prepareImage(image)
    return this.ocr.recognize({ image: prepared })
  }

  private async prepareImage(image: Buffer): Promise<Buffer> {
    if (image.byteLength <= 4 * 1024 * 1024) return image
    // 动态 import：sharp 是可选重依赖，TEXT 场景不需要它也能跑
    const { default: sharp } = await import('sharp')
    return sharp(image).resize({ width: 2000, height: 2000, fit: 'inside' }).jpeg({ quality: 80 }).toBuffer()
  }

  private async pdfPageCount(pdfPath: string): Promise<number> {
    const { stdout } = await execFileAsync('pdfinfo', [pdfPath]).catch(() => ({ stdout: '' }))
    const match = /Pages:\s*(\d+)/.exec(stdout)
    const count = match ? Number(match[1]) : 0
    if (count <= 0) throw new Error('MATERIAL_PDF_UNREADABLE')
    return count
  }

  private async pdfToPageImages(pdfPath: string, workDir: string): Promise<string[]> {
    await execFileAsync('pdftoppm', ['-png', '-r', '150', pdfPath, path.join(workDir, 'page')])
    const entries = await readdir(workDir)
    return entries
      .filter((name) => name.startsWith('page') && name.endsWith('.png'))
      .sort()
      .map((name) => path.join(workDir, name))
  }

  /** OCR 限速：页间等待，标准版免费额度 QPS=2。 */
  private paceOcr(): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, OCR_PAGE_INTERVAL_MS))
  }
}
