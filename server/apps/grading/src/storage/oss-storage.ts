/**
 * 阿里云 OSS 存储适配器（D9.2 方向：私有桶 + 短时效签名地址）。
 * 有两种取图模式，由 cdn 配置决定：
 *   1. CDN 模式（推荐）：URL 指向图片加速域名，鉴权用阿里云 CDN A 类型
 *      auth_key（边缘每次请求验签，含缓存命中），缩放参数不参与签名计算；
 *   2. OSS 直连模式（CDN 未就绪时的过渡）：SDK 生成 V4 签名地址直下对象。
 * 本地磁盘文件由混合适配器按持久化键分流；原有网关签名仍由本地适配器验证。
 */
import { createHash, randomBytes } from 'node:crypto'
import OSS from 'ali-oss'
import { assertSafeKey, type SignedUrlOptions, type StoragePort } from './storage.port'

/** CDN A 类型 auth_key 的 rand 段：官方要求字母数字且不含大写。 */
function randomAuthRand(): string {
  return randomBytes(8).toString('hex')
}

/** 展示缩放参数：内容不可变，小图与大图用不同 query 区分，CDN 会分别缓存。 */
function resizeProcessOf(options?: SignedUrlOptions): string | undefined {
  if (options?.maxWidth === undefined) return undefined
  // GPU 处理图是 PNG（照片类内容体积大），统一转 jpg 才能把报告图压到几百 KB；
  // 缩放后的重采样在手机上无可感损失。题框坐标是归一化值，格式与尺寸变化不影响叠加。
  return options.maxWidth <= 400
    ? `image/resize,w_${options.maxWidth}/format,jpg`
    : `image/resize,w_${options.maxWidth}/format,jpg/quality,q_80`
}

export interface OssClient {
  put(key: string, content: Buffer, options: { headers: Record<string, string> }): Promise<unknown>
  get(key: string): Promise<{ content: Buffer; res?: { headers?: Record<string, string> } }>
  signatureUrl(
    key: string,
    options: { expires: number; version: 'v4'; process?: string },
  ): string
}

export interface OssStorageOptions {
  region: string
  bucket: string
  accessKeyId: string
  accessKeySecret: string
  /** 内网回源（同地域 ECS 上部署时省公网流量费）。 */
  internal?: boolean
  /** 配置后走 CDN 模式：baseUrl 是加速域名，authKey 是 CDN 鉴权 A 类型的主 KEY。 */
  cdn?: { baseUrl: string; authKey: string }
}

export function createOssClient(options: OssStorageOptions): OssClient {
  // 为什么显式 new 而不 lazy：启动即建连失败属于部署错误，应当 fail fast。
  return new OSS({
    region: options.region,
    bucket: options.bucket,
    accessKeyId: options.accessKeyId,
    accessKeySecret: options.accessKeySecret,
    internal: options.internal,
    secure: true,
  }) as unknown as OssClient
}

/**
 * CDN A 类型鉴权：auth_key={时间戳}-{rand}-{uid}-{md5}，
 * md5 覆盖「路径-时间戳-rand-uid-主KEY」；x-oss-process 等其余 query
 * 不参与签名计算，持有有效链接的人可修改缩放参数；边缘侧需限制允许的处理参数。
 */
export function buildCdnAuthKey(
  authKey: string,
  path: string,
  expiresAt: number,
  rand: string,
  uid = '0',
): string {
  const digest = createHash('md5')
    .update(`${path}-${expiresAt}-${rand}-${uid}-${authKey}`)
    .digest('hex')
  return `${expiresAt}-${rand}-${uid}-${digest}`
}

export function buildCdnSignedUrl(
  baseUrl: string,
  authKey: string,
  key: string,
  expiresAt: number,
  options?: SignedUrlOptions,
): string {
  const rand = randomAuthRand()
  const path = key.split('/').map((segment) => encodeURIComponent(segment)).join('/')
  const resize = resizeProcessOf(options)
  const query = resize === undefined ? '' : `&x-oss-process=${encodeURIComponent(resize)}`
  return `${baseUrl.replace(/\/+$/, '')}/${path}?auth_key=${buildCdnAuthKey(
    authKey,
    `/${path}`,
    expiresAt,
    rand,
  )}${query}`
}

export function createOssStorage(
  options: OssStorageOptions,
  client: OssClient = createOssClient(options),
): StoragePort {
  return {
    keyForWrite(key) {
      assertSafeKey(key)
      return key
    },

    async put(key, content, contentType) {
      assertSafeKey(key)
      // x-oss-forbid-overwrite：服务端原子拒绝覆盖，对齐本地磁盘 wx 不可变语义。
      await client.put(key, content, { headers: {
        'content-type': contentType,
        'x-oss-forbid-overwrite': 'true',
        // 内容不可变且桶为私有：URL 短时效签名才是访问控制本体，长缓存只加速重复打开。
        'cache-control': 'private, max-age=86400, immutable',
      } })
    },

    async read(key) {
      assertSafeKey(key)
      try {
        const object = await client.get(key)
        const contentType =
          object.res?.headers?.['content-type'] ?? 'application/octet-stream'
        return { content: object.content, contentType }
      } catch {
        throw new Error('STORAGE_NOT_FOUND')
      }
    },

    signedUrl(key, ttlSec, signedUrlOptions) {
      assertSafeKey(key)
      const expiresAt = Math.floor(Date.now() / 1000) + ttlSec
      if (options.cdn) {
        return buildCdnSignedUrl(
          options.cdn.baseUrl,
          options.cdn.authKey,
          key,
          expiresAt,
          signedUrlOptions,
        )
      }
      // OSS 直连模式：缩放参数必须进签名，SDK 的 process 选项负责拼装。
      return client.signatureUrl(key, {
        expires: ttlSec,
        version: 'v4',
        ...(resizeProcessOf(signedUrlOptions)
          ? { process: resizeProcessOf(signedUrlOptions) }
          : {}),
      })
    },

    verify() {
      // 网关签名读取只服务本地磁盘历史文件；OSS 地址由边缘/桶自行鉴权，
      // 网关 verify 恒 false 使旧路径快速失败，不产生歧义响应。
      return false
    },
  }
}
