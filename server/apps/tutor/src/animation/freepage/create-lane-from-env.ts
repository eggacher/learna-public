/**
 * 环境开关 → 自由页道的装配（沿通用道的规矩，但多出四档放量与白名单）。
 *
 * TUTOR_FREE_PAGE_ANIMATION：off（缺省，整条道关闭）/ shadow（只记不发）/ allowlist（白名单）/ all。
 * 用真实模型要再设 TUTOR_FREE_PAGE_MODEL（模型名）；没设走受控替身（门禁栈），替身自带脚本化 runner。
 * 配了真实模型就自起 playwright runner：浏览器来源三种（TUTOR_FREE_PAGE_BROWSER 环境变量 →
 * Playwright 自带 → 系统 Chromium），找不到就不装配——起不了浏览器判不过（拍板 #4）。
 * 并发与超时上限：TUTOR_FREE_PAGE_BROWSER_CONCURRENCY（缺省 2）、TUTOR_FREE_PAGE_RUN_TIMEOUT_MS（缺省 20000）。
 */
import type { ArtifactStorePort } from '../artifact-store'
import { createFakeFreePageLane } from './fake-lane'
import { createFreePageAsk } from './prompts'
import { createPlaywrightRunner, resolveBrowserExecutable } from './browser'
import { adaptArtifactStore, createFreePageLane, FREE_PAGE_LANE, type FreePageLanePort, type FreePageRunner } from './freepage-lane'

export type FreePageMode = 'off' | 'shadow' | 'allowlist' | 'all'

export const FREE_PAGE_MODES: readonly FreePageMode[] = ['off', 'shadow', 'allowlist', 'all']

/** 四档放量开关；没设或设了不认识的名字一律 off（关着比误开安全）。 */
export function parseFreePageMode(raw: string | undefined): FreePageMode {
  return FREE_PAGE_MODES.includes(raw as FreePageMode) ? (raw as FreePageMode) : 'off'
}

/** allowlist 档的账号 ID 列表；逗号、分号（全半角）或空格分隔，与通用道的分隔规则一致。 */
export function parseFreePageAllowlist(raw: string | undefined): string[] {
  return (raw ?? '').split(/[,，;；\s]+/).map((item) => item.trim()).filter(Boolean)
}

/** 每条消息问一次的放量闸门：这道题、这个孩子，自由页道跑不跑、跑完给不给孩子看。 */
export interface FreePageGate {
  readonly mode: FreePageMode
  /** 跑不跑（花不花模型调用）：shadow 全跑；allowlist 名单内跑；all 全跑。 */
  shouldRun(childId: string): boolean
  /** 结果关联不关联消息：allowlist/all 关联；shadow 只落产物，孩子侧与 off 档逐项一致。 */
  shouldAttach(childId: string): boolean
}

/** 放量闸门端口（模块装配，进程启动那刻定格）。 */
export const FREE_PAGE_GATE = Symbol('TUTOR_FREE_PAGE_GATE')

/**
 * 四档开关 → 闸门：off（缺省）返回 null，整条道关闭、管线行为不变。
 * allowlist 名单含 `*` 时全部命中——门禁栈与集成测试用（childId 随机不可预知），生产用具体账号。
 */
export function createFreePageGateFromEnv(env: NodeJS.ProcessEnv = process.env): FreePageGate | null {
  const mode = parseFreePageMode(env.TUTOR_FREE_PAGE_ANIMATION)
  if (mode === 'off') {
    return null
  }
  const allowlist = parseFreePageAllowlist(env.TUTOR_FREE_PAGE_ALLOWLIST)
  const inAllowlist = (childId: string) => allowlist.includes('*') || allowlist.includes(childId)
  return {
    mode,
    shouldRun: (childId) => mode === 'shadow' || mode === 'all' || (mode === 'allowlist' && inAllowlist(childId)),
    shouldAttach: (childId) => mode === 'all' || (mode === 'allowlist' && inAllowlist(childId)),
  }
}

