/**
 * S0 冒烟链路（docs/issues/S0-骨架.md 的验收标准）：
 * 注册 → 建档 → 建任务 → task 发布 task.task-created.v1 → MQ → account 去重消费落表
 * + 越权 403（AC-008 归属机制的雏形）
 * + S4 A 小步：上传照片 → 建报告（幂等重试）→ 读报告 → 签名地址取图
 * + S5 A/C 小步：报告题框 → 收录错题（幂等重放）→ 逐题结果 → 列表 → 跨账号 403
 */
import amqp from 'amqplib'
import { deflateSync } from 'node:zlib'

/** 内置一张 640×860 的真实 PNG 页图，避免冒烟依赖外部图片文件。 */
const SMOKE_IMAGE_PNG = (() => {
  const W = 640
  const H = 860
  const table = Array.from({ length: 256 }, (_, n) => {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    return c >>> 0
  })
  const crc32 = (buf: Buffer): number => {
    let c = 0xffffffff
    for (const b of buf) c = table[(c ^ b) & 0xff]! ^ (c >>> 8)
    return (c ^ 0xffffffff) >>> 0
  }
  const chunk = (type: string, data: Buffer): Buffer => {
    const len = Buffer.alloc(4)
    len.writeUInt32BE(data.length)
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(crc32(body))
    return Buffer.concat([len, body, crc])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(W, 0)
  ihdr.writeUInt32BE(H, 4)
  ihdr[8] = 8
  ihdr[9] = 2
  const rows: Buffer[] = []
  for (let y = 0; y < H; y++) {
    const row = Buffer.alloc(1 + W * 3, 250)
    rows.push(row)
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(Buffer.concat(rows), { level: 6 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
})()

const GATEWAY = process.env.GATEWAY_URL ?? 'http://localhost:3000'
const ACCOUNT_INTERNAL = process.env.ACCOUNT_INTERNAL_URL ?? 'http://localhost:3001'
const REVIEW = process.env.REVIEW_URL ?? 'http://localhost:3006'

/** 门禁假图片没有真实题图信息，显式造出已确认无图的复习前提。 */
async function confirmGateTextMistake(childId: string, mistakeId: string): Promise<void> {
  const databaseUrl = process.env.MISTAKE_DATABASE_URL ?? ''
  if (!databaseUrl.includes('@localhost:5433/')) {
    throw new Error('只允许在隔离门禁库设置冒烟判图前提')
  }
  const { PrismaClient } = await import('../../apps/mistake/src/generated/client')
  const client = new PrismaClient()
  try {
    const updated = await client.mistakeEntry.updateMany({
      where: { id: mistakeId, childId },
      data: { hasDiagram: false, diagramAssessmentStatus: 'CONFIRMED' },
    })
    if (updated.count !== 1) {
      throw new Error('冒烟错题不存在')
    }
  } finally {
    await client.$disconnect()
  }
}

/** 上海日历日（YYYY-MM-DD）；冒烟算「次日」要用与后端同一套时区口径。 */
function shanghaiDateOf(at: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(at)
}

let failed = 0

function assert(cond: unknown, label: string): void {
  if (cond) {
    console.log(`  ✅ ${label}`)
  } else {
    failed++
    console.error(`  ❌ ${label}`)
  }
}

async function api(url: string, init?: RequestInit): Promise<{ status: number; body: any }> {
  const resp = await fetch(url, { ...init, headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) } })
  const body = await resp.json().catch(() => null)
  return { status: resp.status, body }
}

async function waitForTaskEvent(childId: string, timeoutMs = 15000): Promise<any | null> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const { body } = await api(`${ACCOUNT_INTERNAL}/internal/s0/debug-events`, { headers: { 'x-internal-token': process.env.INTERNAL_TOKEN ?? 'dev-internal-change-me' } })
    const hit = body?.events?.find((e: any) => e.eventType === 'task.task-created.v1' && e.childId === childId)
    if (hit) return hit
    await new Promise((r) => setTimeout(r, 500))
  }
  return null
}

