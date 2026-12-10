/**
 * 自由页道开关装配的单元测试（S23 步 3）：四档开关解析、白名单、模型与替身选择。
 */
import { describe, expect, it } from 'vitest'
import { existsSync } from 'node:fs'
import { parseFreePageMode, parseFreePageAllowlist, resolveFreePageModel, resolveFreePageBrowser, createFreePageLaneFromEnv, createFreePageGateFromEnv } from './create-lane-from-env'
import { freePageFingerprint } from './freepage-lane'
import { FAKE_PROBLEM_TEXT } from './fake-lane'
import type { ArtifactStorePort } from '../artifact-store'

describe('自由页道的环境开关', () => {
  it('AC-S23 四档开关：off 缺省，不认识的名字也当 off（关着比误开安全）', () => {
    expect(parseFreePageMode(undefined)).toBe('off')
    expect(parseFreePageMode('')).toBe('off')
    expect(parseFreePageMode('yes')).toBe('off')
    expect(parseFreePageMode('shadow')).toBe('shadow')
    expect(parseFreePageMode('allowlist')).toBe('allowlist')
    expect(parseFreePageMode('all')).toBe('all')
  })

  it('AC-S23 白名单按逗号、分号或空格分隔，去空', () => {
    expect(parseFreePageAllowlist('01A, 01B；01C 01D')).toEqual(['01A', '01B', '01C', '01D'])
    expect(parseFreePageAllowlist(undefined)).toEqual([])
  })

  it('AC-S23 模型名：没设就是 null（走替身），设了去空白', () => {
    expect(resolveFreePageModel({})).toBeNull()
    expect(resolveFreePageModel({ TUTOR_FREE_PAGE_MODEL: ' qwen-max ' })).toBe('qwen-max')
  })

  it('AC-S23 浏览器路径：环境变量存在才用它；没设就交给解析器自动找（找到与否随机器）', () => {
    expect(resolveFreePageBrowser({ TUTOR_FREE_PAGE_BROWSER: process.execPath })).toBe(process.execPath)
    const auto = resolveFreePageBrowser({})
    expect(auto === null || existsSync(auto)).toBe(true)
  })

  it('AC-S23 off 时不装配', () => {
    expect(createFreePageLaneFromEnv({}, storeStub(), async () => { throw new Error('nope') })).toBeNull()
    expect(createFreePageLaneFromEnv({ TUTOR_FREE_PAGE_ANIMATION: 'off', TUTOR_FREE_PAGE_MODEL: 'x' }, storeStub())).toBeNull()
  })

  it('AC-S23 开关开着、没配模型：装配受控替身道（能真出卡）', async () => {
    const store = storeStub()
    const lane = createFreePageLaneFromEnv({ TUTOR_FREE_PAGE_ANIMATION: 'shadow' }, store)
    expect(lane).not.toBeNull()
    const result = await lane!.generate(FAKE_PROBLEM_TEXT)
    expect(result.ok).toBe(true)
  })

  it('AC-S23 配了模型且注入 runner：装配真实道（装配本身不调模型）', () => {
    const spyRunner = async () => { throw new Error('不该走到') }
    expect(
      createFreePageLaneFromEnv({ TUTOR_FREE_PAGE_ANIMATION: 'all', TUTOR_FREE_PAGE_MODEL: 'qwen-max' }, storeStub(), spyRunner),
    ).not.toBeNull()
  })

  it('AC-S23 配了模型但明确没浏览器（显式 null）：宁可不装配——起不了浏览器判不过', () => {
    expect(
      createFreePageLaneFromEnv({ TUTOR_FREE_PAGE_ANIMATION: 'all', TUTOR_FREE_PAGE_MODEL: 'qwen-max' }, storeStub(), null),
    ).toBeNull()
  })

  it('AC-S23 替身道的指纹与通用道不同命名空间', () => {
    expect(freePageFingerprint('fake', FAKE_PROBLEM_TEXT)).not.toBe(freePageFingerprint('other', FAKE_PROBLEM_TEXT))
  })

  it('AC-S23 放量闸门：off 不装配；shadow 全跑不出卡；allowlist 名单内出卡名单外不跑', () => {
    expect(createFreePageGateFromEnv({})).toBeNull()
    const shadow = createFreePageGateFromEnv({ TUTOR_FREE_PAGE_ANIMATION: 'shadow' })!
    expect(shadow.shouldRun('any-child')).toBe(true)
    expect(shadow.shouldAttach('any-child')).toBe(false)
    const allow = createFreePageGateFromEnv({ TUTOR_FREE_PAGE_ANIMATION: 'allowlist', TUTOR_FREE_PAGE_ALLOWLIST: '01A,01B' })!
    expect(allow.shouldRun('01A')).toBe(true)
    expect(allow.shouldAttach('01A')).toBe(true)
    expect(allow.shouldRun('01B')).toBe(true)
    expect(allow.shouldAttach('01B')).toBe(true)
    expect(allow.shouldRun('02Z')).toBe(false)
    expect(allow.shouldAttach('02Z')).toBe(false)
    const all = createFreePageGateFromEnv({ TUTOR_FREE_PAGE_ANIMATION: 'all' })!
    expect(all.shouldRun('anyone')).toBe(true)
    expect(all.shouldAttach('anyone')).toBe(true)
  })

  it('AC-S23 名单含 * 时 allowlist 全命中（门禁与集成用，生产用具体账号）', () => {
    const gate = createFreePageGateFromEnv({ TUTOR_FREE_PAGE_ANIMATION: 'allowlist', TUTOR_FREE_PAGE_ALLOWLIST: '*' })!
    expect(gate.shouldRun('random-child')).toBe(true)
    expect(gate.shouldAttach('random-child')).toBe(true)
  })
})

/** 内存产物仓桩：替身道真的会走认领/就绪；产物行只填编排用得到的字段（测试替身，整体收窄转型）。 */
function storeStub(): ArtifactStorePort {
  const rows = new Map<string, { artifactId: string; status: string; fingerprint: string; page: unknown }>()
  const stub = {
    claimOrCreate: async (fingerprint: string) => {
      const existing = [...rows.values()].find((row) => row.fingerprint === fingerprint)
      if (existing && existing.status === 'READY') {
        return { kind: 'READY', artifact: { artifactId: existing.artifactId, pageMeta: existing.page } }
      }
      if (existing && existing.status === 'GENERATING') {
        return { kind: 'IN_FLIGHT', artifact: { artifactId: existing.artifactId, pageMeta: null } }
      }
      const artifactId = `art-${rows.size + 1}`
      rows.set(artifactId, { artifactId, status: 'GENERATING', fingerprint, page: null })
      return { kind: 'CLAIMED', artifact: { artifactId, pageMeta: null } }
    },
    markReady: async () => { throw new Error('不该走到') },
    markReadyFreePage: async (artifactId: string, _fingerprint: string, _source: string, page: { title: string; stageCount: number; promptVersion: string }) => {
      const row = rows.get(artifactId)
      if (row) {
        row.status = 'READY'
        row.page = { title: page.title, stageCount: page.stageCount, promptVersion: page.promptVersion }
      }
      return { artifactId }
    },
    markAbandoned: async (artifactId: string, issues: string[]) => {
      const row = rows.get(artifactId)
      if (row) {
        row.status = 'ABANDONED'
        void issues
      }
    },
    findReadyById: async () => null,
    findReadyByFingerprint: async () => null,
    signedUrl: async () => null,
  }
  return stub as unknown as ArtifactStorePort
}
