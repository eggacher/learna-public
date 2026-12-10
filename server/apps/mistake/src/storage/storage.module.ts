/**
 * 存储装配：从环境读取本地目录、网关地址与签名密钥。
 * 密钥缺省时回落到 INTERNAL_TOKEN，保证本地开发可跑；生产必须显式配置。
 */
import { Global, Module } from '@nestjs/common'
import { createLocalDiskStorage } from './local-disk-storage'
import { STORAGE } from './storage.port'

@Global()
@Module({
  providers: [
    {
      provide: STORAGE,
      useFactory: () =>
        createLocalDiskStorage({
          rootDir: process.env.MISTAKE_STORAGE_DIR ?? '.data/mistake',
          publicBaseUrl: process.env.GATEWAY_PUBLIC_URL ?? 'http://localhost:3000',
          secret:
            process.env.MISTAKE_FILE_SECRET ??
            process.env.INTERNAL_TOKEN ??
            'dev-internal-change-me',
        }),
    },
  ],
  exports: [STORAGE],
})
export class StorageModule {}
