/**
 * 动画产物仓（S18 拍板 #10/#12）：指纹内容寻址 + 状态机 + OSS 落盘的唯一入口。
 *
 * 状态机：GENERATING → READY（过验证）/ ABANDONED（超预算或验证不过）。
 * 同指纹并发只允许一份在途：fresh 的 GENERATING 直接让后到者等（不重烧预算），
 * 停滞超过 TTL 视为持有者已死，允许重新认领。
 * sceneScript 是权威数据，OSS 上的 HTML 只是渲染快照——换引擎可全量重渲染。
 */
import { Inject, Injectable } from '@nestjs/common'
import { newId } from '@server/http'
import type { SceneScript } from '@learna/contracts'
import { Prisma, type AnimationArtifact } from '../generated/client'
import { PrismaService } from '../prisma/prisma.module'
import { renderSceneHtml } from './engine-shell'
import { hasRenderableAutoFigure } from './renderable'
import { STORAGE, type StoragePort } from '../storage/storage.port'

/** GENERATING 视为停滞的时长：超过即可被重新认领（worker 崩溃恢复语义与 S8 对齐）。 */
const GENERATING_TTL_MS = 5 * 60_000

export type ArtifactClaim =
  | { kind: 'READY'; artifact: AnimationArtifact }
  | { kind: 'IN_FLIGHT'; artifact: AnimationArtifact }
  | { kind: 'CLAIMED'; artifact: AnimationArtifact }

/** 产物种类（S23 定稿）：scene 缺省，旧数据全部视作场景脚本；free-page 是模型页面的权威源文。 */
export type ArtifactKind = 'scene' | 'free-page'

/** 自由页检查报告（S23 卡）：每项检查的结果、越界记录、调用数、耗时、token。 */
export interface FreePageCheckReport {
  checks: { name: string; pass: boolean; detail?: string }[]
  /** 越界只记录不拦出卡（用户拍板）；离线复核结果也写在这里。 */
  outOfBounds: { stage: number; what: string }[]
  llmCalls: number
  durationMs: number
  /** 写页面那次的 token 用量；替身或没拿到 usage 时记 null（契约允许 null）。 */
  tokens: { prompt: number; completion: number } | null
}

/** 自由页就绪时入库的页面信息：源文是权威数据，快照 HTML 由渲染方（可信外壳）传入。 */
export interface FreePageReadyPage {
  source: string
  title: string
  stageCount: number
  promptVersion: string
  modelVersion: string
  checkReport: FreePageCheckReport
}

export const ARTIFACT_STORE = Symbol('TUTOR_ARTIFACT_STORE')

/** 编排器依赖的产物仓窄接口：正式实现走 Prisma+OSS，单测换内存替身。 */
export interface ArtifactStorePort {
  claimOrCreate(fingerprint: string, model: string, kind?: ArtifactKind): Promise<ArtifactClaim>
  markReady(artifactId: string, fingerprint: string, script: SceneScript, modelVersion: string): Promise<AnimationArtifact>
  /** 自由页就绪：源文入库 + 快照 HTML 上传。与场景道不同，仓库不渲染——外壳渲染归自由页道自己（步 5）。 */
  markReadyFreePage(artifactId: string, fingerprint: string, snapshotHtml: string, page: FreePageReadyPage): Promise<AnimationArtifact>
  markAbandoned(artifactId: string, issues: string[]): Promise<void>
  findReadyById(artifactId: string): Promise<AnimationArtifact | null>
  /** 按指纹找已就绪的产物；没有或没就绪返回 null（调用方据此在花模型调用之前就命中缓存） */
  findReadyByFingerprint(fingerprint: string): Promise<AnimationArtifact | null>
  signedUrl(artifact: AnimationArtifact, ttlSec: number): Promise<string | null>
}

