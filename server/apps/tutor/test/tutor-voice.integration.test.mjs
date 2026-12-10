/**
 * C 步语音：上传 → 转写 → 可编辑草稿。
 *
 * 走真实 tutor 服务，ASR 用缺省替身（ASR_PROVIDER=fake）：这条链路要验的是
 * 「录音怎么变成草稿文本、失败怎么说、重试会不会重复计费」，识别质量由真实供应商实测负责。
 */
import { afterAll, describe, expect, it } from 'vitest'
import {
  gateway,
  makeAccount,
  makeChild,
  request,
  tutorDb,
  uploadAudio,
} from './support.mjs'
import { FAKE_TRANSCRIPTION_TEXT } from '../src/tutor/transcription/providers/fake-asr.js'

afterAll(async () => {
  await tutorDb.$disconnect()
})

describe('C 语音转写', () => {
  it('AC-041 录音转写返回可编辑草稿文本，不代发消息', async () => {
    const token = await makeAccount('s8voice')
    const childId = await makeChild(token)
    const uploaded = await uploadAudio(token, childId)
    expect(uploaded.status).toBe(201)

    const transcribed = await request(`/children/${childId}/tutor-audio/${uploaded.body.audioId}/transcription`, {
      token,
      method: 'POST',
    })
    expect(transcribed.status).toBe(200)
    expect(transcribed.body.text).toBe(FAKE_TRANSCRIPTION_TEXT)
    const records = await tutorDb.llmCall.findMany({ where: { purpose: 'asr', requestPayload: { path: ['audioId'], equals: uploaded.body.audioId } } })
    expect(records).toHaveLength(1)
    expect(records[0]).toMatchObject({ provider: 'fake-asr', status: 'OK', responsePayload: { text: FAKE_TRANSCRIPTION_TEXT } })
    expect(JSON.stringify(records[0].requestPayload)).not.toContain('speech')
    expect(records[0].traceId).toBeTruthy()

    // 只返回文本：草稿要由孩子确认后才发，服务端不能顺手写进会话
    const sessions = await request(`/children/${childId}/tutor/sessions`, { token })
    expect(sessions.body.items).toHaveLength(0)
  })

  it('同一条录音重复转写不再调供应商，返回原来的草稿', async () => {
    const token = await makeAccount('s8voiceidem')
    const childId = await makeChild(token)
    const uploaded = await uploadAudio(token, childId)
    const path = `/children/${childId}/tutor-audio/${uploaded.body.audioId}/transcription`

    const first = await request(path, { token, method: 'POST' })
    expect(first.status).toBe(200)
    const afterFirst = await tutorDb.tutorMedia.findUniqueOrThrow({ where: { mediaId: uploaded.body.audioId } })

    const second = await request(path, { token, method: 'POST' })
    expect(second.status).toBe(200)
    expect(second.body.text).toBe(first.body.text)

    const afterSecond = await tutorDb.tutorMedia.findUniqueOrThrow({ where: { mediaId: uploaded.body.audioId } })
    // 转写时刻不变 = 第二次没有重新识别（真实供应商那里就是没再计费一次）
    expect(afterSecond.transcribedAt?.getTime()).toBe(afterFirst.transcribedAt?.getTime())
    expect(afterSecond.transcriptProvider).toBe('fake-asr')
  })

  it('别人的录音一律 404，不泄漏存在性', async () => {
    const ownerToken = await makeAccount('s8voiceowner')
    const ownerChild = await makeChild(ownerToken)
    const uploaded = await uploadAudio(ownerToken, ownerChild)

    const strangerToken = await makeAccount('s8voicestranger')
    const strangerChild = await makeChild(strangerToken)
    const response = await request(
      `/children/${strangerChild}/tutor-audio/${uploaded.body.audioId}/transcription`,
      { token: strangerToken, method: 'POST' },
    )
    expect(response.status).toBe(404)
    expect(response.body.type).toBe('TUTOR_AUDIO_NOT_FOUND')
  })

  it('录音不存在时 404，而不是空文本成功', async () => {
    const token = await makeAccount('s8voicemissing')
    const childId = await makeChild(token)
    const response = await request(`/children/${childId}/tutor-audio/01J0NOSUCH00000000000000/transcription`, {
      token,
      method: 'POST',
    })
    expect(response.status).toBe(404)
    expect(response.body.type).toBe('TUTOR_AUDIO_NOT_FOUND')
  })

  it('绕过网关直连服务不行：缺可信网关凭据一律 401', async () => {
    const token = await makeAccount('s8voicedirect')
    const childId = await makeChild(token)
    // 带上合法 JWT 也不行：归属校验必须在网关做，服务只认网关注入的内部令牌
    const response = await fetch(
      `${process.env.TUTOR_URL ?? 'http://localhost:3008'}/children/${childId}/tutor-audio/x/transcription`,
      { method: 'POST', headers: { authorization: `Bearer ${token}` } },
    )
    expect(response.status).toBe(401)
    expect((await response.json()).type).toBe('TUTOR_INTERNAL_UNAUTHORIZED')
    expect(gateway).toBeTruthy()
  })
})
