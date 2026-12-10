/**
 * 产物仓自由页部分的单测（S23 步 2）：真实 ArtifactStore 类 + 内存 Prisma/存储替身。
 * 覆盖：认领状态机（新指纹/复用/在途/停滞重开/放弃重开）、就绪落库、查询、旧数据缺省 kind=scene。
 */
import { describe, expect, it } from 'vitest'
import { Prisma } from '../src/generated/client'
import type { AnimationArtifact } from '../src/generated/client'
import { ArtifactStore, type FreePageReadyPage } from '../src/animation/artifact-store'
import type { StoragePort } from '../src/storage/storage.port'

/** 内存 AnimationArtifact 行：字段与表对齐（含步 2 新增四列）。 */
type ArtifactRow = AnimationArtifact

/** 内存 Prisma 替身：只实现 ArtifactStore 用到的那几个调用，语义对齐 Prisma。 */
class MemoryPrisma {
  readonly rows = new Map<string, ArtifactRow>()

  private byFingerprint(fingerprint: string): ArtifactRow | null {
    return this.rows.get(fingerprint) ?? null
  }

  get animationArtifact() {
    const table = this
    return {
      async findUnique({ where }: { where: { fingerprint: string; artifactId?: string } }): Promise<ArtifactRow | null> {
        if (where.artifactId !== undefined) {
          for (const row of table.rows.values()) {
            if (row.artifactId === where.artifactId) return row
          }
          return null
        }
        return table.byFingerprint(where.fingerprint)
      },
      async findUniqueOrThrow({ where }: { where: { artifactId: string } }): Promise<ArtifactRow> {
        for (const row of table.rows.values()) {
          if (row.artifactId === where.artifactId) return row
        }
        throw new Error('NOT_FOUND')
      },
      async create({ data }: { data: Record<string, unknown> }): Promise<ArtifactRow> {
        const row = {
          artifactId: String(data.artifactId),
          fingerprint: String(data.fingerprint),
          model: String(data.model),
          status: String(data.status ?? 'GENERATING'),
          sceneScript: null,
          ossKey: null,
          verifyIssues: null,
          modelVersion: null,
          kind: String(data.kind ?? 'scene'),
          pageSource: null,
          pageMeta: null,
          checkReport: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        } as ArtifactRow
        table.rows.set(row.fingerprint, row)
        return row
      },
      async update({ where, data }: { where: { artifactId: string }; data: Record<string, unknown> }): Promise<ArtifactRow> {
        for (const row of table.rows.values()) {
          if (row.artifactId !== where.artifactId) continue
          return table.applyData(row, data)
        }
        throw new Error('NOT_FOUND')
      },
      async updateMany({ where, data }: { where: { artifactId: string; status: string }; data: Record<string, unknown> }): Promise<{ count: number }> {
        let count = 0
        for (const row of table.rows.values()) {
          if (row.artifactId === where.artifactId && row.status === where.status) {
            table.applyData(row, data)
            count++
          }
        }
        return { count }
      },
    }
  }

  /** Prisma 语义：DbNull/写入 null 一律落 null；Date 原样。 */
  private applyData(row: ArtifactRow, data: Record<string, unknown>): ArtifactRow {
    for (const [key, value] of Object.entries(data)) {
      ;(row as Record<string, unknown>)[key] = value === Prisma.DbNull ? null : value
    }
    return row
  }
}

/** 内存存储替身：记录 putReplace 的内容，供快照断言。 */
class MemoryStorage implements StoragePort {
  readonly objects = new Map<string, { content: Buffer; contentType: string }>()

  async put(key: string, content: Buffer, contentType: string): Promise<void> {
    this.objects.set(key, { content, contentType })
  }

  async putReplace(key: string, content: Buffer, contentType: string): Promise<void> {
    return this.put(key, content, contentType)
  }

  async read(key: string): Promise<{ content: Buffer; contentType: string }> {
    const found = this.objects.get(key)
    if (!found) throw new Error('STORAGE_NOT_FOUND')
    return found
  }

  signedUrl(key: string): string {
    return `https://storage.test/signed/${key}`
  }

  verify(): boolean {
    return true
  }
}

function freePageReport(): FreePageReadyPage['checkReport'] {
  return {
    checks: [
      { name: 'no-external-links', pass: true },
      { name: 'stage-interface', pass: true },
    ],
    outOfBounds: [],
    llmCalls: 2,
    durationMs: 48_000,
    tokens: { prompt: 1200, completion: 3600 },
  }
}

function freePagePage(overrides: Partial<FreePageReadyPage> = {}): FreePageReadyPage {
  return {
    source: '<html>模型页面源文</html>',
    title: '圆柱体积公式的由来',
    stageCount: 4,
    promptVersion: 'gen2-v1',
    modelVersion: 'deepseek-v4-1-flash-261017@gen2-v1',
    checkReport: freePageReport(),
    ...overrides,
  }
}

function makeStore() {
  const prisma = new MemoryPrisma()
  const storage = new MemoryStorage()
  const store = new ArtifactStore(prisma as unknown as ConstructorParameters<typeof ArtifactStore>[0], storage)
  return { prisma, storage, store }
}

