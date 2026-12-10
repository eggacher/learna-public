/**
 * 图片编辑页 → 聊天页的回传通道。
 *
 * 为什么不用路由参数：编辑后的图是本地临时文件路径，走参数会经过序列化，而且
 * 上传成功后的 imageId 与本地预览 uri 是一对状态，用模块级 holder 一次交接最直接。
 * 聊天页在 useFocusEffect 里 take 走（取走即清空，避免旧图反复出现）。
 */
export interface ChatPickedImage {
  /** 服务端 mediaId：发消息时随文本一起发出 */
  imageId: string
  /** 编辑后的本地文件路径：聊天页待发胶囊的缩略图 */
  uri: string
}

let handedOver: ChatPickedImage | null = null

export function handOverChatImage(image: ChatPickedImage): void {
  handedOver = image
}

export function takeChatImage(): ChatPickedImage | null {
  const image = handedOver
  handedOver = null
  return image
}
