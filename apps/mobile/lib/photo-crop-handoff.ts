/**
 * 裁剪页（app/photo-crop）→ 来源页的回传通道。
 *
 * 为什么不用路由参数：裁剪后的图是本地临时文件路径，来源页拿到后自行
 * prepareUpload 再上传；用模块级 holder 一次交接最直接。来源页在
 * useFocusEffect 里 take 走（取走即清空），取消裁剪时拿到 null，原地不动。
 * 与 chat-image-pick（解惑页专用）分开放：两条链路互不串扰。
 */
export interface CroppedPhoto {
  /** 裁剪后的本地文件路径 */
  uri: string;
}

let handedOver: CroppedPhoto | null = null;

export function handOverCroppedPhoto(photo: CroppedPhoto): void {
  handedOver = photo;
}

export function takeCroppedPhoto(): CroppedPhoto | null {
  const photo = handedOver;
  handedOver = null;
  return photo;
}