describe('S23 步 2 自由页产物仓', () => {
  it('自由页认领 > 新指纹 CLAIMED，kind=free-page', async () => {
    const { store } = makeStore()
    const claim = await store.claimOrCreate('fp-free-1', 'free-page', 'free-page')
    expect(claim.kind).toBe('CLAIMED')
    expect(claim.artifact.kind).toBe('free-page')
    expect(claim.artifact.status).toBe('GENERATING')
  })

  it('自由页认领 > 同指纹 READY 直接复用，不再生成', async () => {
    const { store } = makeStore()
    const first = await store.claimOrCreate('fp-free-2', 'free-page', 'free-page')
    await store.markReadyFreePage(first.artifact.artifactId, 'fp-free-2', '<html>快照</html>', freePagePage())
    const again = await store.claimOrCreate('fp-free-2', 'free-page', 'free-page')
    expect(again.kind).toBe('READY')
    expect(again.artifact.pageSource).toBe('<html>模型页面源文</html>')
  })

  it('自由页认领 > 他人在途（新鲜 GENERATING）返回 IN_FLIGHT', async () => {
    const { store } = makeStore()
    await store.claimOrCreate('fp-free-3', 'free-page', 'free-page')
    const second = await store.claimOrCreate('fp-free-3', 'free-page', 'free-page')
    expect(second.kind).toBe('IN_FLIGHT')
  })

  it('自由页认领 > 停滞 GENERATING 过 TTL 重开并清自由页字段', async () => {
    const { store } = makeStore()
    const first = await store.claimOrCreate('fp-free-4', 'free-page', 'free-page')
    // 手工把行改旧：模拟持有者已死，且上一轮已写过部分自由页字段
    const row = first.artifact
    row.updatedAt = new Date(Date.now() - 6 * 60_000)
    row.pageSource = '上一轮的残留源文'
    const reopened = await store.claimOrCreate('fp-free-4', 'free-page', 'free-page')
    expect(reopened.kind).toBe('CLAIMED')
    expect(reopened.artifact.artifactId).toBe(row.artifactId)
    expect(reopened.artifact.pageSource).toBeNull()
    expect(reopened.artifact.pageMeta).toBeNull()
    expect(reopened.artifact.checkReport).toBeNull()
  })

  it('自由页认领 > ABANDONED 允许重试（重开 CLAIMED）', async () => {
    const { prisma, store } = makeStore()
    const first = await store.claimOrCreate('fp-free-5', 'free-page', 'free-page')
    await store.markAbandoned(first.artifact.artifactId, ['静态检查不过'])
    const row = await prisma.animationArtifact.findUnique({ where: { fingerprint: 'fp-free-5' } })
    expect(row?.status).toBe('ABANDONED')
    const retried = await store.claimOrCreate('fp-free-5', 'free-page', 'free-page')
    expect(retried.kind).toBe('CLAIMED')
    expect(retried.artifact.status).toBe('GENERATING')
  })

  it('自由页就绪 > 源文/元信息/检查报告落库，快照上传同一内容寻址键', async () => {
    const { storage, store } = makeStore()
    const claim = await store.claimOrCreate('fp-free-6', 'free-page', 'free-page')
    const page = freePagePage({ title: '长方形面积', stageCount: 5 })
    const ready = await store.markReadyFreePage(claim.artifact.artifactId, 'fp-free-6', '<html>外壳快照</html>', page)
    expect(ready.status).toBe('READY')
    expect(ready.kind).toBe('free-page')
    expect(ready.pageSource).toBe(page.source)
    expect(ready.pageMeta).toEqual({ title: '长方形面积', stageCount: 5, promptVersion: 'gen2-v1' })
    expect(ready.modelVersion).toBe(page.modelVersion)
    expect(ready.checkReport).toEqual(freePageReport())
    const snapshot = await storage.read('animation/fp-free-6.html')
    expect(snapshot.content.toString('utf8')).toBe('<html>外壳快照</html>')
    expect(snapshot.contentType).toBe('text/html')
  })

  it('自由页查询 > findReadyByFingerprint 命中就绪自由页，未就绪返回 null', async () => {
    const { store } = makeStore()
    expect(await store.findReadyByFingerprint('fp-free-7')).toBeNull()
    const claim = await store.claimOrCreate('fp-free-7', 'free-page', 'free-page')
    expect(await store.findReadyByFingerprint('fp-free-7')).toBeNull()
    await store.markReadyFreePage(claim.artifact.artifactId, 'fp-free-7', '<html>快照</html>', freePagePage())
    const ready = await store.findReadyByFingerprint('fp-free-7')
    expect(ready?.status).toBe('READY')
    expect(ready?.kind).toBe('free-page')
  })

  it('自由页查询 > findReadyById 对自由页放行（不被 auto 空画布护栏拦截）', async () => {
    const { store } = makeStore()
    const claim = await store.claimOrCreate('fp-free-8', 'free-page', 'free-page')
    await store.markReadyFreePage(claim.artifact.artifactId, 'fp-free-8', '<html>快照</html>', freePagePage())
    const found = await store.findReadyById(claim.artifact.artifactId)
    expect(found?.artifactId).toBe(claim.artifact.artifactId)
  })

  it('旧数据不受影响 > 缺省 kind=scene，场景 markReady 不写自由页字段', async () => {
    const { store } = makeStore()
    // 不传 kind（模拟旧调用方/旧行为）：落 scene，自由页字段保持空
    const claim = await store.claimOrCreate('fp-scene-1', 'chicken-rabbit')
    expect(claim.artifact.kind).toBe('scene')
    const ready = await store.markReady(claim.artifact.artifactId, 'fp-scene-1', {
      version: 1,
      meta: { model: 'chicken-rabbit', title: '鸡兔同笼', problemText: '题面', stages: [] },
      params: {},
      figures: [],
      interactions: [],
      stages: [],
    }, 'chicken-rabbit-v1')
    expect(ready.status).toBe('READY')
    expect(ready.pageSource).toBeNull()
    expect(ready.pageMeta).toBeNull()
    expect(ready.checkReport).toBeNull()
  })
})
