/**
 * 错题本接口客户端（S5）。
 *
 * 约定与 grading-api 一致：401 由 apiFetch 统一刷新重试，网络断走 NetworkLostError，
 * 业务失败走 ApiError；页面只负责把这两类翻译成人话。
 */
import type {
  CreateMistakeCollectionRequest,
  CreateMistakeCollectionResponse,
  ListMistakesResponse,
  MistakeCollectionView,
  MistakeDetailView,
  MistakeSubject,
  RecognizeMistakePhotoResponse,
  SearchMistakesResponse,
  UploadMistakePhotoResponse,
} from '@learna/contracts'
import * as FileSystem from 'expo-file-system/legacy'
import { Platform } from 'react-native'
import { API_BASE_URL, ApiError, NetworkLostError, apiFetch, refreshSession } from './api'
import { currentAccessToken } from './tokens'

function base(childId: string): string {
  return `/api/v1/children/${encodeURIComponent(childId)}`
}

/**
 * 上传一张待收录的题图。
 *
 * 与批改图一样必须走原生 multipart：RN 的 FormData 不接受 `{uri,name,type}` 伪对象，
 * 直接 append 会在请求发出前就抛错，表现为「网络错误」。
 */
export async function uploadMistakePhoto(
  childId: string,
  uri: string,
): Promise<UploadMistakePhotoResponse> {
  const url = `${API_BASE_URL}${base(childId)}/mistake-photos`
  const send = async (token: string | null) => {
    try {
      if (Platform.OS === 'web') {
        // 浏览器裁剪结果是 Blob URL，原生文件上传模块不可用。
        const source = await fetch(uri)
        const file = await source.blob()
        const form = new FormData()
        form.append('image', file, 'mistake.jpg')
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
      console.warn('[mistake] 上传失败', error instanceof Error ? error.message : String(error))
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
  return JSON.parse(response.body) as UploadMistakePhotoResponse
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

/** 单题识别：只识别题干与作答，不判对错。低置信度由页面做「可编辑草稿」。 */
export function recognizeMistakePhoto(
  childId: string,
  photoId: string,
): Promise<RecognizeMistakePhotoResponse> {
  return apiFetch<RecognizeMistakePhotoResponse>(
    `${base(childId)}/mistake-photos/${encodeURIComponent(photoId)}/recognize`,
    { method: 'POST' },
  )
}

/**
 * 创建收录操作。
 *
 * Idempotency-Key 由调用方生成并持久到本次流程里：断网重试只能产出一份操作，
 * 否则会把同一道题重复收进错题本（虽然去重会兜住，但会多出无意义的来源记录）。
 */
export function createMistakeCollection(
  childId: string,
  request: CreateMistakeCollectionRequest,
  requestKey: string,
): Promise<CreateMistakeCollectionResponse> {
  return apiFetch<CreateMistakeCollectionResponse>(`${base(childId)}/mistake-collections`, {
    method: 'POST',
    body: request,
    headers: { 'Idempotency-Key': requestKey },
  })
}

/** 逐题结果靠轮询这个接口取，202 之后不能假设已成功。 */
export function fetchMistakeCollection(
  childId: string,
  collectionId: string,
): Promise<MistakeCollectionView> {
  return apiFetch<MistakeCollectionView>(
    `${base(childId)}/mistake-collections/${encodeURIComponent(collectionId)}`,
  )
}

/** 错题列表：游标分页，新到旧。 */
export function listMistakes(
  childId: string,
  options: { subject?: MistakeSubject | null; cursor?: string | null; limit?: number } = {},
): Promise<ListMistakesResponse> {
  const params = new URLSearchParams()
  if (options.subject) params.set('subject', options.subject)
  if (options.cursor) params.set('cursor', options.cursor)
  if (options.limit) params.set('limit', String(options.limit))
  const query = params.toString()
  return apiFetch<ListMistakesResponse>(`${base(childId)}/mistakes${query ? `?${query}` : ''}`)
}

/** 详情：图片地址是短时效签名链接，过期后必须重新查这个接口换取。 */
export function fetchMistake(childId: string, mistakeId: string): Promise<MistakeDetailView> {
  return apiFetch<MistakeDetailView>(
    `${base(childId)}/mistakes/${encodeURIComponent(mistakeId)}`,
  )
}

/** 相似题检索（R 小步）：返回命中的语义块与父题摘要。 */
export function searchMistakes(
  childId: string,
  query: string,
  limit = 10,
): Promise<SearchMistakesResponse> {
  const params = new URLSearchParams({ q: query, limit: String(limit) })
  return apiFetch<SearchMistakesResponse>(`${base(childId)}/mistake-search?${params.toString()}`)
}