/** 替身失败旋钮的环境开关：设了之后，题面包含这个关键词的题由替身直接放弃（集成造「自由页道也做不成」用）。 */
export function resolveFakeFailKeyword(env: NodeJS.ProcessEnv): string {
  return (env.TUTOR_FREE_PAGE_FAKE_FAIL ?? '').trim()
}

/**
 * 替身道的关键词失败包装：只替身道用（真实道不包）。题面含关键词直接放弃、不花调用不落产物行，
 * 让门禁栈在同一个进程里同时能演「好路径出卡」和「自由页道也做不成」，不用重启栈切旋钮。
 */
function withFakeFailKeyword(inner: FreePageLanePort, keyword: string): FreePageLanePort {
  if (!keyword) {
    return inner
  }
  return {
    generate: async (problemText, conversation, reportProgress) => {
      if (problemText.includes(keyword)) {
        return { ok: false, llmCalls: 0, reason: `题面含「${keyword}」，替身按旋钮演一道做不成的题`, failReason: 'NOT_SUPPORTED' }
      }
      return inner.generate(problemText, conversation, reportProgress)
    },
  }
}

/** 自由页道用哪个真实模型；没有就是替身。 */
export function resolveFreePageModel(env: NodeJS.ProcessEnv): string | null {
  return env.TUTOR_FREE_PAGE_MODEL?.trim() || null
}

/**
 * 浏览器可执行路径：环境变量优先，其次 Playwright 自带，最后系统常见路径；都没有返回 null。
 * 只探测文件存在性，启动失败在 runner 首用时才抛错。
 */
export function resolveFreePageBrowser(env: NodeJS.ProcessEnv): string | null {
  return resolveBrowserExecutable(env)
}

/** 并发与超时上限；设了不认识的值（非正数）落回缺省。 */
export function resolveFreePageBrowserLimits(env: NodeJS.ProcessEnv): { concurrency: number; runTimeoutMs: number } {
  const concurrency = Number(env.TUTOR_FREE_PAGE_BROWSER_CONCURRENCY)
  const runTimeoutMs = Number(env.TUTOR_FREE_PAGE_RUN_TIMEOUT_MS)
  return {
    concurrency: Number.isFinite(concurrency) && concurrency >= 1 ? Math.floor(concurrency) : 2,
    runTimeoutMs: Number.isFinite(runTimeoutMs) && runTimeoutMs >= 1000 ? runTimeoutMs : 20_000,
  }
}

/**
 * 道开关开着才装配（off 返回 null）；没配模型走替身（自带 runner）。
 * browserRunner 传了就用传入的（测试注入；显式 null = 明确没浏览器，不装配）；不传就自动找浏览器起真实
 * runner，找不到宁可不装配——起不了浏览器判不过（拍板 #4）。
 */
export function createFreePageLaneFromEnv(
  env: NodeJS.ProcessEnv,
  artifacts: ArtifactStorePort,
  browserRunner?: FreePageRunner | null,
): FreePageLanePort | null {
  const mode = parseFreePageMode(env.TUTOR_FREE_PAGE_ANIMATION)
  if (mode === 'off') {
    return null
  }
  const store = adaptArtifactStore(artifacts)
  const model = resolveFreePageModel(env)
  if (!model) {
    return withFakeFailKeyword(createFakeFreePageLane(store), resolveFakeFailKeyword(env))
  }
  const runner = browserRunner !== undefined ? browserRunner : resolveRealRunner(env)
  if (!runner) {
    return null
  }
  return createFreePageLane(createFreePageAsk(model), store, runner, model)
}

/** 真实 runner：浏览器找得到就起 playwright（适配成道里的函数形状），找不到返回 null（调用方宁可不装配）。 */
function resolveRealRunner(env: NodeJS.ProcessEnv): FreePageRunner | null {
  const executable = resolveBrowserExecutable(env)
  if (!executable) {
    return null
  }
  const limits = resolveFreePageBrowserLimits(env)
  const runner = createPlaywrightRunner(executable, { concurrency: limits.concurrency, runTimeoutMs: limits.runTimeoutMs })
  return (html: string) => runner.run(html)
}
