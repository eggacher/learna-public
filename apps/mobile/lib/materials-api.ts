/**
 * 教辅资料接口客户端（S13 B 步）。
 *
 * 与 grading-api 同一套约定：401 由 apiFetch 静默刷新重试，断网走 NetworkLostError，
 * 业务失败走 ApiError。文件上传不能用 fetch + FormData（RN 的 FormData 只收 Blob，
 * append {uri,name,type} 伪对象会直接抛错），改用文件系统原生 multipart 上传。
 */
import type {
  DictatableKind,
  DictationWordlistResponse,
  MaterialDetail,
  MaterialSummary,
  MaterialUploadResponse,
} from "@learna/contracts";
import * as FileSystem from "expo-file-system/legacy";
import { Platform } from "react-native";
import { ApiError, apiFetch, API_BASE_URL, NetworkLostError, refreshSession } from "./api";
import { currentAccessToken } from "./tokens";

function base(childId: string): string {
  return `/api/v1/children/${encodeURIComponent(childId)}`;
}

/** 资料库列表（按录入时间倒序，解析状态机可见）。 */
export function fetchMaterials(childId: string): Promise<{ materials: MaterialSummary[] }> {
  return apiFetch(`${base(childId)}/materials`);
}

/** 资料详情：板块 + 条目（确认页的数据源）。 */
export function fetchMaterialDetail(childId: string, materialId: string): Promise<MaterialDetail> {
  return apiFetch(`${base(childId)}/materials/${encodeURIComponent(materialId)}`);
}

/** 解析中删除即取消；已入库删除会级联清板块/条目/向量块。 */
export function deleteMaterial(childId: string, materialId: string): Promise<{ ok: boolean }> {
  return apiFetch(`${base(childId)}/materials/${encodeURIComponent(materialId)}`, {
    method: "DELETE",
  });
}

/** 确认页保存：标题/板块名/条目内容与类型，条目删除；DRAFT 态可改，CONFIRMED 后 409。 */
export function updateMaterial(
  childId: string,
  materialId: string,
  request: {
    title?: string;
    sectionLabels?: Record<string, string>;
    entryUpdates?: { id: string; kind?: string; payload?: unknown }[];
    entryDeletes?: string[];
  },
): Promise<{ ok: boolean }> {
  return apiFetch(`${base(childId)}/materials/${encodeURIComponent(materialId)}`, {
    method: "PATCH",
    body: request,
  });
}

/** 确认入库：冻结 + 后台建索引。重复确认 409。 */
export function confirmMaterial(childId: string, materialId: string): Promise<{ confirmed: boolean }> {
  return apiFetch(`${base(childId)}/materials/${encodeURIComponent(materialId)}/confirm`, {
    method: "POST",
    body: {},
  });
}

/** 上传输入：图片走 image-picker 的本地 uri；PDF/Word 走 document-picker。 */
export interface MaterialFileInput {
  uri: string;
  name: string;
  mimeType: string;
}

/**
 * 上传一份资料（一份文件 = 一份 Material，逐个传与批量传等价——后端逐文件建资料）。
 * 原生上传拿不到 Response 对象，按 problem+json 自己解（同 grading-api）。
 */
export async function uploadMaterialFile(
  childId: string,
  file: MaterialFileInput,
): Promise<MaterialUploadResponse> {
  const url = `${API_BASE_URL}${base(childId)}/materials`;
  const send = async (token: string | null) => {
    try {
      if (Platform.OS === "web") {
        // Web：浏览器选择器给 Blob URL，原生上传模块不可用。
        const source = await fetch(file.uri);
        const blob = await source.blob();
        const form = new FormData();
        form.append("files", blob, file.name);
        const response = await fetch(url, {
          method: "POST",
          body: form,
          headers: token ? { authorization: `Bearer ${token}` } : {},
        });
        return { status: response.status, body: await response.text() };
      }
      return await FileSystem.uploadAsync(url, file.uri, {
        httpMethod: "POST",
        uploadType: FileSystem.FileSystemUploadType.MULTIPART,
        fieldName: "files",
        mimeType: file.mimeType,
        parameters: { filename: file.name },
        headers: token ? { authorization: `Bearer ${token}` } : {},
      });
    } catch (error) {
      if (error instanceof ApiError) throw error;
      console.warn("[materials] 上传失败", error instanceof Error ? error.message : String(error));
      throw new NetworkLostError();
    }
  };

  let response = await send(currentAccessToken());
  if (response.status === 401 && (await refreshSession()) === "ok") {
    response = await send(currentAccessToken());
  }
  if (response.status < 200 || response.status >= 300) {
    throw new ApiError(response.status, readProblemOf(response.body));
  }
  return JSON.parse(response.body) as MaterialUploadResponse;
}


/** 孩子端听写词表（S13 D4）：聊天候选点选后拉词表建任务；kind 省略=混排全量。 */
export function fetchDictationWordlist(
  childId: string,
  sectionId: string,
  kind?: DictatableKind,
): Promise<DictationWordlistResponse> {
  const query = kind ? `?kind=${kind}` : "";
  return apiFetch<DictationWordlistResponse>(
    `${base(childId)}/materials/dictation/${encodeURIComponent(sectionId)}/wordlist${query}`,
  );
}

/** 原生上传拿不到 Response 对象，这里按 problem+json 自己解。 */
function readProblemOf(body: string): { status: number; type: string; title: string; detail?: string } {
  try {
    const parsed = JSON.parse(body) as { status?: number; type?: string; title?: string; detail?: string };
    return {
      status: parsed.status ?? 0,
      type: parsed.type ?? "UNKNOWN",
      title: parsed.title ?? "请求失败",
      detail: parsed.detail,
    };
  } catch {
    return { status: 0, type: "UNKNOWN", title: "请求失败" };
  }
}
