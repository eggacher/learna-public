/**
 * 存量错题补错因：按游标循环调用错题服务内部接口，把所有缺错因的题扫完为止。
 *
 * 用法（仓库根目录）：node scripts/backfill-mistake-error-reason.mjs [childId]，不传 childId 扫全库。
 * 配置读根目录 .env（已有的环境变量优先）：INTERNAL_TOKEN、MISTAKE_PORT（或直接给 MISTAKE_URL）；
 * BACKFILL_LIMIT 是单批扫描条数，默认 50，上限 200。
 *
 * 补不了的题只跳过、不改数据，靠游标越过，不会被最前面一批挡住。
 * 其中「批改侧查不到」的题在批改服务恢复后重跑还能补，这时脚本以退出码 2 结束，提醒还需要再跑；
 * 重跑后这个数字不再变化，说明那些报告确实已经不在了。
 */
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'

function loadDotEnv(path) {
  try {
    process.loadEnvFile(path)
  } catch (error) {
    // 没有 .env 就只用环境变量和代码内的 dev 默认值；其它读入错误照常抛出。
    if (error.code !== 'ENOENT') {
      throw error
    }
  }
}

const root = join(import.meta.dirname, '..')
loadDotEnv(join(root, '.env'))

const baseUrl = process.env.MISTAKE_URL ?? `http://localhost:${process.env.MISTAKE_PORT ?? 3004}`
const token = process.env.INTERNAL_TOKEN ?? 'dev-internal-change-me'
const childId = process.argv[2]
/** 接口的硬上限。 */
const MAX_BATCH_LIMIT = 200
const batchLimit = Number(process.env.BACKFILL_LIMIT ?? 50)
// 每次运行一个 traceId：错题服务与批改服务两侧的日志靠它对上，开跑先打出来方便查日志。
const traceId = `error-reason-backfill:${randomUUID()}`

async function backfillOnce(cursor) {
  let response
  try {
    response = await fetch(`${baseUrl}/internal/mistakes/error-reason-backfill`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-internal-token': token, 'x-trace-id': traceId },
      body: JSON.stringify({
        ...(childId ? { childId } : {}),
        limit: batchLimit,
        ...(cursor ? { cursor } : {}),
      }),
    })
  } catch (error) {
    throw new Error(`连不上错题服务 ${baseUrl}：${error.cause?.code ?? error.message}`)
  }
  if (!response.ok) {
    throw new Error(`请求失败 HTTP ${response.status}: ${await response.text()}`)
  }
  return await response.json()
}

const skippedOf = (skipped, reason) => skipped[reason] ?? 0

try {
  // 配错了在发请求前就报，免得 NaN 被 JSON 序列化成 null 后悄悄按默认值跑。
  if (!Number.isInteger(batchLimit) || batchLimit < 1 || batchLimit > MAX_BATCH_LIMIT) {
    throw new Error(
      `BACKFILL_LIMIT 必须是 1–${MAX_BATCH_LIMIT} 的整数，当前是 ${process.env.BACKFILL_LIMIT ?? '（未设置）'}`,
    )
  }
  console.log(`[backfill] 开始：${childId ? `孩子 ${childId}` : '全库'}，traceId ${traceId}`)
  const totals = { scanned: 0, filled: 0, skipped: {} }
  let cursor
  let rounds = 0
  for (;;) {
    const result = await backfillOnce(cursor)
    rounds += 1
    totals.scanned += result.scanned
    totals.filled += result.filled
    for (const [reason, count] of Object.entries(result.skipped)) {
      totals.skipped[reason] = skippedOf(totals.skipped, reason) + count
    }
    console.log(
      `[backfill] 第 ${rounds} 批：扫描 ${result.scanned}，补上 ${result.filled}，跳过 ` +
        `${JSON.stringify(result.skipped)}`,
    )
    // 没有下一批游标就是扫完了；游标不前进却还有下一批，说明服务端异常，宁可停下也不空转。
    if (!result.nextCursor) {
      break
    }
    if (result.nextCursor === cursor) {
      throw new Error('游标没有前进，停止循环以免空转')
    }
    cursor = result.nextCursor
  }

  console.log(
    `[backfill] 完成：${rounds} 批，扫描 ${totals.scanned}，共补上 ${totals.filled} 条错因；` +
      `跳过 ${JSON.stringify(totals.skipped)}`,
  )
  const unavailable = skippedOf(totals.skipped, 'sourceUnavailable')
  if (unavailable > 0) {
    console.error(
      `[backfill] 有 ${unavailable} 条批改侧查不到（服务不可用，或报告已不在）。` +
        '批改服务稳定后重跑本脚本；这个数字不再变化即为报告已不存在。',
    )
    process.exitCode = 2
  }
} catch (error) {
  console.error(`[backfill] ${error.message}`)
  process.exitCode = 1
}
