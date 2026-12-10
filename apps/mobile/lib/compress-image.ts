/**
 * 上传前压缩：按卡片规格（最长边 2560、约 2.5 MiB）先缩后压。
 *
 * 为什么必须在客户端做：相机原图 3000×4000 即使 quality 0.8 也有 3–6 MB，
 * 服务端上限 2.5 MB 会直接 413；而手机上把几 MB 图传上去既慢又费流量
 * （实测 9.4 MB 走公网要 27 秒）。所以先按最长边缩，再逐档降质量。
 */
import { Image } from "react-native";
import * as FileSystem from "expo-file-system";
import * as ImageManipulator from "expo-image-manipulator";

const MAX_EDGE = 2560;
/** 留一点余量：multipart 还有边界与字段开销。 */
const MAX_BYTES = 2_400_000;
const QUALITIES = [0.8, 0.6, 0.45, 0.3];

async function byteSizeOf(uri: string): Promise<number> {
  try {
    // RN 里 fetch('file://…') 拿不到体积，必须走文件系统元信息。
    const info = await FileSystem.getInfoAsync(uri);
    return info.exists && "size" in info ? info.size : 0;
  } catch {
    // 读不到体积时不阻塞上传，交给服务端兜底判断。
    return 0;
  }
}

function dimensionsOf(uri: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    Image.getSize(uri, (width, height) => resolve({ width, height }), reject);
  });
}

/** 返回可直接上传的本地 uri；失败时回退原图（服务端仍会校验）。 */
export async function prepareUpload(uri: string): Promise<string> {
  try {
    const { width, height } = await dimensionsOf(uri);
    const longest = Math.max(width, height);
    const actions =
      longest > MAX_EDGE
        ? [{ resize: width >= height ? { width: MAX_EDGE } : { height: MAX_EDGE } }]
        : [];
    let smallest = uri;
    for (const quality of QUALITIES) {
      const result = await ImageManipulator.manipulateAsync(uri, actions, {
        compress: quality,
        format: ImageManipulator.SaveFormat.JPEG,
      });
      const size = await byteSizeOf(result.uri);
      if (!size || size <= MAX_BYTES) return result.uri;
      smallest = result.uri;
    }
    return smallest;
  } catch {
    return uri;
  }
}
