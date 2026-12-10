/**
 * S9 A 步：设备注册/解绑（拍板 #4、#5）。
 * 覆盖：首次注册 201、重复上报刷新 200、换账号迁移绑定、登出解绑幂等、越权隔离、字段校验。
 */
import { describe, expect, it } from 'vitest'
import {
  listDevices,
  makeAccount,
  makeRegistrationId,
  registerDevice,
  unregisterDevice,
} from './support.mjs'

describe('S9 设备注册与解绑', () => {
  it('首次上报 201，同 RegistrationID 重复上报刷新心跳 200 且不新增绑定', async () => {
    const token = await makeAccount()
    const registrationId = makeRegistrationId()

    const first = await registerDevice(token, registrationId)
    expect(first.status).toBe(201)
    expect(first.body.refreshed).toBe(false)

    const again = await registerDevice(token, registrationId)
    expect(again.status).toBe(200)
    expect(again.body.refreshed).toBe(true)
    expect(again.body.deviceId).toBe(first.body.deviceId)

    const list = await listDevices(token)
    expect(list.status).toBe(200)
    expect(list.body.items).toHaveLength(1)
    expect(list.body.items[0].registrationId).toBe(registrationId)
    expect(list.body.items[0].platform).toBe('ANDROID')
  })

  it('同一台设备换账号登录：绑定迁移到新账号，旧账号列表里消失', async () => {
    const oldToken = await makeAccount()
    const newToken = await makeAccount()
    const registrationId = makeRegistrationId()

    expect((await registerDevice(oldToken, registrationId)).status).toBe(201)
    const migrated = await registerDevice(newToken, registrationId, 'IOS')
    expect(migrated.status).toBe(200)
    expect(migrated.body.refreshed).toBe(true)

    const oldList = await listDevices(oldToken)
    expect(oldList.body.items).toHaveLength(0)
    const newList = await listDevices(newToken)
    expect(newList.body.items).toHaveLength(1)
    expect(newList.body.items[0].platform).toBe('IOS')
  })

  it('登出解绑：软删后不再出现在列表，重复解绑仍 200 且不报错', async () => {
    const token = await makeAccount()
    const registrationId = makeRegistrationId()
    await registerDevice(token, registrationId)

    const first = await unregisterDevice(token, registrationId)
    expect(first.status).toBe(200)
    expect(first.body.unbound).toBe(true)

    const second = await unregisterDevice(token, registrationId)
    expect(second.status).toBe(200)
    expect(second.body.unbound).toBe(false)
    expect((await listDevices(token)).body.items).toHaveLength(0)
  })

  it('解绑别人的设备不生效也不报错（不泄漏设备归属）', async () => {
    const ownerToken = await makeAccount()
    const otherToken = await makeAccount()
    const registrationId = makeRegistrationId()
    await registerDevice(ownerToken, registrationId)

    const result = await unregisterDevice(otherToken, registrationId)
    expect(result.status).toBe(200)
    expect(result.body.unbound).toBe(false)
    // 真正的主人仍然有效
    expect((await listDevices(ownerToken)).body.items).toHaveLength(1)
  })

  it('幂等键：同 key 同设备重放返回同一绑定，同 key 不同设备 409', async () => {
    const token = await makeAccount()
    const registrationId = makeRegistrationId()
    const key = `idem-${registrationId}`

    const first = await registerDevice(token, registrationId, 'ANDROID', key)
    expect(first.status).toBe(201)
    const replay = await registerDevice(token, registrationId, 'ANDROID', key)
    expect(replay.status).toBe(200)
    expect(replay.body.deviceId).toBe(first.body.deviceId)

    const conflict = await registerDevice(token, makeRegistrationId(), 'ANDROID', key)
    expect(conflict.status).toBe(409)
    expect(conflict.body.type).toBe('NOTIFY_IDEMPOTENCY_CONFLICT')
  })

  it('字段校验：缺 RegistrationID、非法平台、过短标识一律 400', async () => {
    const token = await makeAccount()

    const missing = await registerDevice(token, '')
    expect(missing.status).toBe(400)
    expect(missing.body.type).toBe('NOTIFY_DEVICE_INVALID')

    const badPlatform = await registerDevice(token, makeRegistrationId(), 'WINDOWS')
    expect(badPlatform.status).toBe(400)

    const tooShort = await registerDevice(token, 'abc')
    expect(tooShort.status).toBe(400)
  })

  it('未登录访问设备接口 401', async () => {
    const result = await listDevices(undefined)
    expect(result.status).toBe(401)
  })
})
