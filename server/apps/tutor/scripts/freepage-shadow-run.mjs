/**
 * S23 步 7 影子阶段试跑脚本：对真实题面批量跑自由页道（真实模型 + 真实浏览器检查），
 * 统计出卡率、失败原因、时延、token；页面落本地目录供样片审查；越界清单随 checkReport 打印。
 *
 * 不经消息链路、不落 AnimationArtifact 表（内存仓收结果）——影子阶段只观察道的生成质量，
 * 出卡率统计以本题脚本口径为准（与管线接管口径一致：ok / failReason）。
 *
 * 用法：cd server/apps/tutor && node scripts/freepage-shadow-run.mjs [题面数上限]
 * 需要 .env 里的 VISION_* 凭据（与通用道同一套），浏览器用 Playwright 自带 Chromium。
 */
import { mkdtempSync, writeFileSync } from 'node:fs'
import { loadEnv } from '@server/http'
import { createFreePageLane } from '../dist/animation/freepage/freepage-lane.js'
import { createFreePageAsk } from '../dist/animation/freepage/prompts.js'
import { resolveBrowserExecutable, createPlaywrightRunner } from '../dist/animation/freepage/browser.js'
// 编排收的是函数形态的 runner，与装配处 resolveRealRunner 同一包装

loadEnv()

// 仅离线 A/B：不改生产模型配置；vision 表示复用已配置的视觉模型名称。
const requestedModel = process.env.S23_OFFLINE_MODEL?.trim()
const MODEL = requestedModel === 'vision' ? process.env.VISION_MODEL?.trim() : requestedModel || 'deepseek-v4-1-flash-261017'
if (!MODEL) {
  throw new Error('离线试验指定 vision，但 VISION_MODEL 未配置')
}
const SAMPLE_DIR = mkdtempSync('/tmp/learna-freepage-shadow-')

/** 影子题集（开跑前与用户对齐的口径：真实题面、覆盖几何推导/剪拼/应用/概念各一档）。 */
const PROBLEMS = [
  { id: 'trapezoid', text: '一个梯形，上底 4 厘米，下底 10 厘米，高 12 厘米，它的面积是多少平方厘米？把梯形转化成平行四边形，讲讲面积公式是怎么来的。' },
  { id: 'circle-area', text: '把一个圆平均分成 16 份，拼成一个近似的长方形。圆的半径是 5 厘米，用这个办法讲讲圆的面积公式为什么是 πr²。' },
  { id: 'fraction-telescope', text: '计算 1/2 + 1/6 + 1/12 + 1/20 + 1/30，用裂项的方法讲讲每一步是怎么变的。' },
  { id: 'chicken-rabbit', text: '鸡兔同笼，共有 6 个头，20 只脚，鸡兔各有几只？用画图的办法讲讲怎么想。' },
  { id: 'meeting', text: '甲乙两车同时从相距 360 千米的两地相向开出，甲车每小时行 50 千米，乙车每小时行 40 千米，几小时后两车相遇？用线段图讲讲。' },
  { id: 'cuboid', text: '一个长方体长 8 厘米、宽 5 厘米、高 4 厘米，它的表面积是多少？展开图长什么样，讲讲为什么是三组相同的面。' },
  { id: 'tree-planting', text: '在一条 100 米的小路一侧植树，每隔 5 米栽一棵（两端都栽），一共要栽多少棵？讲讲棵数和间隔数的关系。' },
  { id: 'sum-diff', text: '小明和小红共有邮票 84 张，小明比小红多 8 张，两人各有几张？讲讲和差问题的思路。' },
  { id: 'coprime', text: '什么是互质数？6 和 35 为什么互质？讲讲互质的概念。' },
  { id: 'horse-drinking', text: '将军饮马问题：A、B 两点在一条直线的同侧，A 到直线 3 米，B 到直线 4 米，两者相距 10 米。马从 A 出发到河边喝水再走到 B，怎么走路程最短？讲讲为什么。' },
]

/** 内存产物仓：抓就绪页面的源文当样片，放弃时记原因。 */
function memoryStore(sink) {
  return {
    async claimOrCreate(fingerprint) {
      return { kind: 'CLAIMED', artifactId: `shadow_${fingerprint}` }
    },
    async markReadyFreePage(artifactId, fingerprint, snapshotHtml, page) {
      sink.ready.push({ artifactId, snapshotHtml, page })
      return { artifactId, status: 'READY' }
    },
    async markAbandoned(artifactId, issues) {
      sink.abandoned.push({ artifactId, issues })
      return undefined
    },
    async findReadyById() {
      return null
    },
    async findReadyByFingerprint() {
      return null
    },
    async signedUrl() {
      return null
    },
  }
}

const limit = Number(process.argv[2] ?? PROBLEMS.length)
const selectedIds = process.argv.slice(3)
const problems = selectedIds.length
  ? PROBLEMS.filter((problem) => selectedIds.includes(problem.id))
  : PROBLEMS.slice(0, limit)
if (selectedIds.length && problems.length !== selectedIds.length) {
  throw new Error('题目编号不存在或重复')
}


