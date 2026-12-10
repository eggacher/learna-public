/**
 * 无头浏览器接入的单元测试（S23 步 4）：三种来源的解析顺序、并发/超时上限解析。
 * 不真起浏览器（那是 test/ 里的集成冒烟），只验证纯逻辑与环境容错。
 */
import { describe, expect, it } from 'vitest'
import { existsSync } from 'node:fs'
import { resolveBrowserExecutable, DEFAULT_BROWSER_LIMITS } from './browser'
import { resolveFreePageBrowserLimits } from './create-lane-from-env'

describe('浏览器可执行文件解析（三种来源）', () => {
  it('AC-S23 环境变量指向真实文件时优先用环境变量', () => {
    // process.execPath（node 本身）一定存在，用来验证「存在才用」的规则而不依赖机器上有没有浏览器。
    expect(resolveBrowserExecutable({ TUTOR_FREE_PAGE_BROWSER: process.execPath })).toBe(process.execPath)
  })

  it('AC-S23 环境变量指向不存在的文件时落空，往注册表/系统路径找（找不找得到随机器，但不许返回环境变量那个值）', () => {
    const resolved = resolveBrowserExecutable({ TUTOR_FREE_PAGE_BROWSER: '/no/such/browser' })
    expect(resolved).not.toBe('/no/such/browser')
    expect(resolved === null || existsSync(resolved)).toBe(true)
  })

  it('AC-S23 什么都没有时返回 null（装配层据此宁可不装配）；找到了就是真实存在的文件', () => {
    const resolved = resolveBrowserExecutable({})
    expect(resolved === null || existsSync(resolved)).toBe(true)
  })
})

describe('并发与超时上限', () => {
  it('AC-S23 缺省：并发 2、单页检查 20 秒、起浏览器 15 秒', () => {
    expect(DEFAULT_BROWSER_LIMITS).toEqual({ concurrency: 2, launchTimeoutMs: 15_000, runTimeoutMs: 20_000 })
    expect(resolveFreePageBrowserLimits({})).toEqual({ concurrency: 2, runTimeoutMs: 20_000 })
  })

  it('AC-S23 环境变量覆盖；设了不认识的值落回缺省', () => {
    expect(resolveFreePageBrowserLimits({ TUTOR_FREE_PAGE_BROWSER_CONCURRENCY: '4', TUTOR_FREE_PAGE_RUN_TIMEOUT_MS: '5000' })).toEqual({
      concurrency: 4,
      runTimeoutMs: 5000,
    })
    expect(resolveFreePageBrowserLimits({ TUTOR_FREE_PAGE_BROWSER_CONCURRENCY: 'abc', TUTOR_FREE_PAGE_RUN_TIMEOUT_MS: '-3' })).toEqual({
      concurrency: 2,
      runTimeoutMs: 20_000,
    })
    expect(resolveFreePageBrowserLimits({ TUTOR_FREE_PAGE_BROWSER_CONCURRENCY: '0' })).toEqual({ concurrency: 2, runTimeoutMs: 20_000 })
  })
})
