/** S2 手动任务真实服务回归；测试记录使用随机账号隔离。 */
import { randomUUID } from 'node:crypto'
import { test, afterAll } from 'vitest'
import assert from 'node:assert/strict'
import { db, gateway, makeAccount, makeChild, request, taskUrl } from './support.mjs'

test('AC-010/011：语文任务手动与拍照创建后保留科目', async () => {
  const token = await makeAccount()
  const child = await makeChild(token)
  const path = `/children/${child}/tasks`
  const manual = await request(path, { token, method: 'POST', body: { title: '写字 P21', subject: 'CHINESE' } })
  assert.equal(manual.status, 201)
  const photo = await request(`${path}/from-photo`, {
    token, method: 'POST', headers: { 'idempotency-key': randomUUID() },
    body: { items: [{ title: '作文《我的爸爸》', subject: 'CHINESE' }] },
  })
  assert.equal(photo.status, 201)
  const list = await request(`${path}/today`, { token })
  assert.equal(list.body.today.length, 2)
  assert.ok(list.body.today.every((task) => task.subject === 'CHINESE'))
})

test('AC-010/044/045/047/008：真实链路、跨日、并发打卡、移除和隔离', async () => {
  const token = await makeAccount()
  const other = await makeAccount()
  const child = await makeChild(token)
  const path = `/children/${child}/tasks`
  const create = (body) => request(path, { token, method: 'POST', body })
  const regular = await create({ title: '普通任务', subject: 'MATH' })
  const daily = await create({ title: '每日阅读', subject: 'ENGLISH', type: 'DAILY' })
  assert.equal(regular.status, 201)
  assert.equal(daily.status, 201)
  assert.equal((await create({ title: '非法', subject: 'MATH', estimatedMinutes: 31 })).status, 400)
  assert.equal((await create([])).status, 400)

  let list = await request(`${path}/today`, { token })
  assert.equal(list.status, 200)
  assert(list.body.today.some((item) => item.taskId === regular.body.taskId))
  assert(list.body.daily.some((item) => item.taskId === daily.body.taskId && item.planDate === null))

  // 将测试数据的计划日设为过去，验证延期推导与完成状态；不会改变系统时钟。
  await db.task.update({ where: { id: regular.body.taskId }, data: { planDate: new Date('2020-01-01T00:00:00Z') } })
  list = await request(`${path}/today`, { token })
  assert(list.body.overdue.some((item) => item.taskId === regular.body.taskId))
  const completed = await request(`${path}/${regular.body.taskId}/complete`, { token, method: 'PATCH', body: {} })
  assert.equal(completed.status, 200)
  assert.equal(completed.body.status, 'OVERDUE_DONE')
  assert.equal(completed.body.planDate, '2020-01-01')
  assert(completed.body.completedAt)

  const responses = await Promise.all(Array.from({ length: 4 }, () => request(`${path}/${daily.body.taskId}/complete`, { token, method: 'PATCH', body: {} })))
  assert(responses.every((result) => result.status === 200))
  assert.equal(await db.dailyCheckIn.count({ where: { taskId: daily.body.taskId } }), 1)
  // 把测试记录移到过去，模拟第二天；再次打卡应新增记录，不覆盖历史。
  const previousCheckIn = await db.dailyCheckIn.findFirstOrThrow({ where: { taskId: daily.body.taskId } })
  await db.dailyCheckIn.update({ where: { id: previousCheckIn.id }, data: { date: new Date('2020-01-01T00:00:00Z') } })
  list = await request(`${path}/today`, { token })
  assert(list.body.daily.some((item) => item.taskId === daily.body.taskId))
  assert.equal((await request(`${path}/${daily.body.taskId}/complete`, { token, method: 'PATCH', body: {} })).status, 200)
  assert.equal(await db.dailyCheckIn.count({ where: { taskId: daily.body.taskId } }), 2)
  assert.equal((await request(`${path}/${daily.body.taskId}`, { token, method: 'DELETE' })).status, 200)
  assert.equal(await db.dailyCheckIn.count({ where: { taskId: daily.body.taskId } }), 2)
  const removed = await request(`${path}/${regular.body.taskId}`, { token, method: 'DELETE' })
  assert.equal(removed.status, 200)
  assert.equal((await db.task.findUnique({ where: { id: regular.body.taskId } })).status, 'REMOVED')
  list = await request(`${path}/today`, { token })
  assert(!Object.values(list.body).flat().some((item) => item.taskId === regular.body.taskId))
  assert.equal((await request(`${path}/today`, { token: other })).status, 403)
  const encodedChild = `%${child.charCodeAt(0).toString(16)}${child.slice(1)}`
  assert.equal((await request(`/children/${encodedChild}/tasks/today`, { token: other })).status, 400)
  assert.equal((await request('/children/not-a-ulid/tasks', { token, method: 'POST', body: { title: '非法档案', subject: 'MATH' } })).status, 400)
  assert.equal((await request(path, { base: taskUrl, token, method: 'POST', body: { title: '直连', subject: 'MATH' } })).status, 401)
})

