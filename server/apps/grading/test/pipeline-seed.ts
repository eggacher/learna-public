/** 流水线测试造数：直接在库里建「处理中」报告，绕开 HTTP 层。 */
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '../src/generated/client/index.js'
import { createMemoryStorage, type MemoryStorage } from './memory-storage'
import { PNG_BYTES } from './pipeline-fixtures'

export interface Seeded {
  childId: string
  imageId: string
  reportId: string
  storage: MemoryStorage
}

export interface SeedOptions {
  subject?: string
  claimedBy?: string | null
  /** 领取时间；传 null 表示从未被领取。 */
  claimedAt?: Date | null
  attemptNo?: number
}

const rid = (prefix: string): string => `${prefix}_${randomUUID().replaceAll('-', '').slice(0, 20)}`

export async function seedReport(db: PrismaClient, options: SeedOptions = {}): Promise<Seeded> {
  const childId = `01M659SHSFHST4Z3W4VRSMV${Math.floor(Math.random() * 900 + 100)}`
  const imageId = rid('img')
  const reportId = rid('rep')
  const storage = createMemoryStorage()
  const imageKey = `images/${childId}/${imageId}.png`
  await storage.put(imageKey, PNG_BYTES, 'image/png')
  await db.gradingImage.create({
    data: {
      id: imageId,
      childId,
      storageKey: imageKey,
      contentType: 'image/png',
      byteSize: PNG_BYTES.length,
      width: 640,
      height: 860,
    },
  })
  const attemptNo = options.attemptNo ?? 1
  await db.gradingReport.create({
    data: {
      id: reportId,
      childId,
      imageId,
      subject: options.subject ?? 'MATH',
      status: 'PROCESSING',
      claimOwner: options.claimedBy === undefined ? 'worker-a' : options.claimedBy,
      claimedAt: options.claimedAt === undefined ? new Date() : options.claimedAt,
      attemptCount: attemptNo,
    },
  })
  // attemptNo=0 表示「还没被领取过」，此时不该有执行记录；领取测试靠这个区分。
  if (attemptNo >= 1) {
    await db.gradingAttempt.create({
      data: { id: rid('att'), reportId, childId, attemptNo, stage: 'PREPROCESS', status: 'RUNNING' },
    })
  }
  return { childId, imageId, reportId, storage }
}

export const claimOf = (seed: Seeded, owner = 'worker-a', attemptNo = 1) => ({
  reportId: seed.reportId,
  childId: seed.childId,
  owner,
  attemptNo,
})

export const clip = {
  png: PNG_BYTES,
}
