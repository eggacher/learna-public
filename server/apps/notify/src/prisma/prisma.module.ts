import { Global, Injectable, Module, type OnModuleDestroy } from '@nestjs/common'
import { PrismaClient } from '../generated/client'

/** Prisma 连接（独立 schema notify，D2：每服务独立库账号）。 */
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleDestroy {
  async onModuleDestroy(): Promise<void> {
    await this.$disconnect()
  }
}

@Global()
@Module({
  providers: [PrismaService],
  exports: [PrismaService],
})
export class PrismaModule {}
