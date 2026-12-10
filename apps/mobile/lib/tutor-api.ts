/**
 * 小书童接口客户端（S8 D 步）。
 *
 * 与 review-api/mistake-api 同一套约定：401 由 apiFetch 静默刷新重试，断网走 NetworkLostError，
 * 业务失败走 ApiError，页面只把这两类翻成人话。
 *
 * 三条与后端对齐的细节：
 * ① 发消息/建会话带 `Idempotency-Key`：弱网重试不会多出一条孩子消息；
 * ② 消息列表默认给**最新一页**，更早的用 `beforeMessageId` 上滑补齐（后端 D 步新增）；
 * ③ 转写只回文本：草稿要不要发由孩子决定，这里绝不代发（AC-041）。
 */
import type {
  CreateTutorSessionRequest,
  CreateTutorSessionResponse,
  ListTutorMessagesResponse,
  ListTutorSessionsResponse,
  SendTutorMessageRequest,
  SendTutorMessageResponse,
  TutorAudioUploadResponse,
  TutorImageUploadResponse,
  TutorSessionDetail,
  TutorTranscriptionResponse,
} from '@learna/contracts'
import * as FileSystem from 'expo-file-system/legacy'
import { API_BASE_URL, ApiError, NetworkLostError, apiFetch, refreshSession } from './api'
import { currentAccessToken } from './tokens'
import { safeAnimationBridgeHeaders } from './safe-animation-capability'

function base(childId: string): string {
  return `/api/v1/children/${encodeURIComponent(childId)}`
}

/**
 * 建会话。FOCUS_HELP 传任务快照，服务端对同任务未关闭会话直接复用（拍板 #1）；
 * 幂等键由页面持有一份，重进页面不会多开一个空会话。
 */
export function createTutorSession(
  childId: string,
  body: CreateTutorSessionRequest,
  idempotencyKey: string,
): Promise<CreateTutorSessionResponse> {
  return apiFetch<CreateTutorSessionResponse>(`${base(childId)}/tutor/sessions`, {
    method: 'POST',
    body,
    headers: { 'idempotency-key': idempotencyKey },
  })
}

export function listTutorSessions(childId: string, cursor?: string): Promise<ListTutorSessionsResponse> {
  const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''
  return apiFetch<ListTutorSessionsResponse>(`${base(childId)}/tutor/sessions${query}`)
}

export function fetchTutorSession(childId: string, sessionId: string): Promise<TutorSessionDetail> {
  return apiFetch<TutorSessionDetail>(`${base(childId)}/tutor/sessions/${encodeURIComponent(sessionId)}`)
}

/**
 * 消息分页：`afterMessageId` 取更新的（轮询补新消息）、`beforeMessageId` 取更早的（上滑翻历史）。
 * 都不传拿最新一页——进对话要从眼前这句看起。
 */
export function listTutorMessages(
  childId: string,
  sessionId: string,
  options: { afterMessageId?: string; beforeMessageId?: string; limit?: number } = {},
): Promise<ListTutorMessagesResponse> {
  const params = new URLSearchParams()
  if (options.afterMessageId) params.set('afterMessageId', options.afterMessageId)
  if (options.beforeMessageId) params.set('beforeMessageId', options.beforeMessageId)
  if (options.limit) params.set('limit', String(options.limit))
  const query = params.size > 0 ? `?${params.toString()}` : ''
  return apiFetch<ListTutorMessagesResponse>(
    `${base(childId)}/tutor/sessions/${encodeURIComponent(sessionId)}/messages${query}`,
    { headers: safeAnimationBridgeHeaders() },
  )
}

