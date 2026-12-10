/**
 * 辅导服务装配：Prisma（独立 schema tutor）、媒体存储、消息总线（重度情绪事件）。
 * 本片无事件消费、无定时任务（D1：忘记错题检索与学情投影走 internal 只读查询）。
 */
import { Module } from '@nestjs/common'
import { PrismaModule } from './prisma/prisma.module'
import { TutorModule } from './tutor/tutor.module'

@Module({
  imports: [PrismaModule, TutorModule],
})
export class AppModule {}