const executablePath = resolveBrowserExecutable(process.env)
if (!executablePath) {
  console.error('找不到浏览器，试跑终止（起不了浏览器判不过）')
  process.exit(1)
}
console.log(`浏览器：${executablePath}`)
console.log(`离线生成模型：${MODEL}`)
const runner = createPlaywrightRunner(executablePath)
const sink = { ready: [], abandoned: [] }
const askModel = createFreePageAsk(MODEL)
// 反馈仅用于离线重新生成整页，不改生产提示词，也不做局部自动修改。
const offlineVisualFeedback = process.env.S23_OFFLINE_VISUAL_FEEDBACK?.trim()
const requestObjectEvidence = process.env.S23_OFFLINE_OBJECT_EVIDENCE === '1'
let actualCalls = 0
const lane = createFreePageLane(async (tag, input) => {
  if (actualCalls >= 6) {
    throw new Error('本轮真实模型调用达到 6 次上限')
  }
  actualCalls += 1
  if (tag === 'solve') {
    return askModel(tag, input)
  }
  const answer = await askModel(tag, {
    ...input,
    ...(offlineVisualFeedback ? { '离线复核暴露的通用问题': offlineVisualFeedback } : {}),
    ...(requestObjectEvidence ? {
      '离线对象证据要求': '在视觉上代表同一题意对象的 SVG 元素上设置 data-learna-object="英文唯一编号"；每幕可出现多个不同对象，不得给隐藏或无关图形冒充对象。额外输出 visualEvidence 对象：objects 数组列出 id 和 label；stages 数组每项列 stage（从0起）、visibleObjectIds（本幕有实际可见图形的编号数组）及 statement（一句具体可见关系）。标识与声明仅供离线复核，不能代替实际正确图形。不要用 DOM 以外的隐藏标记虚报对象。',
    } : {}),
    '本轮试验的额外生成要求': '先为每一幕规划可见的对象、上一状态、本幕变化和最终的空间或数量关系，再写页面；关键结论不能仅靠字幕、标签或改变颜色表达。对象的身份、数量与题目要求的不变量在变换前后必须一致；需要接触、拼合、分离或相遇时，实际图形之间的关系必须与讲解一致，不能用重叠、突然替换或另一幅无关图形冒充。每一幕播放前取消旧动画，结束时留下清晰且与解说一致的画面。learnaGo(i) 立即给出最终状态供检查，learnaPlay(i) 播放变化并立即返回相同字幕。若无法可靠画出题目要求的关键关系，应如实返回 visualizable:false，不要伪造图示。额外输出 visualPlan 数组，每幕写对象、变化前、可见变化、变化后的关系和保持不变的事实，用于离线复核；visualPlan 不能代替图画本身。',
  })
  // 仅保存本次合成题的实验响应，便于区分计划自述与实际渲染；不用于生产。
  writeFileSync(`${SAMPLE_DIR}/answer-${actualCalls}-${tag}.json`, JSON.stringify(answer, null, 2), { flag: 'wx' })
  return answer
}, memoryStore(sink), (html) => runner.run(html), MODEL)

const rows = []
try {
  for (const problem of problems) {
    const startedAt = Date.now()
    const result = await lane.generate(problem.text)
    const durationMs = Date.now() - startedAt
    const row = { id: problem.id, durationMs, ...result }
    rows.push(row)
    const verdict = result.ok ? `出卡 ${result.stageCount} 幕《${result.title}》` : `放弃[${result.failReason}] ${result.reason}`
    console.log(`[${problem.id}] ${verdict} · llmCalls=${result.llmCalls} · ${(durationMs / 1000).toFixed(1)}s`)
    if (result.ok) {
      const record = sink.ready.at(-1)
      if (!result.artifactId || record?.artifactId !== result.artifactId || record.page.title !== result.title) {
        throw new Error(`样片与本题结果不一致：${problem.id}`)
      }
      const report = record.page.checkReport
      if (report.outOfBounds.length) {
        for (const item of report.outOfBounds) {
          console.log(`  越界记录：幕${item.stage} ${item.what}`)
        }
      }
      writeFileSync(`${SAMPLE_DIR}/${problem.id}.html`, record.snapshotHtml, { flag: 'wx' })
    }
  }
} finally {
  await runner.close()
}

const okCount = rows.filter((row) => row.ok).length
const totalCalls = rows.reduce((sum, row) => sum + row.llmCalls, 0)
const totalMs = rows.reduce((sum, row) => sum + row.durationMs, 0)
const failReasons = {}
for (const row of rows.filter((row) => !row.ok)) {
  failReasons[row.failReason] = (failReasons[row.failReason] ?? 0) + 1
}
console.log('\n===== 汇总 =====')
console.log(`题数 ${rows.length} · 出卡 ${okCount}（${Math.round((okCount / rows.length) * 100)}%）· 放弃 ${rows.length - okCount}`)
console.log(`失败原因分布：${JSON.stringify(failReasons)}`)
console.log(`LLM 调用合计 ${totalCalls} 次（实际发起 ${actualCalls} 次） · 平均 ${(totalMs / rows.length / 1000).toFixed(1)}s/题 · 样片目录 ${SAMPLE_DIR}`)
writeFileSync(`${SAMPLE_DIR}/results.json`, JSON.stringify({ model: MODEL, actualCalls, offlineVisualFeedback: offlineVisualFeedback ?? null, requestObjectEvidence, rows, ready: sink.ready.map(({ artifactId, page }) => ({ artifactId, title: page.title, checkReport: page.checkReport })) }, null, 2))