/** 订阅在途回复的完整快照；断线后由既有消息轮询兜底，不重复发送问题。 */
export function subscribeTutorReply(
  childId: string,
  sessionId: string,
  onSnapshot: (snapshot: { messageId: string | null; partial: { text: string; fullSolution: string } | null; replyStatus: string | null }) => void,
): () => void {
  const request = new XMLHttpRequest()
  let consumed = 0
  let pending = ''
  request.open('GET', `${API_BASE_URL}${base(childId)}/tutor/sessions/${encodeURIComponent(sessionId)}/reply-stream`)
  const token = currentAccessToken()
  if (token) request.setRequestHeader('Authorization', `Bearer ${token}`)
  for (const [name, value] of Object.entries(safeAnimationBridgeHeaders())) {
    request.setRequestHeader(name, value)
  }
  request.onprogress = () => {
    pending += request.responseText.slice(consumed)
    consumed = request.responseText.length
    let end = pending.indexOf('\n\n')
    while (end >= 0) {
      const event = pending.slice(0, end)
      pending = pending.slice(end + 2)
      const data = event.split('\n').find(line => line.startsWith('data: '))
      if (data) {
        try {
          onSnapshot(JSON.parse(data.slice(6)))
        } catch {
          // 略过坏帧，消息轮询仍是最终状态的依据。
        }
      }
      end = pending.indexOf('\n\n')
    }
  }
  request.send()
  return () => request.abort()
}

/** 发消息（文字 / 题图 / 「还是不会」三选一或组合）。 */
export function sendTutorMessage(
  childId: string,
  sessionId: string,
  body: SendTutorMessageRequest,
  idempotencyKey: string,
): Promise<SendTutorMessageResponse> {
  return apiFetch<SendTutorMessageResponse>(
    `${base(childId)}/tutor/sessions/${encodeURIComponent(sessionId)}/messages`,
    { method: 'POST', body, headers: { 'idempotency-key': idempotencyKey } },
  )
}

/** 生成失败后的「再想一次」：重试同一条孩子消息，不新发一条。 */
export function retryTutorReply(
  childId: string,
  sessionId: string,
  messageId: string,
): Promise<SendTutorMessageResponse> {
  return apiFetch<SendTutorMessageResponse>(
    `${base(childId)}/tutor/sessions/${encodeURIComponent(sessionId)}/messages/${encodeURIComponent(messageId)}/reply-retry`,
    { method: 'POST' },
  )
}

/** 题图上传：必须走原生 multipart（RN 的 FormData 不接受 {uri,name,type} 伪对象）。 */
export async function uploadTutorImage(childId: string, uri: string): Promise<TutorImageUploadResponse> {
  return uploadMedia<TutorImageUploadResponse>(`${base(childId)}/tutor-images`, uri, 'image', 'image/jpeg')
}

/** 录音上传：expo-audio 录出的是 m4a，服务端按容器字节复核，声明类型只是提示。 */
export async function uploadTutorAudio(childId: string, uri: string): Promise<TutorAudioUploadResponse> {
  return uploadMedia<TutorAudioUploadResponse>(`${base(childId)}/tutor-audio`, uri, 'audio', 'audio/mp4')
}

/** 转写：只回文本，前端填进输入框等孩子确认后自己发（AC-041）。 */
export function transcribeTutorAudio(childId: string, audioId: string): Promise<TutorTranscriptionResponse> {
  return apiFetch<TutorTranscriptionResponse>(
    `${base(childId)}/tutor-audio/${encodeURIComponent(audioId)}/transcription`,
    { method: 'POST' },
  )
}

async function uploadMedia<T>(
  path: string,
  uri: string,
  fieldName: string,
  mimeType: string,
): Promise<T> {
  const url = `${API_BASE_URL}${path}`
  const send = async (token: string | null) => {
    try {
      return await FileSystem.uploadAsync(url, uri, {
        httpMethod: 'POST',
        uploadType: FileSystem.FileSystemUploadType.MULTIPART,
        fieldName,
        mimeType,
        headers: token ? { authorization: `Bearer ${token}` } : {},
      })
    } catch (error) {
      console.warn('[tutor] 上传失败', error instanceof Error ? error.message : String(error))
      throw new NetworkLostError()
    }
  }

  let response = await send(currentAccessToken())
  if (response.status === 401 && (await refreshSession()) === 'ok') {
    response = await send(currentAccessToken())
  }
  if (response.status < 200 || response.status >= 300) {
    throw new ApiError(response.status, readProblemOf(response.body))
  }
  return JSON.parse(response.body) as T
}

/** 上传失败体也是 problem+json；解析不了就退化成状态码，别让页面因为解析崩掉。 */
function readProblemOf(body: string): { status: number; type: string; title: string; detail?: string } {
  try {
    return JSON.parse(body) as { status: number; type: string; title: string; detail?: string }
  } catch {
    return { status: 0, type: 'UNKNOWN', title: '请求失败' }
  }
}
