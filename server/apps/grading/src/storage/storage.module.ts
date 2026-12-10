/**
 * 存储装配：按 GRADING_STORAGE_PROVIDER 选择本地磁盘或阿里云 OSS 适配器。
 * 门禁栈不配置 OSS 变量，始终走 local，保证测试零云依赖；
 * OSS 模式缺关键配置时启动即失败（fail fast），避免线上静默回落。
 */
import { Global, Module } from '@nestjs/common'
import { createLocalDiskStorage } from './local-disk-storage'
import { createOssStorage } from './oss-storage'
import { createHybridStorage } from './hybrid-storage'
import { STORAGE } from './storage.port'

/** 读取并校验 OSS 模式必需的环境变量；缺失任何一项都属于部署配置错误。 */
function requireOssEnv(): {
  region: string
  bucket: string
  accessKeyId: string
  accessKeySecret: string
  internal: boolean
  cdn?: { baseUrl: string; authKey: string }
} {
  const missing = [
    'OSS_REGION',
    'OSS_BUCKET',
    'OSS_ACCESS_KEY_ID',
    'OSS_ACCESS_KEY_SECRET',
  ].filter((name) => !process.env[name])
  if (missing.length > 0) {
    throw new Error(`GRADING_STORAGE_PROVIDER=oss 但缺少环境变量：${missing.join(', ')}`)
  }
  const cdnBaseUrl = process.env.OSS_CDN_BASE_URL?.trim()
  const cdnAuthKey = process.env.OSS_CDN_AUTH_KEY?.trim()
  return {
    region: process.env.OSS_REGION!,
    bucket: process.env.OSS_BUCKET!,
    accessKeyId: process.env.OSS_ACCESS_KEY_ID!,
    accessKeySecret: process.env.OSS_ACCESS_KEY_SECRET!,
    internal: process.env.OSS_INTERNAL === 'true',
    // CDN 域名与鉴权 KEY 必须成对出现：只配一半会导致边缘验签失败。
    ...(cdnBaseUrl && cdnAuthKey ? { cdn: { baseUrl: cdnBaseUrl, authKey: cdnAuthKey } } : {}),
  }
}

@Global()
@Module({
  providers: [
    {
      provide: STORAGE,
      useFactory: () => {
        const local = createLocalDiskStorage({
          rootDir: process.env.GRADING_STORAGE_DIR ?? '.data/grading',
          publicBaseUrl: process.env.GATEWAY_PUBLIC_URL ?? 'http://localhost:3000',
          secret:
            process.env.GRADING_FILE_SECRET ??
            process.env.INTERNAL_TOKEN ??
            'dev-internal-change-me',
        })
        const writeTarget = process.env.GRADING_STORAGE_PROVIDER === 'oss' ? 'oss' : 'local'
        // 回滚只切换写入目标，必须保留 OSS 凭据及读取开关，才能访问切换期间的新图。
        if (writeTarget === 'oss' || process.env.GRADING_OSS_READ_ENABLED === 'true') {
          return createHybridStorage(local, createOssStorage(requireOssEnv()), writeTarget)
        }
        return local
      },
    },
  ],
  exports: [STORAGE],
})
export class StorageModule {}
