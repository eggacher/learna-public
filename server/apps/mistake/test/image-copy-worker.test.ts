/** 题目已收录后，题图服务暂时不可用仍能恢复留存。 */
import { describe, expect, it } from 'vitest'
import { ImageCopyWorker } from '../src/mistakes/image-copy-worker.service'

describe('题图留存重试', () => {
  it('第一次取图失败保留任务，服务恢复后保存图片并结束任务', async () => {
    const job = { mistakeId: 'mistake', childId: 'child', reportId: 'report', frameId: 'frame',
      status: 'PENDING', attempts: 0, nextAt: null as Date | null, claimedAt: null as Date | null,
      claimOwner: null as string | null, errorCode: null as string | null }
    const entry = { imageStorageKey: null as string | null }
    const prisma = {
      mistakeImageCopyJob: {
        updateMany: async ({ data }: { data: Record<string, unknown> }) => {
          if (data.attempts) {
            job.attempts += 1
            job.claimOwner = data.claimOwner as string
            job.claimedAt = data.claimedAt as Date
          } else {
            Object.assign(job, data)
          }
          return { count: 1 }
        },
        findUnique: async () => ({ ...job }),
      },
      mistakeEntry: {
        findFirst: async () => ({ ...entry }),
        updateMany: async ({ data }: { data: { imageStorageKey: string } }) => {
          entry.imageStorageKey = data.imageStorageKey
          return { count: 1 }
        },
      },
    }
    let available = false
    const grading = { fetchFrameImage: async () => available ? { content: Buffer.from('image'), contentType: 'image/jpeg' } : null }
    let saved = false
    const storage = { put: async () => { saved = true } }
    const worker = new ImageCopyWorker(prisma as never, grading as never, storage as never)

    await worker.process(job.mistakeId)
    expect(job.status).toBe('PENDING')
    expect(job.errorCode).toBe('MISTAKE_IMAGE_COPY_UNAVAILABLE')
    expect(job.nextAt).toBeInstanceOf(Date)
    expect(entry.imageStorageKey).toBeNull()

    available = true
    await worker.process(job.mistakeId)
    expect(saved).toBe(true)
    expect(job.status).toBe('READY')
    expect(entry.imageStorageKey).toContain('child/mistake')
  })
})
