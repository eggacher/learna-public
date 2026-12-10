/**
 * 复习接口客户端（S6 D 步）。
 *
 * 与 mistake-api 同一套约定：401 由 apiFetch 静默刷新重试，断网走 NetworkLostError，
 * 业务失败走 ApiError；页面只把这两类翻成人话。标准答案永不下发，前端无从本地判对错。
 */
import type {
  CreateReviewAttemptResponse,
  CreateReviewPracticeResponse,
  ReviewAttemptView,
  ReviewHintView,
  SubmitReviewAnswerRequest,
  SubmitReviewAnswerResponse,
  TodayReviewView,
  UploadReviewImageResponse,
} from '@learna/contracts'
import * as FileSystem from 'expo-file-system/legacy'
import { Platform } from 'react-native'
import { API_BASE_URL, ApiError, NetworkLostError, apiFetch, refreshSession } from './api'
import { currentAccessToken } from './tokens'

function base(childId: string): string {
  return `/api/v1/children/${encodeURIComponent(childId)}`
}

/** 今日计划：服务端已按当日生效上限裁剪，前端不再二次过滤。 */
export function fetchTodayReview(childId: string): Promise<TodayReviewView> {
  return apiFetch<TodayReviewView>(`${base(childId)}/reviews/today`)
}

/**
 * 为一调度项生成一道新题。
 * 幂等键由页面持有到「本次作答结束」——重试与重新进入复用同一个键，避免重复出题。
 */
export function createReviewAttempt(
  childId: string,
  scheduleId: string,
  idempotencyKey: string,
): Promise<CreateReviewAttemptResponse> {
  return apiFetch<CreateReviewAttemptResponse>(
    `${base(childId)}/reviews/${encodeURIComponent(scheduleId)}/attempts`,
    { method: 'POST', headers: { 'idempotency-key': idempotencyKey } },
  )
}

export function fetchReviewAttempt(childId: string, attemptId: string): Promise<ReviewAttemptView> {
  return apiFetch<ReviewAttemptView>(`${base(childId)}/review-attempts/${encodeURIComponent(attemptId)}`)
}

export function requestReviewHint(childId: string, attemptId: string): Promise<ReviewHintView> {
  return apiFetch<ReviewHintView>(
    `${base(childId)}/review-attempts/${encodeURIComponent(attemptId)}/hint`,
    { method: 'POST' },
  )
}

/** 提交作答：文字与图片二选一。同一 attempt 可重复提交（判不了时重交不算答错）。 */
export function submitReviewAnswer(
  childId: string,
  attemptId: string,
  body: SubmitReviewAnswerRequest,
  idempotencyKey: string,
): Promise<SubmitReviewAnswerResponse> {
  return apiFetch<SubmitReviewAnswerResponse>(
    `${base(childId)}/review-attempts/${encodeURIComponent(attemptId)}/submission`,
    { method: 'POST', body, headers: { 'idempotency-key': idempotencyKey } },
  )
}

/**
 * 纸面作答拍照上传，拿 imageId 再随提交送判定。
 * 与批改图一样必须走原生 multipart：RN 的 FormData 不接受 {uri,name,type} 伪对象。
 */
export async function uploadReviewImage(childId: string, uri: string): Promise<UploadReviewImageResponse> {
  const url = `${API_BASE_URL}${base(childId)}/review-images`
  const send = async (token: string | null) => {
    try {
      if (Platform.OS === 'web') {
        // 浏览器相册返回 Blob URL，不能调用原生文件上传模块。
        const source = await fetch(uri)
        const file = await source.blob()
        const form = new FormData()
        form.append('image', file, 'review.jpg')
        const response = await fetch(url, {
          method: 'POST', body: form, headers: token ? { authorization: `Bearer ${token}` } : {},
        })
        return { status: response.status, body: await response.text() }
      }
      return await FileSystem.uploadAsync(url, uri, {
        httpMethod: 'POST',
        uploadType: FileSystem.FileSystemUploadType.MULTIPART,
        fieldName: 'image',
        mimeType: 'image/jpeg',
        headers: token ? { authorization: `Bearer ${token}` } : {},
      })
    } catch (error) {
      console.warn('[review] 上传失败', error instanceof Error ? error.message : String(error))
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
  return JSON.parse(response.body) as UploadReviewImageResponse
}

/** 举一反三（AC-019）：同题型练习，不挂调度、不占上限。 */
export function createReviewPractice(
  childId: string,
  mistakeId: string,
  idempotencyKey: string,
): Promise<CreateReviewPracticeResponse> {
  return apiFetch<CreateReviewPracticeResponse>(`${base(childId)}/reviews/practices`, {
    method: 'POST',
    body: { mistakeId },
    headers: { 'idempotency-key': idempotencyKey },
  })
}

function readProblemOf(body: string): { status: number; type: string; title: string; detail?: string } {
  try {
    const parsed = JSON.parse(body) as { status?: number; type?: string; title?: string; detail?: string }
    return {
      status: parsed.status ?? 0,
      type: parsed.type ?? 'UNKNOWN',
      title: parsed.title ?? '请求失败',
      detail: parsed.detail,
    }
  } catch {
    return { status: 0, type: 'UNKNOWN', title: '请求失败', detail: body.slice(0, 200) }
  }
}
