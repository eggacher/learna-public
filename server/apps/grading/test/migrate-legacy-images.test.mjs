/** 历史图迁移：复制校验、共享引用、幂等重试及并发变化均不允许误切库。 */
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import migration from '../scripts/migrate-legacy-images.cjs'

const directories = []
afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

function makeDatabase(initial) {
  let data = structuredClone(initial)
  function models(target) {
    return Object.fromEntries(Object.entries(target).map(([name, rows]) => [name, {
      async findMany() { return structuredClone(rows) },
      async count() { return rows.filter((row) => row.status === 'PROCESSING').length },
      async updateMany({ where, data: changes }) {
        const row = rows.find((item) => Object.entries(where).every(([key, value]) => item[key] === value))
        if (!row) return { count: 0 }
        Object.assign(row, changes)
        return { count: 1 }
      },
    }]))
  }
  return {
    get gradingImage() { return models(data).gradingImage },
    get gradingReport() { return models(data).gradingReport },
    get gradingGpuPreview() { return models(data).gradingGpuPreview },
    get data() { return data },
    async $transaction(callback) {
      const copy = structuredClone(data)
      const result = await callback(models(copy))
      data = copy
      return result
    },
  }
}

function storage() {
  const files = new Map()
  return {
    files,
    async read(key) {
      if (!files.has(key)) throw new Error('STORAGE_NOT_FOUND')
      return files.get(key)
    },
    async put(key, content, contentType) {
      if (files.has(key)) {
        const error = new Error('已存在')
        error.code = 'FileAlreadyExists'
        throw error
      }
      files.set(key, { content: Buffer.from(content), contentType })
    },
  }
}

async function setup() {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), 'learna-migrate-'))
  directories.push(rootDir)
  const prisma = makeDatabase({
    gradingImage: [{ id: 'image', storageKey: 'images/c/a.jpg' }],
    gradingReport: [{ id: 'report', processedStorageKey: 'processed/c/b.png', status: 'COMPLETED' }],
    gradingGpuPreview: [{ id: 'preview', processedStorageKey: 'processed/c/b.png' }],
  })
  const local = storage()
  await local.put('images/c/a.jpg', Buffer.from('original'), 'image/jpeg')
  await local.put('processed/c/b.png', Buffer.from('processed'), 'image/png')
  return { prisma, local, oss: storage(), rootDir, assertSafeKey: () => {} }
}

describe('历史图迁移', () => {
  it('检查模式只盘点，共享处理图只复制一次', async () => {
    const options = await setup()
    const result = await migration.migrateLegacyImages({ ...options, execute: false })
    expect(result).toMatchObject({ references: 3, objects: 2, switched: false })
    expect(options.oss.files.size).toBe(0)
    expect(options.prisma.data.gradingReport[0].processedStorageKey).toBe('processed/c/b.png')
  })

  it('全部校验通过后，同事务切换原图、报告和预览引用；再次执行幂等', async () => {
    const options = await setup()
    await migration.migrateLegacyImages({ ...options, execute: true })
    expect(options.prisma.data.gradingImage[0].storageKey).toBe('oss/images/c/a.jpg')
    expect(options.prisma.data.gradingReport[0].processedStorageKey).toBe('oss/processed/c/b.png')
    expect(options.prisma.data.gradingGpuPreview[0].processedStorageKey).toBe('oss/processed/c/b.png')
    expect(options.local.files.size).toBe(2)
    expect((await migration.migrateLegacyImages({ ...options, execute: true })).references).toBe(0)
  })

  it('目标同名对象内容不一致时拒绝切换，绝不覆盖', async () => {
    const options = await setup()
    await options.oss.put('oss/images/c/a.jpg', Buffer.from('wrong'), 'image/jpeg')
    await expect(migration.migrateLegacyImages({ ...options, execute: true })).rejects.toThrow('OSS 对象校验失败')
    expect(options.prisma.data.gradingImage[0].storageKey).toBe('images/c/a.jpg')
  })

  it('存在处理中报告时不复制也不切换', async () => {
    const options = await setup()
    options.prisma.data.gradingReport[0].status = 'PROCESSING'
    await expect(migration.migrateLegacyImages({ ...options, execute: true })).rejects.toThrow('存在正在处理的报告')
    expect(options.oss.files.size).toBe(0)
  })

  it('复制期间引用变化时事务中止，不改其他引用', async () => {
    const options = await setup()
    const originalPut = options.oss.put
    options.oss.put = async (...arguments_) => {
      await originalPut(...arguments_)
      options.prisma.data.gradingReport[0].processedStorageKey = 'processed/c/concurrent.png'
    }
    await expect(migration.migrateLegacyImages({ ...options, execute: true })).rejects.toThrow('图片引用发生变化')
    expect(options.prisma.data.gradingImage[0].storageKey).toBe('images/c/a.jpg')
    expect(options.prisma.data.gradingGpuPreview[0].processedStorageKey).toBe('processed/c/b.png')
  })
})