afterAll(async () => {
  await db.$disconnect()
})

test('任务创建与完成事件携带类型和上海计划日期', async () => {
  const { default: amqp } = await import('amqplib')
  const connection = await amqp.connect(process.env.RABBITMQ_URL ?? 'amqp://localhost:5672')
  const channel = await connection.createChannel()
  try {
    const queue = await channel.assertQueue('', { exclusive: true, autoDelete: true })
    await channel.bindQueue(queue.queue, 'learna.events', 'task.#')
    const events = []
    await channel.consume(queue.queue, (message) => {
      if (message) {
        events.push(JSON.parse(message.content.toString()))
        channel.ack(message)
      }
    })
    const token = await makeAccount()
    const child = await makeChild(token)
    const path = `/children/${child}/tasks`
    const created = await request(path, { token, method: 'POST', body: { title: '事件测试', subject: 'MATH' } })
    assert.equal(created.status, 201)
    const result = await request(`${path}/${created.body.taskId}/complete`, { token, method: 'PATCH', body: {} })
    assert.equal(result.status, 200)
    const deadline = Date.now() + 5000
    while (events.filter((event) => event.payload?.taskId === created.body.taskId).length < 2 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
    const createdEvent = events.find((event) => event.eventType === 'task.task-created.v1' && event.payload?.taskId === created.body.taskId)
    const completedEvent = events.find((event) => event.eventType === 'task.task-completed.v1' && event.payload?.taskId === created.body.taskId)
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
    assert.equal(createdEvent?.childId, child)
    assert.equal(createdEvent?.payload.type, 'REGULAR')
    assert.equal(createdEvent?.payload.planDate, today)
    assert.equal(createdEvent?.payload.source, 'MANUAL')
    assert.equal(completedEvent?.payload.isOverdue, false)
    const options = { token, method: 'POST', headers: { 'idempotency-key': `event-${randomUUID()}` }, body: { items: [{ title: '照片作业', subject: 'MATH' }] } }
    const batch = await request(`${path}/from-photo`, options)
    assert.equal(batch.status, 201)
    assert.deepEqual((await request(`${path}/from-photo`, options)).body.taskIds, batch.body.taskIds)
    const batchDeadline = Date.now() + 5000
    while (!events.some((event) => event.eventType === 'task.tasks-created-from-photo.v1' && event.childId === child) && Date.now() < batchDeadline) {
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
    const batchEvents = events.filter((event) => event.eventType === 'task.tasks-created-from-photo.v1' && event.childId === child)
    assert.equal(batchEvents.length, 1)
    assert.deepEqual(batchEvents[0].payload, { childId: child, taskIds: batch.body.taskIds })
    const photoEvent = events.find((event) => event.eventType === 'task.task-created.v1' && event.payload?.taskId === batch.body.taskIds[0])
    assert.equal(photoEvent?.payload.source, 'PHOTO')
    const daily = await request(path, { token, method: 'POST', body: { title: '事件打卡', subject: 'ENGLISH', type: 'DAILY' } })
    assert.equal(daily.status, 201)
    assert.equal((await request(`${path}/${daily.body.taskId}/complete`, { token, method: 'PATCH', body: {} })).status, 200)
    assert.equal((await request(`${path}/${daily.body.taskId}`, { token, method: 'DELETE' })).status, 200)
    const dailyDeadline = Date.now() + 5000
    while (events.filter((event) => event.payload?.taskId === daily.body.taskId).length < 4 && Date.now() < dailyDeadline) {
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
    const dailyEvents = events.filter((event) => event.payload?.taskId === daily.body.taskId)
    const checkInEvent = dailyEvents.find((event) => event.eventType === 'task.daily-check-in-recorded.v1')
    const removeEvent = dailyEvents.find((event) => event.eventType === 'task.task-removed.v1')
    assert.equal(checkInEvent?.payload.date, today)
    assert.equal(checkInEvent?.childId, child)
    assert.equal(removeEvent?.payload.type, 'DAILY')
    assert(dailyEvents.some((event) => event.eventType === 'task.task-completed.v1' && event.payload.type === 'DAILY'))
  } finally {
    await connection.close()
  }
})

test('AC-011：批量确认时无效条目全部拒绝，有效条目一次创建', async () => {
  const token = await makeAccount()
  const child = await makeChild(token)
  const path = `/children/${child}/tasks`
  const invalid = await request(`${path}/from-photo`, { token, method: 'POST', headers: { 'idempotency-key': 'invalid-test' }, body: { items: [{ title: '数学', subject: 'MATH' }, { title: '未知', subject: null }] } })
  assert.equal(invalid.status, 400)
  assert.equal(await db.task.count({ where: { childId: child } }), 0)
  const valid = await request(`${path}/from-photo`, { token, method: 'POST', headers: { 'idempotency-key': 'valid-test' }, body: { items: [{ title: '数学', subject: 'MATH' }, { title: '英语', subject: 'ENGLISH' }] } })
  assert.equal(valid.status, 201)
  assert.equal(valid.body.taskIds.length, 2)
  assert.equal(await db.task.count({ where: { childId: child } }), 2)
  const replay = await request(`${path}/from-photo`, { token, method: 'POST', headers: { 'idempotency-key': 'valid-test' }, body: { items: [{ title: '数学', subject: 'MATH' }, { title: '英语', subject: 'ENGLISH' }] } })
  assert.deepEqual(replay.body.taskIds, valid.body.taskIds)
  const conflict = await request(`${path}/from-photo`, { token, method: 'POST', headers: { 'idempotency-key': 'valid-test' }, body: { items: [{ title: '不同任务', subject: 'MATH' }] } })
  assert.equal(conflict.status, 409)
  assert.equal(await db.task.count({ where: { childId: child } }), 2)
})

test('拍照上传缺文件时返回错误，越权请求不会创建任务', async () => {
  const token = await makeAccount()
  const other = await makeAccount()
  const child = await makeChild(token)
  const path = `/children/${child}/tasks/photo-draft`
  const missing = await fetch(gateway + '/api/v1' + path, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: new FormData() })
  assert.equal(missing.status, 400)
  assert.equal((await missing.json()).type, 'TASK_PHOTO_INVALID')
  const oversized = new FormData()
  oversized.append('image', new Blob([Buffer.alloc(2_500_001)], { type: 'image/jpeg' }), 'large.jpg')
  const tooLarge = await fetch(gateway + '/api/v1' + path, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: oversized })
  assert.equal(tooLarge.status, 413)
  const denied = await fetch(gateway + '/api/v1' + path, { method: 'POST', headers: { authorization: `Bearer ${other}` }, body: new FormData() })
  assert.equal(denied.status, 403)
  assert.equal(await db.task.count({ where: { childId: child } }), 0)
})

test('AC-056：并发占用只有一台成功，同设备可重入，仅持有设备可释放', async () => {
  const token = await makeAccount()
  const child = await makeChild(token)
  const path = `/children/${child}/tasks`
  const task = await request(path, { token, method: 'POST', body: { title: '专注任务', subject: 'MATH' } })
  const occupancy = `${path}/${task.body.taskId}/occupancy`
  const results = await Promise.all(['device-a', 'device-b'].map((deviceId) => request(occupancy, { token, method: 'POST', body: { deviceId } })))
  assert.deepEqual(results.map((item) => item.status).sort(), [200, 409])
  const winner = results.find((item) => item.status === 200).body.deviceId
  const leaseId = results.find((item) => item.status === 200).body.leaseId
  const loser = winner === 'device-a' ? 'device-b' : 'device-a'
  assert.equal(results.find((item) => item.status === 409).body.deviceId, winner)
  assert.equal((await request(occupancy, { token, method: 'POST', body: { deviceId: winner } })).status, 200)
  assert.equal((await request(occupancy, { token, method: 'DELETE', body: { deviceId: loser, leaseId } })).status, 409)
  assert.equal((await request(occupancy, { token, method: 'DELETE', body: { deviceId: winner, leaseId } })).status, 200)
  assert.equal((await request(occupancy, { token, method: 'POST', body: { deviceId: loser } })).status, 200)
})

test('每日任务今天完成后不可再占用，次日可重新获取', async () => {
  const token = await makeAccount()
  const child = await makeChild(token)
  const path = `/children/${child}/tasks`
  const daily = await request(path, { token, method: 'POST', body: { title: '每日专注', subject: 'MATH', type: 'DAILY' } })
  const taskId = daily.body.taskId
  assert.equal((await request(`${path}/${taskId}/complete`, { token, method: 'PATCH', body: {} })).status, 200)
  const occupancy = `${path}/${taskId}/occupancy`
  const blocked = await request(occupancy, { token, method: 'POST', body: { deviceId: 'device-a' } })
  assert.equal(blocked.status, 409)
  assert.equal(blocked.body.type, 'TASK_NOT_AVAILABLE')
  const checkIn = await db.dailyCheckIn.findFirstOrThrow({ where: { taskId } })
  await db.dailyCheckIn.update({ where: { id: checkIn.id }, data: { date: new Date('2020-01-01T00:00:00Z') } })
  assert.equal((await request(occupancy, { token, method: 'POST', body: { deviceId: 'device-a' } })).status, 200)
})

test('家长主动解除占用后旧凭据失效，不能解除新的占用', async () => {
  const token = await makeAccount()
  const other = await makeAccount()
  const child = await makeChild(token)
  const path = `/children/${child}/tasks`
  const created = await request(path, { token, method: 'POST', body: { title: '设备恢复', subject: 'MATH' } })
  const occupancy = `${path}/${created.body.taskId}/occupancy`
  const first = await request(occupancy, { token, method: 'POST', body: { deviceId: 'device-a' } })
  const leaseId = first.body.leaseId
  assert.equal((await request(occupancy, { token })).body.occupancy.leaseId, leaseId)
  assert.equal((await request(`${occupancy}/force-release`, { token: other, method: 'POST', body: { leaseId } })).status, 403)
  assert.equal((await request(`${occupancy}/force-release`, { token, method: 'POST', body: { leaseId } })).status, 200)
  const staleBeforeReacquire = await request(`${path}/${created.body.taskId}/complete`, { token, method: 'PATCH', body: { leaseId } })
  assert.equal(staleBeforeReacquire.status, 409)
  const second = await request(occupancy, { token, method: 'POST', body: { deviceId: 'device-a' } })
  assert.notEqual(second.body.leaseId, leaseId)
  assert.equal((await request(occupancy, { token, method: 'DELETE', body: { deviceId: 'device-a', leaseId } })).status, 409)
  assert.equal((await request(`${occupancy}/force-release`, { token, method: 'POST', body: { leaseId } })).status, 409)
  assert.equal((await request(occupancy, { token })).body.occupancy.leaseId, second.body.leaseId)
  assert.equal((await request(`${path}/${created.body.taskId}/complete`, { token, method: 'PATCH', body: { leaseId } })).status, 409)
  assert.equal((await request(`${path}/${created.body.taskId}/complete`, { token, method: 'PATCH', body: {} })).status, 409)
  assert.equal((await request(`${path}/${created.body.taskId}/complete`, { token, method: 'PATCH', body: { leaseId: second.body.leaseId } })).status, 200)
  assert.equal((await request(occupancy, { token })).body.occupancy, null)
})

test('拍照批量并发重试只创建一批任务', async () => {
  const token = await makeAccount()
  const child = await makeChild(token)
  const path = `/children/${child}/tasks/from-photo`
  const options = {
    token, method: 'POST', headers: { 'idempotency-key': `concurrent-${randomUUID()}` },
    body: { items: [{ title: '作业一', subject: 'MATH' }, { title: '作业二', subject: 'ENGLISH' }] },
  }
  const results = await Promise.all(Array.from({ length: 5 }, () => request(path, options)))
  assert(results.every((result) => result.status === 201))
  for (const result of results) {
    assert.deepEqual(result.body.taskIds, results[0].body.taskIds)
  }
  assert.equal(await db.task.count({ where: { childId: child } }), 2)
})

test('今日任务按照实际创建时间排序，时间相同再按标识排序', async () => {
  const token = await makeAccount()
  const child = await makeChild(token)
  const path = `/children/${child}/tasks`
  const first = await request(path, { token, method: 'POST', body: { title: '先建', subject: 'MATH' } })
  const second = await request(path, { token, method: 'POST', body: { title: '后建', subject: 'MATH' } })
  // 人为反转创建时间，避免 ULID 的时间顺序掩盖排序错误。
  await db.task.update({ where: { id: first.body.taskId }, data: { createdAt: new Date('2024-01-02T00:00:00Z') } })
  await db.task.update({ where: { id: second.body.taskId }, data: { createdAt: new Date('2024-01-01T00:00:00Z') } })
  const list = await request(`${path}/today`, { token })
  assert.deepEqual(list.body.today.map((task) => task.taskId), [second.body.taskId, first.body.taskId])
  await db.task.update({ where: { id: first.body.taskId }, data: { createdAt: new Date('2024-01-01T00:00:00Z') } })
  const tied = await request(`${path}/today`, { token })
  assert.deepEqual(tied.body.today.map((task) => task.taskId), [first.body.taskId, second.body.taskId].sort())
})