async function main(): Promise<void> {
  // 独立临时队列用于检查完整事件 payload；account 调试表只保存信封字段。
  const connection = await amqp.connect(process.env.RABBITMQ_URL ?? 'amqp://localhost:5672')
  const channel = await connection.createChannel()
  const queue = await channel.assertQueue('', { exclusive: true, autoDelete: true })
  await channel.bindQueue(queue.queue, 'learna.events', 'task.task-created.v1')
  console.log('[smoke] 1) 注册家长 A')
  const username = `smoke_${Date.now().toString(36)}`
  const password = 'smoke-pass-123'
  const reg = await api(`${GATEWAY}/api/v1/auth/register`, { method: 'POST', body: JSON.stringify({ username, password }) })
  assert(reg.status >= 200 && reg.status < 300 && typeof reg.body.accessToken === 'string', `注册成功（${reg.status}）并返回 accessToken`)
  const tokenA = reg.body.accessToken as string
  const authA = { authorization: `Bearer ${tokenA}` }

  console.log('[smoke] 2) 创建孩子档案')
  const child = await api(`${GATEWAY}/api/v1/children`, {
    method: 'POST',
    headers: authA,
    body: JSON.stringify({ nickname: '小明', gradeLevel: 'GRADE_3' }),
  })
  assert(child.status >= 200 && child.status < 300 && typeof child.body.childId === 'string', `建档成功（${child.status}）`)
  const childId = child.body.childId as string

  console.log('[smoke] 3) 经 gateway 在 task 服务建任务')
  const shanghaiDate = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
  const dateBeforeCreate = shanghaiDate()
  const task = await api(`${GATEWAY}/api/v1/children/${childId}/tasks`, {
    method: 'POST',
    headers: authA,
    body: JSON.stringify({ title: '数学练习册 P12', subject: 'MATH' }),
  })
  assert(task.status >= 200 && task.status < 300 && typeof task.body.taskId === 'string', `建任务成功（${task.status}），由 task 服务处理`)

  console.log('[smoke] 4) 等待 account 消费 task.task-created.v1（MQ → 去重 → 调试表）')
  const consumed = await waitForTaskEvent(childId)
  assert(consumed !== null, 'account 订阅到 task.# 事件并落表')
  if (consumed) {
    assert(typeof consumed.eventId === 'string' && consumed.eventId.length === 26, '信封含 ULID eventId')
    assert(typeof consumed.traceId === 'string' && consumed.traceId.length > 0, '信封含 traceId（跨服务排障链路）')
  }
  const deadline = Date.now() + 5000
  let createdPayload: { taskId?: string; type?: string; planDate?: string } | undefined
  while (!createdPayload && Date.now() < deadline) {
    const message = await channel.get(queue.queue, { noAck: true })
    if (!message) {
      await new Promise((resolve) => setTimeout(resolve, 50))
      continue
    }
    const event = JSON.parse(message.content.toString())
    if (event.childId === childId && event.payload?.taskId === task.body.taskId) {
      createdPayload = event.payload
    }
  }
  const dateAfterCreate = shanghaiDate()
  assert(createdPayload?.type === 'REGULAR' && [dateBeforeCreate, dateAfterCreate].includes(createdPayload.planDate ?? ''), '创建事件包含普通任务类型和上海计划日期')
  await connection.close()

  console.log('[smoke] 5) 家长 B 访问家长 A 的孩子 → 403')
  const regB = await api(`${GATEWAY}/api/v1/auth/register`, { method: 'POST', body: JSON.stringify({ username: `${username}_b`, password }) })
  const tokenB = regB.body.accessToken as string
  const forbidden = await api(`${GATEWAY}/api/v1/children/${childId}/tasks`, {
    method: 'POST',
    headers: { authorization: `Bearer ${tokenB}` },
    body: JSON.stringify({ title: '越权尝试', subject: 'MATH' }),
  })
  assert(forbidden.status === 403 && forbidden.body?.type === 'ACCOUNT_CHILD_NOT_OWNED', `越权返回 403 problem+json（${forbidden.status}）`)

  console.log('[smoke] 6) 经 gateway 上传作业照片并创建批改报告（grading 服务）')
  const form = new FormData()
  form.append('image', new Blob([SMOKE_IMAGE_PNG], { type: 'image/png' }), 'page.png')
  const upload = await fetch(`${GATEWAY}/api/v1/children/${childId}/grading-images`, {
    method: 'POST',
    headers: authA,
    body: form,
  })
  const uploadBody = (await upload.json()) as { imageId?: string }
  assert(upload.status === 201 && typeof uploadBody.imageId === 'string', `图片上传成功（${upload.status}），由 grading 服务处理`)

  const idempotencyKey = `smoke-${Date.now()}`
  const report = await api(`${GATEWAY}/api/v1/children/${childId}/grading-reports`, {
    method: 'POST',
    headers: { ...authA, 'idempotency-key': idempotencyKey },
    body: JSON.stringify({ imageId: uploadBody.imageId, subject: 'MATH' }),
  })
  assert(report.status === 201 && typeof report.body.reportId === 'string', `创建报告成功（${report.status}），状态 ${report.body.status}`)

  const replay = await api(`${GATEWAY}/api/v1/children/${childId}/grading-reports`, {
    method: 'POST',
    headers: { ...authA, 'idempotency-key': idempotencyKey },
    body: JSON.stringify({ imageId: uploadBody.imageId, subject: 'MATH' }),
  })
  assert(replay.body?.reportId === report.body.reportId, '同 Idempotency-Key 重试返回同一报告（断网重试不重复建单）')

  const detail = await api(`${GATEWAY}/api/v1/children/${childId}/grading-reports/${report.body.reportId}`, { headers: authA })
  assert(detail.status === 200 && Array.isArray(detail.body?.frames), `读取报告成功（${detail.status}）`)

  // 图片链接不带 JWT，只靠签名；这条断言证明签名访问在网关层确实免鉴权。
  const signed = await fetch(detail.body.originalImageUrl as string)
  assert(signed.status === 200 && (signed.headers.get('content-type') ?? '').includes('image/png'), `签名地址未经 JWT 取图成功（${signed.status}）`)

  console.log('[smoke] 7) 错题本收录（mistake 服务）')
  // 报告必须处理完才有题框；这里轮询到 COMPLETED（有上限，不无限等）
  let frames: any[] = []
  const reportDeadline = Date.now() + 120_000
  while (Date.now() < reportDeadline) {
    const current = await api(`${GATEWAY}/api/v1/children/${childId}/grading-reports/${report.body.reportId}`, { headers: authA })
    if (current.body?.status === 'COMPLETED') {
      frames = current.body.frames ?? []
      break
    }
    if (current.body?.status === 'FAILED') break
    await new Promise((r) => setTimeout(r, 1000))
  }
  const collectable = frames.find((frame: any) => frame.canCollect === true)
  if (frames.length === 0) {
    // 真实供应商（如百度）凭据不可用时报告会 FAILED；这时不能假装收录链路通过，
    // 也不能把「本地凭据过期」算成代码缺陷，所以显式跳过并打印原因。
    console.log('  ⏭  报告未处理完成（可能是批改供应商不可用），跳过错题收录链路；CI 请用 GRADING_PROVIDER=fake')
  } else {
    assert(Boolean(collectable), '存在可收录的错题（canCollect=true）')
  }

  if (collectable) {
    const collectKey = `smoke-mistake-${Date.now()}`
    const payload = {
      items: [
        {
          clientItemId: 'smoke-1',
          source: {
            type: 'GRADING_REPORT',
            reportId: report.body.reportId,
            frameId: collectable.frameId,
            expectedRevision: collectable.revision,
          },
        },
      ],
    }
    const collected = await api(`${GATEWAY}/api/v1/children/${childId}/mistake-collections`, {
      method: 'POST',
      headers: { ...authA, 'idempotency-key': collectKey },
      body: JSON.stringify(payload),
    })
    assert(
      (collected.status === 201 || collected.status === 202) && typeof collected.body?.collectionId === 'string',
      `收录请求受理（${collected.status}），collectionId 已返回`,
    )
    // 同一把幂等键重放：必须还是同一份操作，不能重复收录
    const collectedReplay = await api(`${GATEWAY}/api/v1/children/${childId}/mistake-collections`, {
      method: 'POST',
      headers: { ...authA, 'idempotency-key': collectKey },
      body: JSON.stringify(payload),
    })
    assert(
      collectedReplay.body?.collectionId === collected.body.collectionId,
      '同 Idempotency-Key 重放返回同一收录操作（不重复收录）',
    )

    let item: any = null
    const itemDeadline = Date.now() + 60_000
    while (Date.now() < itemDeadline) {
      const current = await api(
        `${GATEWAY}/api/v1/children/${childId}/mistake-collections/${collected.body.collectionId}`,
        { headers: authA },
      )
      item = current.body?.items?.[0]
      if (item && item.status !== 'PROCESSING') break
      await new Promise((r) => setTimeout(r, 500))
    }
    assert(
      item?.status === 'COLLECTED' || item?.status === 'DUPLICATE',
      `逐题结果到达终态（${item?.status ?? '未返回'}）`,
    )

    const list = await api(`${GATEWAY}/api/v1/children/${childId}/mistakes`, { headers: authA })
    assert(
      list.status === 200 && Array.isArray(list.body?.items) && list.body.items.length > 0,
      `错题列表可查到（${list.body?.items?.length ?? 0} 道）`,
    )
    const mistakeId = list.body.items[0].mistakeId as string
    const mistake = await api(`${GATEWAY}/api/v1/children/${childId}/mistakes/${mistakeId}`, { headers: authA })
    assert(
      mistake.status === 200 && Array.isArray(mistake.body?.sources) && mistake.body.sources.length > 0,
      `错题详情可读（${mistake.status}），来源已记录`,
    )
    // 跨账号不能读到别人的错题
    const foreign = await api(`${GATEWAY}/api/v1/children/${childId}/mistakes`, {
      headers: { authorization: `Bearer ${tokenB}` },
    })
    assert(foreign.status === 403, `家长 B 读家长 A 的错题本被拒绝（${foreign.status}）`)

    // 假批改照片无内容，不能期待真实判图；只在隔离门禁库中造确定的文字题前提。
    await confirmGateTextMistake(childId, mistakeId)

    // ── 复习调度（S6 效果侧）：收录后建调度 → 出题 → 提示 → 作答复判
    console.log('[smoke] 8) 复习调度与作答（review 服务）')
    const tomorrow = shanghaiDateOf(new Date(Date.now() + 86_400_000))
    // 收录当天建调度、首次复习在次日。调度是经 MQ 异步建的，所以要一边补跑计划一边查，
    // 计划任务本身幂等，重复跑不会重复占额。
    let scheduleId: string | undefined
    const planDeadline = Date.now() + 30_000
    while (Date.now() < planDeadline) {
      // 带上 childId：不带会对全库生效（含跨日回落），把真实用户已排好的复习挪到次日的就是这里
      await fetch(`${REVIEW}/internal/plan/run?date=${tomorrow}&childId=${childId}`, {
        method: 'POST',
        headers: { 'x-internal-token': process.env.INTERNAL_TOKEN ?? 'dev-internal-change-me' },
      })
      const planned = await api(`${GATEWAY}/api/v1/children/${childId}/reviews/today?date=${tomorrow}`, {
        headers: authA,
      })
      scheduleId = planned.body?.items?.[0]?.scheduleId as string | undefined
      if (scheduleId) break
      await new Promise((r) => setTimeout(r, 1_000))
    }
    if (scheduleId) {
      assert(true, '收录的错题已进入次日复习计划（1 项）')
    } else {
      // 分类与收录已解耦：额度耗尽或认不出时题目仍正式入库，不能把等待分类当作收录失败。
      const current = await api(`${GATEWAY}/api/v1/children/${childId}/mistakes/${mistakeId}`, { headers: authA })
      const waiting = current.status === 200 && current.body?.knowledgePoint === null &&
        ['PENDING', 'UNCLASSIFIED'].includes(current.body?.classificationStatus)
      assert(waiting, '尚未分类的错题已保存且没有虚构知识点')
      if (waiting) {
        console.log('  ⏭ 知识点尚未确认，跳过依赖分类的复习出题；复习链路由集成测试覆盖')
      }
    }

    if (scheduleId) {
      const attemptKey = `smoke-review-${Date.now()}`
      const created = await api(`${GATEWAY}/api/v1/children/${childId}/reviews/${scheduleId}/attempts`, {
        method: 'POST',
        headers: { ...authA, 'idempotency-key': attemptKey },
      })
      assert(created.status === 201 && Boolean(created.body?.attemptId), `创建作答（${created.status}）`)

      let attempt: any = null
      const genDeadline = Date.now() + 60_000
      while (Date.now() < genDeadline) {
        const current = await api(
          `${GATEWAY}/api/v1/children/${childId}/review-attempts/${created.body.attemptId}`,
          { headers: authA },
        )
        attempt = current.body
        if (attempt?.status === 'READY' || attempt?.status === 'GENERATION_FAILED') break
        await new Promise((r) => setTimeout(r, 500))
      }
      assert(attempt?.status === 'READY' && typeof attempt?.question === 'string', `题目生成完成（${attempt?.status}）`)
      assert(!JSON.stringify(attempt ?? {}).includes('standardAnswer'), '标准答案不下发客户端')

      const hint = await api(`${GATEWAY}/api/v1/children/${childId}/review-attempts/${created.body.attemptId}/hint`, {
        method: 'POST',
        headers: authA,
      })
      assert(hint.status === 200 && hint.body?.hintUsed === true, `提交前可取提示且记录 hintUsed（${hint.status}）`)

      const submitted = await api(
        `${GATEWAY}/api/v1/children/${childId}/review-attempts/${created.body.attemptId}/submission`,
        { method: 'POST', headers: { ...authA, 'idempotency-key': `${attemptKey}-submit` }, body: JSON.stringify({ text: '0' }) },
      )
      assert(
        submitted.status === 200 &&
          submitted.body?.status === 'JUDGED' &&
          ['WRONG', 'UNDETERMINED'].includes(submitted.body?.result),
        `作答复判走通（${submitted.body?.result ?? `${submitted.status} ${submitted.body?.type ?? ''}`}）`,
      )
    }
  }

  console.log(failed === 0 ? '\n[smoke] PASS ✅' : `\n[smoke] FAIL（${failed} 项断言未通过）❌`)
  process.exit(failed === 0 ? 0 : 1)
}

void main().catch((err) => {
  console.error('[smoke] 运行异常', err)
  process.exit(1)
})
