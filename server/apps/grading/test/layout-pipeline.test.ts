/** AC-003 真数据库流水线：元素观测随处理图归档，候选分栏不会擅自改成批改题框。 */
import sharp from 'sharp'
import { afterAll, expect, it } from 'vitest'
import { loadEnv } from '@server/http'
import { PrismaService } from '../src/prisma/prisma.module'
import { GradingPipelineService } from '../src/pipeline/pipeline.service'
import { RecheckService } from '../src/frames/recheck.service'
import { parseBaiduCuts } from '../src/pipeline/providers/baidu-cut-response'
import { fakeStages, options } from './pipeline-fixtures'
import { seedReport, claimOf } from './pipeline-seed'
import captured from './fixtures/baidu-two-column-observations.json'

loadEnv()
const database = new PrismaService()
afterAll(async () => {
  await database.$disconnect()
})

it('AC-003 原框批改与私有布局证据绑定同一次处理图，候选八题不冒充已切八题', async () => {
  const seed = await seedReport(database)
  const stages = fakeStages({
    processor: {
      async preprocess({ image }) {
        return { image: await sharp(image).resize(captured.width, captured.height).png().toBuffer(),
          contentType: 'image/png', code: 'test-observations' }
      },
    },
    paperCut: {
      async cut(page) {
        return { cuts: parseBaiduCuts(captured.response, page), warnings: [] }
      },
    },
    options: { ...options, providerTimeoutMs: 1000 },
  })
  const pipeline = new GradingPipelineService(database, seed.storage, stages, stages.options,
    new RecheckService(database, seed.storage, stages, stages.options))
  expect(await pipeline.process(claimOf(seed), { publish: async () => {} })).toBe('COMPLETED')
  const report = await database.gradingReport.findUniqueOrThrow({
    where: { id: seed.reportId }, include: { frames: true },
  })
  expect(report.frames).toHaveLength(2)
  const evidence = await seed.storage.read(`${report.processedStorageKey}.layout.json`)
  expect(JSON.parse(evidence.content.toString())).toMatchObject({
    version: 1, coordinateSpace: 'processed-image-percent', processedStorageKey: report.processedStorageKey,
    audit: { status: 'needs-review', coverage: 'unknown', columns: [{ anchorIds: expect.any(Array) }, { anchorIds: expect.any(Array) }] },
  })
})
