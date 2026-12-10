/**
 * LibreOffice 转换小服务（S13）：POST /convert?filename=x.docx，body 是文件原始字节，
 * 响应是 application/pdf 二进制。material 服务管线经 OFFICE_URL 调它。
 *
 * 为什么不用 multipart：material 侧已是完整文件 buffer，raw body 直传省掉表单解析；
 * 文件名后缀决定 soffice 的输入格式识别，放 query 传。
 *
 * 并发纪律：soffice 同 profile 并发会互锁，用简单队列串行执行（单家庭量级足够）。
 */
const http = require('node:http')
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

const PORT = Number(process.env.OFFICE_PORT ?? 3110)
const TMP = process.env.OFFICE_TMP ?? '/tmp/office'
const ALLOWED_SUFFIX = new Set(['.doc', '.docx', '.rtf', '.odt'])

// 串行队列：任务可能比请求快，先排队再逐个跑，避免 soffice profile 冲突
const queue = []
let draining = false

function runNext() {
  if (draining || queue.length === 0) return
  draining = true
  const job = queue.shift()
  job(() => {
    draining = false
    runNext()
  })
}

function convertToPdf(buffer, filename) {
  return new Promise((resolve, reject) => {
    const suffix = path.extname(filename).toLowerCase()
    if (!ALLOWED_SUFFIX.has(suffix)) {
      reject(new Error('OFFICE_UNSUPPORTED_FILE_TYPE'))
      return
    }
    fs.mkdirSync(TMP, { recursive: true })
    const workDir = fs.mkdtempSync(path.join(TMP, 'job-'))
    const inputPath = path.join(workDir, `input${suffix}`)
    fs.writeFileSync(inputPath, buffer)

    const soffice = spawn('soffice', [
      '--headless', '--norestore', '--convert-to', 'pdf',
      '--outdir', workDir, inputPath,
    ], { timeout: 90_000 })

    let stderr = ''
    soffice.stderr.on('data', (chunk) => { stderr += String(chunk) })
    soffice.on('error', (error) => {
      fs.rmSync(workDir, { recursive: true, force: true })
      reject(error)
    })
    soffice.on('close', (code) => {
      const pdfPath = path.join(workDir, 'input.pdf')
      if (code !== 0 || !fs.existsSync(pdfPath)) {
        fs.rmSync(workDir, { recursive: true, force: true })
        reject(new Error(`OFFICE_CONVERT_FAILED: ${stderr.slice(0, 200)}`))
        return
      }
      const pdf = fs.readFileSync(pdfPath)
      // 转出的 PDF 读进内存后再清工作目录，回报给调用方
      fs.rmSync(workDir, { recursive: true, force: true })
      resolve(pdf)
    })
  })
}

const server = http.createServer((request, response) => {
  if (request.method === 'GET' && request.url === '/healthz') {
    response.writeHead(200, { 'content-type': 'application/json' })
    response.end('{"ok":true}')
    return
  }
  if (request.method !== 'POST' || !request.url.startsWith('/convert')) {
    response.writeHead(404)
    response.end()
    return
  }
  const filename = new URL(request.url, 'http://localhost').searchParams.get('filename') ?? ''
  const chunks = []
  let size = 0
  request.on('data', (chunk) => {
    size += chunk.length
    // 50MB 上限与上传纪律一致，防止转换服务被超大文件拖死
    if (size > 50 * 1024 * 1024) {
      response.writeHead(413)
      response.end()
      request.destroy()
    } else {
      chunks.push(chunk)
    }
  })
  request.on('end', () => {
    runNext((done) => {
      convertToPdf(Buffer.concat(chunks), filename)
        .then((pdf) => {
          done()
          response.writeHead(200, { 'content-type': 'application/pdf' })
          response.end(pdf)
        })
        .catch((error) => {
          done()
          const message = error instanceof Error ? error.message : 'OFFICE_CONVERT_FAILED'
          const status = message.startsWith('OFFICE_UNSUPPORTED') ? 415 : 500
          response.writeHead(status, { 'content-type': 'application/json' })
          response.end(JSON.stringify({ message, statusCode: status }))
        })
    })
  })
})

server.listen(PORT, () => {
  console.log(`[office] listening on ${PORT}`)
})
