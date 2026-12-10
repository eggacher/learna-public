/** 隔离复用已完成报告的题框，比较视觉判题策略；显式运行才调用真实模型。 */
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { performance } from 'node:perf_hooks'

const require = createRequire(import.meta.url)
const { PrismaClient } = require('../src/generated/client/index.js')
const { runGrading } = require('../dist/pipeline/pipeline-stages.js')
const { pipelineOptionsFromEnv } = require('../dist/pipeline/config.js')
const { providerContext } = require('../dist/pipeline/provider-context.js')
const { createVisionGrader } = require('../dist/pipeline/providers/vision-llm.provider.js')
const { cropFrame } = require('../dist/pipeline/image-crop.js')
const { cropQuestionRegions } = require('../dist/pipeline/segmentation/crop-regions.js')
const { sniffImageSize } = require('../dist/grading/image-validation.js')

const [manifestPath, outputPath] = process.argv.slice(2)
if (!manifestPath || !outputPath || process.env.ALLOW_REAL_GRADING_EXPERIMENT !== 'yes') {
  throw new Error('需显式设置 ALLOW_REAL_GRADING_EXPERIMENT=yes，并提供样本清单与结果文件路径')
}
if (!process.env.VISION_API_KEY || !process.env.VISION_BASE_URL || !process.env.VISION_MODEL) {
  throw new Error('缺少视觉模型配置')
}
const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
if (!Array.isArray(manifest.reportIds) || manifest.reportIds.length === 0 ||
    !manifest.reportIds.every((id) => typeof id === 'string' && /^[0-9A-HJKMNP-TV-Z]{26}$/.test(id))) {
  throw new Error('样本清单 reportIds 必须是非空 ULID 数组')
}
const repeats = manifest.repeats ?? 1
if (!Number.isInteger(repeats) || repeats < 1 || repeats > 5) {
  throw new Error('repeats 必须为 1–5')
}
const options = pipelineOptionsFromEnv()
const grader = createVisionGrader({
  apiKey: process.env.VISION_API_KEY,
  baseUrl: process.env.VISION_BASE_URL,
  model: process.env.VISION_MODEL,
  timeoutMs: options.providerTimeoutMs,
  extraParams: JSON.parse(process.env.VISION_EXTRA_PARAMS || '{}'),
})
const dependencies = { grader, options }
const strategies = [
  { name: 'baseline', batchSize: 4, concurrency: 1 },
  { name: 'A', batchSize: 4, concurrency: 2 },
  { name: 'B', batchSize: 6, concurrency: 2 },
  { name: 'C', batchSize: null, concurrency: 1 },
]
const selectedNames = manifest.strategies ?? strategies.map((strategy) => strategy.name)
if (!Array.isArray(selectedNames) || selectedNames.length === 0 ||
    new Set(selectedNames).size !== selectedNames.length ||
    !selectedNames.every((name) => strategies.some((strategy) => strategy.name === name))) {
  throw new Error('strategies 必须是非空、不重复的已知策略名称数组')
}
const selectedStrategies = strategies.filter((strategy) => selectedNames.includes(strategy.name))
const sha256 = (value) => createHash('sha256').update(value).digest('hex')
const database = new PrismaClient()
const summary = { model: process.env.VISION_MODEL, repeats, samples: [] }
const originalLog = console.log
let currentEvents = null
console.log = (...args) => {
  if (currentEvents && ['[grading-provider]', '[grading-usage]', '[grading-coverage]', '[grading-timing]'].includes(args[0])) {
    try { currentEvents.push({ kind: args[0], ...JSON.parse(args[1]) }) } catch { /* 不记录不可解析的日志原文。 */ }
  }
}
try {
  for (const reportId of manifest.reportIds) {
    const report = await database.gradingReport.findUnique({
      where: { id: reportId },
      select: {
        status: true, subject: true, processedStorageKey: true,
        frames: { orderBy: { frameIndex: 'asc' }, select: {
          id: true, bboxX: true, bboxY: true, bboxWidth: true, bboxHeight: true, contentRegions: true,
        } },
      },
    })
    if (!report || report.status !== 'COMPLETED' || !report.processedStorageKey || !report.subject || !report.frames.length) {
      throw new Error(`样本 ${reportId} 不是有学科和题框的完成报告`)
    }
    const storageRoot = resolve('server/apps/grading/.data/grading')
    const pagePath = resolve(storageRoot, report.processedStorageKey)
    if (!pagePath.startsWith(`${storageRoot}/`)) throw new Error('处理图路径越界')
    const image = await readFile(pagePath)
    const imageSize = sniffImageSize(image)
    if (!imageSize) throw new Error('处理图格式无法识别')
    const page = { image, contentType: imageSize.contentType }
    const frames = await Promise.all(report.frames.map(async (frame) => {
      const box = { x: frame.bboxX, y: frame.bboxY, width: frame.bboxWidth, height: frame.bboxHeight }
      const crop = frame.contentRegions
        ? await cropQuestionRegions(page.image, frame.contentRegions)
        : await cropFrame(page.image, box)
      if (!crop) throw new Error('题图裁剪失败')
      return { frameId: frame.id, crop }
    }))
    const sample = {
      reportId, subject: report.subject, pageSha256: sha256(page.image),
      frameCount: frames.length, cropSha256: frames.map((frame) => sha256(frame.crop.image)), runs: [],
    }
    summary.samples.push(sample)
    for (let repetition = 0; repetition < repeats; repetition += 1) {
      const shift = repetition % selectedStrategies.length
      const order = [...selectedStrategies.slice(shift), ...selectedStrategies.slice(0, shift)]
      for (const strategy of order) {
        // 已验证一次最多 12 张题图；更高图片数的供应商限制尚未核实，不盲目发送整页实验。
        if (strategy.name === 'C' && frames.length > 12) {
          sample.runs.push({ strategy: strategy.name, repetition: repetition + 1, skipped: '图片数限制待核实' })
          await writeFile(outputPath, JSON.stringify(summary, null, 2), { mode: 0o600 })
          originalLog(`${reportId} C 跳过：图片数限制待核实`)
          continue
        }
        const size = strategy.batchSize ?? frames.length
        const batches = []
        for (let index = 0; index < frames.length; index += size) batches.push(frames.slice(index, index + size))
        const events = []
        const results = new Array(batches.length)
        let nextBatch = 0
        let firstBatchMs = null
        const startedAt = performance.now()
        currentEvents = events
        let failure = null
        try {
          await Promise.all(Array.from({ length: Math.min(strategy.concurrency, batches.length) }, async () => {
            while (nextBatch < batches.length && !failure) {
              const index = nextBatch++
              const input = { subject: report.subject, frames: batches[index], page }
              try {
                const result = await providerContext.run({ reportId, attemptNo: repetition + 1, batchIndex: String(index + 1) },
                  () => runGrading(dependencies, input, size))
                results[index] = result
                if (firstBatchMs === null) firstBatchMs = Math.round(performance.now() - startedAt)
              } catch (error) {
                failure = { name: error?.name ?? 'Error', kind: error?.kind ?? null }
              }
            }
          }))
        } finally {
          currentEvents = null
        }
        const returned = results.flatMap((batch) => batch?.frames ?? [])
        sample.runs.push({
          strategy: strategy.name, repetition: repetition + 1, elapsedMs: Math.round(performance.now() - startedAt),
          firstBatchMs, batchCount: batches.length, failure,
          results: returned.map((frame) => ({ frameId: frame.result.frameId, result: frame.result.result, rechecked: frame.rechecked })),
          events,
        })
        await writeFile(outputPath, JSON.stringify(summary, null, 2), { mode: 0o600 })
        originalLog(`${reportId} ${strategy.name} 第${repetition + 1}轮：${sample.runs.at(-1).elapsedMs}ms，${failure ? '失败' : `返回 ${returned.length} 帧`}`)
      }
    }
  }
} finally {
  console.log = originalLog
  await database.$disconnect()
}
