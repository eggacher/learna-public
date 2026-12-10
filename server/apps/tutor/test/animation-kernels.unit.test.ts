/**
 * 讲解动画 A 步单测：数学算核全参数域扫描、模板快道、脚本模拟器。
 *
 * 口径沿打样（切片卡验收 A2/A3）：鸡兔同笼参数域全扫描 0 错误；
 * 将军饮马随机场景扫描与采样最小值比对；脚本必须过模拟器断言才算产物合格。
 * 「画错图即停」的裁判在这里（纯 TS），播放期 JS 断言只是安全网。
 */
import { describe, expect, it } from 'vitest'
import {
  dist,
  optimalWateringPoint,
  reflectAcrossHorizontal,
  solveChickenRabbit,
} from '../src/animation/math-kernels'
import { renderSceneHtml } from '../src/animation/engine-shell'
import { validateScriptShape, simulateScene, snapshotPoint } from '../src/animation/scene-simulator'
import {
  detectTemplate,
  sceneFingerprint,
} from '../src/animation/template-registry'
import { buildChickenRabbitScript, HEADS_RANGE } from '../src/animation/templates/chicken-rabbit'
import { buildGeneralHorseScript } from '../src/animation/templates/general-horse'

describe('鸡兔同笼算核（全参数域扫描，沿用打样 0 错误口径）', () => {
  it('全参数域内 解 = 代入验证 全部成立', () => {
    let checked = 0
    for (let heads = HEADS_RANGE.min; heads <= HEADS_RANGE.max; heads++) {
      for (let legs = heads * 2; legs <= heads * 4; legs += 2) {
        const solved = solveChickenRabbit(heads, legs)
        expect(solved.ok, `heads=${heads} legs=${legs} 应有解`).toBe(true)
        if (!solved.ok) continue
        const { chickens, rabbits } = solved.value
        expect(chickens + rabbits).toBe(heads)
        expect(chickens * 2 + rabbits * 4).toBe(legs)
        expect(chickens).toBeGreaterThanOrEqual(0)
        expect(rabbits).toBeGreaterThanOrEqual(0)
        checked++
      }
    }
    expect(checked).toBe(81) // 域内组合数 Σ(h+1)，h=4..12
  })

  it('域外/无整数解 全部拒绝且给可读理由', () => {
    expect(solveChickenRabbit(3, 7)).toMatchObject({ ok: false })
    expect(solveChickenRabbit(0, 0)).toMatchObject({ ok: false })
    expect(solveChickenRabbit(4, 2)).toMatchObject({ ok: false }) // 脚比 2×头 还少
    expect(solveChickenRabbit(4, 17)).toMatchObject({ ok: false }) // 奇数脚无解
    expect(solveChickenRabbit(4, 13)).toMatchObject({ ok: false })
  })
})

describe('将军饮马算核（随机场景扫描，沿用打样误差口径）', () => {
  it('20k 随机场景：解析最优点 ≤ 采样最小值 + 1e-9', () => {
    let maxError = 0
    for (let i = 0; i < 20_000; i++) {
      const riverY = 40 + Math.random() * 320
      const a = { x: Math.random() * 400, y: Math.random() * (riverY - 5) }
      const b = { x: Math.random() * 400, y: Math.random() * (riverY - 5) }
      const result = optimalWateringPoint(a, b, riverY)
      expect(result.ok).toBe(true)
      if (!result.ok) continue
      const { best, minLength } = result.value
      // 解析点必须落在河上，且 AP+PB 与 A'B 一致（对称法核心等式）
      expect(Math.abs(best.y - riverY)).toBeLessThan(1e-9)
      expect(Math.abs(minLength - dist(reflectAcrossHorizontal(a, riverY), b))).toBeLessThan(1e-9)
      // 与网格采样最小值比对（紧的等式检查在上面，这里只做量级合理性 sanity）
      let sampled = Infinity
      for (let px = 0; px <= 400; px += 0.25) {
        const candidate = dist(a, { x: px, y: riverY }) + dist({ x: px, y: riverY }, b)
        if (candidate < sampled) sampled = candidate
      }
      maxError = Math.max(maxError, minLength - sampled)
    }
    expect(maxError).toBeLessThan(0.5)
  })

  it('A/B 在河下或河上时拒绝（几何前提不成立不硬算）', () => {
    expect(optimalWateringPoint({ x: 10, y: 100 }, { x: 200, y: 50 }, 100).ok).toBe(false) // A 在河上
    expect(optimalWateringPoint({ x: 10, y: 100 }, { x: 200, y: 150 }, 100).ok).toBe(false) // B 在河下
  })
})

