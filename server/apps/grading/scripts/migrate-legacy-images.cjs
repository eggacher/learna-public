/** 一次性历史图片迁移：先复制并逐字节校验，再以可串行化事务切换全部数据库引用；不删除本地文件。 */
const { createHash } = require('node:crypto')
const { stat } = require('node:fs/promises')
const path = require('node:path')

const sources = [
  { model: 'gradingImage', field: 'storageKey' },
  { model: 'gradingReport', field: 'processedStorageKey' },
  { model: 'gradingGpuPreview', field: 'processedStorageKey' },
]

async function snapshotReferences(prisma) {
  const references = []
  for (const { model, field } of sources) {
    const rows = await prisma[model].findMany({ select: { id: true, [field]: true } })
    for (const row of rows) {
      const key = row[field]
      if (typeof key === 'string' && !key.startsWith('oss/')) {
        references.push({ model, field, id: row.id, key })
      }
    }
  }
  return references.sort((a, b) => `${a.model}:${a.id}`.localeCompare(`${b.model}:${b.id}`))
}

function digest(content) {
  return createHash('sha256').update(content).digest('hex')
}

async function migrateLegacyImages({ prisma, local, oss, rootDir, assertSafeKey, execute }) {
  const processing = await prisma.gradingReport.count({ where: { status: 'PROCESSING' } })
  if (processing !== 0) {
    throw new Error('存在正在处理的报告，请等完成后重试')
  }
  const references = await snapshotReferences(prisma)
  const keys = [...new Set(references.map((reference) => reference.key))]
  const objects = []
  for (const key of keys) {
    assertSafeKey(key)
    const original = await local.read(key)
    objects.push({ key, ...original })
    // 侧车与处理图同生命周期；存在时一起迁移，不能因为只扫数据库引用而丢失。
    for (const suffix of ['.layout.json', '.plan.json']) {
      const sidecarKey = `${key}${suffix}`
      assertSafeKey(sidecarKey)
      try {
        await stat(path.join(rootDir, sidecarKey))
      } catch (error) {
        if (error && error.code === 'ENOENT') {
          continue
        }
        throw error
      }
      objects.push({ key: sidecarKey, ...(await local.read(sidecarKey)) })
    }
  }
  const summary = { references: references.length, objects: objects.length, bytes: objects.reduce((sum, object) => sum + object.content.length, 0) }
  if (!execute) {
    return { ...summary, switched: false }
  }

  for (const object of objects) {
    const targetKey = `oss/${object.key}`
    try {
      await oss.put(targetKey, object.content, object.contentType)
    } catch (error) {
      // 允许上一次复制中断后继续，但绝不覆盖已有对象；下面仍须逐字节验证。
      if (!error || error.code !== 'FileAlreadyExists') {
        throw error
      }
    }
    const copied = await oss.read(targetKey)
    if (copied.content.length !== object.content.length || digest(copied.content) !== digest(object.content) || copied.contentType !== object.contentType) {
      throw new Error('OSS 对象校验失败，未切换数据库')
    }
  }

  await prisma.$transaction(async (transaction) => {
    if (await transaction.gradingReport.count({ where: { status: 'PROCESSING' } }) !== 0) {
      throw new Error('复制期间出现处理中的报告，未切换数据库')
    }
    const current = await snapshotReferences(transaction)
    if (JSON.stringify(current) !== JSON.stringify(references)) {
      throw new Error('复制期间图片引用发生变化，未切换数据库')
    }
    for (const reference of references) {
      const updated = await transaction[reference.model].updateMany({
        where: { id: reference.id, [reference.field]: reference.key },
        data: { [reference.field]: `oss/${reference.key}` },
      })
      if (updated.count !== 1) {
        throw new Error('图片引用并发变化，未切换数据库')
      }
    }
  }, { isolationLevel: 'Serializable', timeout: 60000 })
  return { ...summary, switched: true }
}

async function main() {
  const mode = process.argv[2]
  if (mode !== '--inspect' && mode !== '--migrate') {
    throw new Error('用法：node migrate-legacy-images.cjs --inspect|--migrate')
  }
  const { PrismaClient } = require('./dist/generated/client')
  const { createLocalDiskStorage } = require('./dist/storage/local-disk-storage')
  const { createOssStorage } = require('./dist/storage/oss-storage')
  const { assertSafeKey } = require('./dist/storage/storage.port')
  const prisma = new PrismaClient()
  const rootDir = path.resolve(process.env.GRADING_STORAGE_DIR ?? '.data/grading')
  const local = createLocalDiskStorage({ rootDir, publicBaseUrl: process.env.GATEWAY_PUBLIC_URL ?? 'http://localhost:3000', secret: process.env.GRADING_FILE_SECRET ?? process.env.INTERNAL_TOKEN ?? 'dev-internal-change-me' })
  const oss = createOssStorage({ region: process.env.OSS_REGION, bucket: process.env.OSS_BUCKET, accessKeyId: process.env.OSS_ACCESS_KEY_ID, accessKeySecret: process.env.OSS_ACCESS_KEY_SECRET })
  try {
    const result = await migrateLegacyImages({ prisma, local, oss, rootDir, assertSafeKey, execute: mode === '--migrate' })
    console.log(JSON.stringify(result))
  } finally {
    await prisma.$disconnect()
  }
}

if (require.main === module || (require.main === undefined && process.argv[1] === '-')) {
  main().catch((error) => {
    // 不打印 SDK 错误对象：其中可能包含签名地址或凭据。
    console.error('迁移未完成：', error.code ?? error.message)
    process.exitCode = 1
  })
}

module.exports = { migrateLegacyImages }
