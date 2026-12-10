/**
 * 推送适配器装配模块：只决定「用哪个实现」，不装业务。
 * 控制器（设备）与消费链路（outbox 下发）都要注入同一个适配器，所以单独成模块。
 */
import { Module } from '@nestjs/common'
import { createPushTransportFromEnv } from './create-push'
import { PUSH_TRANSPORT } from './push-transport.port'

@Module({
  providers: [
    {
      // PUSH_PROVIDER=fake 用替身（缺省，测试与本地不花钱）；jpush 缺凭据直接启动失败。
      provide: PUSH_TRANSPORT,
      useFactory: () => createPushTransportFromEnv(),
    },
  ],
  exports: [PUSH_TRANSPORT],
})
export class PushModule {}