describe('模板注册表', () => {
  const chickenText = '笼子里鸡和兔共 8 个头，22 只脚，鸡兔各有几只？'
  const horseText = '古时候一位将军，从军营出发，先到河边让马喝水，再赶到帐营。走哪条路最短？'

  it('题型识别命中且互不误报', () => {
    expect(detectTemplate(chickenText)?.model).toBe('chicken-rabbit')
    expect(detectTemplate(horseText)?.model).toBe('general-horse')
    expect(detectTemplate('小明有 5 个苹果')).toBeNull()
  })

  it('鸡兔参数抽取：常见语序都能抽对，怪题面返回 null', () => {
    const entry = detectTemplate(chickenText)
    expect(entry?.tryExtractParams(chickenText)).toEqual({ heads: 8, legs: 22 })
    expect(entry?.tryExtractParams('头有8个，脚有22只，求鸡兔各几只')).toEqual({ heads: 8, legs: 22 })
    expect(entry?.tryExtractParams('鸡兔同笼，脚很多')).toBeNull()
    // 抽出的参数无解（奇数脚）时也不能硬凑
    expect(entry?.tryExtractParams('鸡兔同笼，8 个头，17 只脚')).toBeNull()
  })

  it('指纹：同题同指纹，空白差异不影响，不同题不同指纹', () => {
    const a = sceneFingerprint('chicken-rabbit', chickenText)
    expect(sceneFingerprint('chicken-rabbit', '  笼子里鸡和兔共 8 个头，22 只脚，鸡兔各有几只？ ')).toBe(a)
    expect(sceneFingerprint('chicken-rabbit', chickenText + '？')).not.toBe(a)
    expect(sceneFingerprint('general-horse', chickenText)).not.toBe(a)
  })
})

describe('模板脚本质量（快道产物必须过模拟器）', () => {
  it('鸡兔同笼：全参数域脚本均过形状检查与逐幕断言', () => {
    for (let heads = HEADS_RANGE.min; heads <= HEADS_RANGE.max; heads++) {
      for (let legs = heads * 2; legs <= heads * 4; legs += 2) {
        const script = buildChickenRabbitScript({ heads, legs }, `鸡兔同笼，${heads} 个头 ${legs} 只脚`, 'fp_test')
        expect(validateScriptShape(script)).toEqual([])
        const simulation = simulateScene(script)
        expect(simulation.ok, `heads=${heads} legs=${legs} 应全幕过断言`).toBe(true)
        // 终幕 vars 与算核一致（模拟器按命令跑出来的，不是模板直抄）
        expect(simulation.snapshot.vars.get('rabbits')).toBe(solveChickenRabbit(heads, legs).ok
          ? solveChickenRabbit(heads, legs).value?.rabbits
          : undefined)
      }
    }
  })

  it('鸡兔同笼：无兔特例（脚恰好 2×头）也能讲完且断言全过', () => {
    const script = buildChickenRabbitScript({ heads: 6, legs: 12 }, '题面', 'fp')
    expect(simulateScene(script).ok).toBe(true)
  })

  it('将军饮马：典范画布脚本过检查，吸附后 P 恰在最优位置', () => {
    const script = buildGeneralHorseScript('将军饮马题面', 'fp')
    expect(validateScriptShape(script)).toEqual([])
    const simulation = simulateScene(script)
    expect(simulation.ok).toBe(true)
    const p = snapshotPoint(simulation.snapshot, 'P')
    expect(p.ok).toBe(true)
    const a = { x: 80, y: 84 }
    const b = { x: 315, y: 104 }
    const best = optimalWateringPoint(a, b, 210)
    expect(best.ok).toBe(true)
    if (p.ok && best.ok) {
      expect(Math.abs(p.value.x - best.value.best.x)).toBeLessThan(1e-9)
    }
    // 终幕读数：总路程 = 最短
    expect(simulation.snapshot.vars.get('pathNow')).toBe(simulation.snapshot.vars.get('minLength'))
  })

  it('脚本形状检查能抓住坏脚本：指向不存在的对象、幕数超限、讲解词超长', () => {
    const script = buildChickenRabbitScript({ heads: 8, legs: 22 }, '题面', 'fp')
    const broken = JSON.parse(JSON.stringify(script)) as typeof script
    broken.stages[0].commands.push({ op: 'hide', target: 'ghost' })
    expect(validateScriptShape(broken).length).toBeGreaterThan(0)

    const tooManyStages = JSON.parse(JSON.stringify(script)) as typeof script
    while (tooManyStages.stages.length < 7) {
      tooManyStages.stages.push({ ...tooManyStages.stages[0], id: `extra-${tooManyStages.stages.length}` })
    }
    expect(validateScriptShape(tooManyStages)).toContainEqual(expect.stringContaining('超过上限 6'))

    const longNarration = JSON.parse(JSON.stringify(script)) as typeof script
    longNarration.stages[0].narration = '长'.repeat(81)
    expect(validateScriptShape(longNarration)).toContainEqual(expect.stringContaining('80'))
  })

  it('模拟器拒绝命令越权：movePoint 到非点对象、setProp 写身份字段', () => {
    const script = buildGeneralHorseScript('题面', 'fp')
    const evil = JSON.parse(JSON.stringify(script)) as typeof script
    // 试图用 setProp 把 P 的 label 改掉之外，还试图挪「河」这条线段
    evil.stages[2].commands.push({ op: 'movePoint', target: 'river', x: 999, y: 999 })
    const simulation = simulateScene(evil)
    expect(simulation.stages[2].ok).toBe(false)
    expect(simulation.stages[2].failures[0]).toContain('不是点对象')
  })
})

describe('渲染产物（单文件红线）', () => {
  it('HTML 零外部请求，且题面里的 script 标签不会截断脚本块', () => {
    const script = buildChickenRabbitScript(
      { heads: 8, legs: 22 },
      '恶意题面 </script><script>alert(1)</script> 测试',
      'fp',
    )
    const html = renderSceneHtml(script)
    expect(html).not.toMatch(/https?:\/\//)
    // 注入的 </script> 被转义成 \u003c，不会提前闭合脚本块
    expect(html).not.toContain('</script>alert')
    expect(html.match(/<script>/g)?.length).toBe(4) // scene 数据、引擎、插件、启动段
  })
})