@Injectable()
export class ArtifactStore implements ArtifactStorePort {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(STORAGE) private readonly storage: StoragePort,
  ) {}

  /** 按指纹取产物或认领生成权；认领失败（他人在途）返回 IN_FLIGHT，调用方直接放弃本轮。 */
  async claimOrCreate(fingerprint: string, model: string, kind: ArtifactKind = 'scene'): Promise<ArtifactClaim> {
    const existing = await this.prisma.animationArtifact.findUnique({ where: { fingerprint } })
    if (existing) {
      if (existing.status === 'READY') {
        if (existing.model !== 'auto' || hasRenderableAutoFigure(existing.sceneScript)) {
          return { kind: 'READY', artifact: existing }
        }
        // 旧版错误地缓存了空画布；原子重认领防止多个请求同时重生成。
        const reopened = await this.prisma.animationArtifact.updateMany({
          where: { artifactId: existing.artifactId, status: 'READY' },
          data: { status: 'GENERATING', sceneScript: Prisma.DbNull, ossKey: null, verifyIssues: Prisma.DbNull },
        })
        if (reopened.count === 0) {
          return { kind: 'IN_FLIGHT', artifact: existing }
        }
        const artifact = await this.prisma.animationArtifact.findUniqueOrThrow({ where: { artifactId: existing.artifactId } })
        return { kind: 'CLAIMED', artifact }
      }
      const stalled =
        existing.status === 'ABANDONED' ||
        existing.status === 'GENERATING' && Date.now() - existing.updatedAt.getTime() > GENERATING_TTL_MS
      if (!stalled) return { kind: 'IN_FLIGHT', artifact: existing }
      // ABANDONED 允许重试（模型/引擎可能已升级）；停滞的 GENERATING 等价于死锁，一并重开。
      const reopened = await this.prisma.animationArtifact.update({
        where: { artifactId: existing.artifactId },
        data: {
          status: 'GENERATING', model, sceneScript: Prisma.DbNull, ossKey: null, verifyIssues: Prisma.DbNull,
          pageSource: null, pageMeta: Prisma.DbNull, checkReport: Prisma.DbNull,
        },
      })
      return { kind: 'CLAIMED', artifact: reopened }
    }
    const created = await this.prisma.animationArtifact.create({
      data: { artifactId: newArtifactId(), fingerprint, model, status: 'GENERATING', kind },
    })
    return { kind: 'CLAIMED', artifact: created }
  }

  /** 过验证后落 READY：脚本入库 + 渲染 HTML 上传 OSS（内容寻址键，天然不可变）。 */
  async markReady(artifactId: string, fingerprint: string, script: SceneScript, modelVersion: string): Promise<AnimationArtifact> {
    const ossKey = `animation/${fingerprint}.html`
    const html = renderSceneHtml(script)
    await this.storage.putReplace(ossKey, Buffer.from(html, 'utf8'), 'text/html')
    return this.prisma.animationArtifact.update({
      where: { artifactId },
      data: {
        status: 'READY',
        sceneScript: script as unknown as Prisma.InputJsonValue,
        ossKey,
        verifyIssues: Prisma.DbNull,
        modelVersion,
      },
    })
  }

  /** 验证不过/预算耗尽：落 ABANDONED 与可读理由（排障与回炉统计用）。 */
  async markAbandoned(artifactId: string, issues: string[]): Promise<void> {
    await this.prisma.animationArtifact.update({
      where: { artifactId },
      data: { status: 'ABANDONED', verifyIssues: issues as unknown as Prisma.InputJsonValue },
    })
  }

  /** 自由页就绪：源文入库（权威数据）+ 快照上传 OSS（与场景道同一把内容寻址键）。 */
  async markReadyFreePage(artifactId: string, fingerprint: string, snapshotHtml: string, page: FreePageReadyPage): Promise<AnimationArtifact> {
    const ossKey = `animation/${fingerprint}.html`
    await this.storage.putReplace(ossKey, Buffer.from(snapshotHtml, 'utf8'), 'text/html')
    return this.prisma.animationArtifact.update({
      where: { artifactId },
      data: {
        status: 'READY',
        pageSource: page.source,
        pageMeta: { title: page.title, stageCount: page.stageCount, promptVersion: page.promptVersion } as unknown as Prisma.InputJsonValue,
        checkReport: page.checkReport as unknown as Prisma.InputJsonValue,
        ossKey,
        verifyIssues: Prisma.DbNull,
        modelVersion: page.modelVersion,
      },
    })
  }

  /** 消息视图组装用：animationRef → READY 产物（签名 URL 由调用方按 TTL 现签）。 */
  async findReadyById(artifactId: string): Promise<AnimationArtifact | null> {
    const artifact = await this.prisma.animationArtifact.findUnique({ where: { artifactId } })
    if (!artifact || artifact.status !== 'READY') return null
    // 历史消息可能仍引用旧版空画布，不再向客户端签发这类卡片。
    if (artifact.model === 'auto' && !hasRenderableAutoFigure(artifact.sceneScript)) return null
    return artifact
  }

  async findReadyByFingerprint(fingerprint: string): Promise<AnimationArtifact | null> {
    const artifact = await this.prisma.animationArtifact.findUnique({ where: { fingerprint } })
    if (!artifact || artifact.status !== 'READY') return null
    return artifact
  }

  /** 就绪轻提示（C 步用）：给 worker 回写 animationRef 后的前端轮询锚点。 */
  async signedUrl(artifact: AnimationArtifact, ttlSec: number): Promise<string | null> {
    if (!artifact.ossKey) return null
    return this.storage.signedUrl(artifact.ossKey, ttlSec)
  }
}

/** 产物 ID 沿用全仓 ULID 约定（对外标识统一 newId）。 */
function newArtifactId(): string {
  return newId()
}
