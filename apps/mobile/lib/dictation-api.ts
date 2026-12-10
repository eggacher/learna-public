/**
 * 听写接口客户端（S13 D4 + S14）：建任务（词表快照冻结）、打字结果回传、纸笔拍照批改。
 * 与 tutor-api 同一套约定：401 由 apiFetch 静默刷新重试，业务失败走 ApiError。
 */
import type {
  CreateDictationTaskRequest,
  DictationTaskCreated,
  DictationResultRequest,
  DictationResultResponse,
  DictationGradeResponse,
  DictationRecordView,
} from '@learna/contracts'
import { apiFetch } from './api'

function base(childId: string): string {
  return `/api/v1/children/${encodeURIComponent(childId)}`
}

/** 点词表卡片建听写任务；同板块未完成时后端幂等复用（reused=true）。 */
export function createDictationTask(childId: string, body: CreateDictationTaskRequest): Promise<DictationTaskCreated> {
  return apiFetch<DictationTaskCreated>(`${base(childId)}/tasks/dictation-tasks`, {
    method: 'POST',
    body,
  })
}

/** 听写页独立读取记录，解惑听写不依赖作业清单。 */
export function fetchDictationRecord(childId: string, taskId: string): Promise<DictationRecordView> {
  return apiFetch<DictationRecordView>(`${base(childId)}/tasks/${encodeURIComponent(taskId)}/dictation`)
}

/** 听写结束回传逐词结果（对错由本地规则判分；可只回实际听写的子集）。 */
export function submitDictationResult(childId: string, taskId: string, body: DictationResultRequest): Promise<DictationResultResponse> {
  return apiFetch<DictationResultResponse>(`${base(childId)}/tasks/${encodeURIComponent(taskId)}/dictation-result`, {
    method: 'POST',
    body,
  })
}

/**
 * 纸笔听写拍照批改（S14）：照片 + 实际听的有序 entryId 列表 →
 * 服务端 VLM 转写 + 规则判对 → 交卷并返回逐词成绩。
 * 图片上传与 task/photo 同范式：RN FormData 只接受 bytes 回调式 filePart。
 */
export async function gradeDictationPaper(
  childId: string,
  taskId: string,
  imageParts: { name: string; type: string; bytes: () => Promise<Uint8Array> }[],
  entryIds: string[],
): Promise<DictationGradeResponse> {
  const form = new FormData()
  // 多页按拍照顺序上传，服务端据此接着上一页继续编号
  for (const imagePart of imageParts) {
    form.append('images', imagePart as unknown as Blob)
  }
  form.append('entryIds', JSON.stringify(entryIds))
  return apiFetch<DictationGradeResponse>(`${base(childId)}/tasks/${encodeURIComponent(taskId)}/dictation-grade`, {
    method: 'POST',
    body: form,
  })
}
