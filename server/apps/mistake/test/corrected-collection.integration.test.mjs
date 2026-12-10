/** 正确题主动收录走真实网关，改判事件不能撤销家长确认的巩固意愿。 */
import { expect, it } from 'vitest'
import { PrismaService } from '../dist/prisma/prisma.module.js'
import { EligibilityService } from '../dist/mistakes/eligibility.service.js'
import { makeAccount, makeChild, seedGradingReport, reportSource, createCollection, waitForCollection, mistakeDb } from './support.mjs'

it('正确题以已订正原因入库，收到正确快照后仍保留', async () => {
  const token = await makeAccount('corrected')
  const childId = await makeChild(token)
  const seed = await seedGradingReport(childId, [{ result: 'CORRECT', question: '12 × 8 = ▢', studentAnswer: '96' }])
  const item = { ...reportSource(seed.reportId, seed.frameIds[0]), collectionReason: 'CORRECTED' }
  const created = await createCollection(token, childId, [item])
  expect(created.status).toBe(201)
  const completed = await waitForCollection(token, childId, created.body.collectionId)
  expect(completed.items[0].status).toBe('COLLECTED')
  const mistakeId = completed.items[0].mistakeId
  const prisma = new PrismaService()
  try {
    const service = new EligibilityService(prisma, { publish: async () => {}, subscribe: async () => {} })
    await service.onOverturned({ childId, reportId: seed.reportId, frameId: seed.frameIds[0], revision: 2 })
    const entry = await mistakeDb.mistakeEntry.findUniqueOrThrow({ where: { id: mistakeId }, include: { sources: true } })
    expect(entry.status).toBe('ACTIVE')
    expect(entry.sources[0].collectionReason).toBe('CORRECTED')
    expect(entry.sources[0].eligibility).toBe('ACTIVE')
    expect(entry.sources[0].currentResult).toBe('CORRECT')
  } finally {
    await prisma.$disconnect()
  }
})
