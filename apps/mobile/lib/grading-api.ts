/** 批改接口客户端：上传、建报告、轮询读取、历史列表、调框、申诉。 */
import type {
  AdjustGradingFrameRequest,
  AdjustGradingFrameResponse,
  CreateGradingAppealRequest,
  CreateGradingAppealResponse,
  CreateGradingReportRequest,
  CreateGradingReportResponse,
  GradingReportView,
  GpuGradingPreview,
  SaveGpuGradingDraftRequest,
  LatestGpuGradingPreview,
  ConfirmGpuGradingPreviewRequest,
  ListGradingReportsResponse,
  UploadGradingImageResponse,
} from '@learna/contracts'
import * as FileSystem from 'expo-file-system/legacy'
import { Platform } from 'react-native'
import { API_BASE_URL, ApiError, NetworkLostError, apiFetch, refreshSession } from './api'
import { currentAccessToken } from './tokens'

function base(childId: string): string {
  return `/api/v1/children/${encodeURIComponent(childId)}/grading-reports`
}

/** 仅查看待复核预览，不会创建批改报告。 */
export function previewGradingImage(childId: string, imageId: string, source?: 'original' | 'preserve-edges'): Promise<GpuGradingPreview> {
  return apiFetch<GpuGradingPreview>(
    `/api/v1/children/${encodeURIComponent(childId)}/grading-images/${encodeURIComponent(imageId)}/gpu-preview`,
    { method: 'POST', ...(source ? { body: { source } } : {}) },
  )
}

function previewPath(childId: string, imageId: string, previewId: string): string {
  return `/api/v1/children/${encodeURIComponent(childId)}/grading-images/${encodeURIComponent(imageId)}/gpu-preview/${encodeURIComponent(previewId)}`
}

export function readGradingPreview(childId: string, imageId: string, previewId: string): Promise<GpuGradingPreview> {
  return apiFetch<GpuGradingPreview>(previewPath(childId, imageId, previewId))
}

export function latestGradingPreview(childId: string): Promise<LatestGpuGradingPreview> {
  return apiFetch<LatestGpuGradingPreview>(
    `/api/v1/children/${encodeURIComponent(childId)}/grading-images/gpu-preview-latest`,
  )
}

export function saveGradingPreviewDraft(
  childId: string, imageId: string, previewId: string, request: SaveGpuGradingDraftRequest,
): Promise<{ revision: number }> {
  return apiFetch<{ revision: number }>(previewPath(childId, imageId, previewId), { method: 'PATCH', body: request })
}

/** 仅在用户明确核对整页后创建报告；同一预览的重试使用相同幂等键。 */
export function confirmGradingPreview(
  childId: string, imageId: string, previewId: string, request: ConfirmGpuGradingPreviewRequest,
): Promise<CreateGradingReportResponse> {
  return apiFetch<CreateGradingReportResponse>(`${previewPath(childId, imageId, previewId)}/confirm`, {
    method: 'POST', body: request, headers: { 'Idempotency-Key': `gpu-confirm:${previewId}` },
  })
}

/**
 * 上传一张图（相机/相册拿到的本地 uri）。
 *
 * 为什么不用 fetch + FormData：RN 新版的 FormData 只接受真正的 Blob/File，
 * append 一个 `{uri, name, type}` 伪对象会在请求发出前就抛
 * "Unsupported FormDataPart implementation"，表现像是网络错误。
 * 这里改用文件系统的原生 multipart 上传，401 仍按会话策略刷新后重试一次。
 */
export async function uploadGradingImage(
  childId: string,
  uri: string,
): Promise<UploadGradingImageResponse> {
  const url = `${API_BASE_URL}/api/v1/children/${encodeURIComponent(childId)}/grading-images`
  const send = async (token: string | null) => {
    try {
      if (Platform.OS === 'web') {
        // 浏览器选择器提供 Blob URL，原生文件上传模块在 Web 不可用。
        const source = await fetch(uri)
        const file = await source.blob()
        const form = new FormData()
        form.append('image', file, 'page.jpg')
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
      console.warn('[upload] 传输失败', error instanceof Error ? error.message : String(error))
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
  return JSON.parse(response.body) as UploadGradingImageResponse
}

/** 原生上传拿不到 Response 对象，这里按 problem+json 自己解。 */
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

/** 建报告必须带幂等键：断网重试只能产出一份报告。 */
export function createGradingReport(
  childId: string,
  request: CreateGradingReportRequest,
  requestKey: string,
): Promise<CreateGradingReportResponse> {
  return apiFetch<CreateGradingReportResponse>(base(childId), {
    method: 'POST',
    body: request,
    headers: { 'Idempotency-Key': requestKey },
  })
}

/** 复用原报告重新批改；重复请求不会创建新报告。 */
export function retryGradingReport(childId: string, reportId: string): Promise<CreateGradingReportResponse> {
  return apiFetch<CreateGradingReportResponse>(`${base(childId)}/${encodeURIComponent(reportId)}/retry`, {
    method: 'POST',
  })
}

export function fetchGradingReport(childId: string, reportId: string): Promise<GradingReportView> {
  return apiFetch<GradingReportView>(`${base(childId)}/${encodeURIComponent(reportId)}`)
}

/** 历史报告：新到旧，游标分页。 */
export function listGradingReports(childId: string, cursor?: string | null): Promise<ListGradingReportsResponse> {
  const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''
  return apiFetch<ListGradingReportsResponse>(`${base(childId)}${query}`)
}

export function adjustGradingFrame(
  childId: string,
  reportId: string,
  frameId: string,
  request: AdjustGradingFrameRequest,
): Promise<AdjustGradingFrameResponse> {
  return apiFetch<AdjustGradingFrameResponse>(
    `${base(childId)}/${encodeURIComponent(reportId)}/frames/${encodeURIComponent(frameId)}`,
    { method: 'PATCH', body: request },
  )
}

export function createGradingAppeal(
  childId: string,
  reportId: string,
  frameId: string,
  request: CreateGradingAppealRequest,
): Promise<CreateGradingAppealResponse> {
  return apiFetch<CreateGradingAppealResponse>(
    `${base(childId)}/${encodeURIComponent(reportId)}/frames/${encodeURIComponent(frameId)}/appeals`,
    { method: 'POST', body: request },
  )
}
