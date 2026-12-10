/**
 * 错题本服务装配：Prisma（独立 schema）、存储（签名图片）、消息总线（发布收录事件）。
 * 骨架知识点树在启动时幂等同步，保证「分类只挂已有节点」有可用的词表。
 */
import { Module, type OnApplicationBootstrap } from '@nestjs/common'
import { logger } from '@server/log'
import { PrismaModule } from './prisma/prisma.module'
import { MistakesModule } from './mistakes/mistakes.module'
import { MistakeEventsModule } from './events/mistake-events.module'
import { SearchModule } from './search/search.module'
import { KnowledgePointsService } from './mistakes/knowledge-points.service'

@Module({
  imports: [PrismaModule, MistakesModule, MistakeEventsModule, SearchModule],
})
export class AppModule implements OnApplicationBootstrap {
  constructor(private readonly knowledgePoints: KnowledgePointsService) {}

  async onApplicationBootstrap(): Promise<void> {
    // 骨架树入库是幂等的；失败不阻断启动（首次分类会因缺节点报分类失败，便于发现）。
    try {
      await this.knowledgePoints.syncSkeleton()
    } catch (error) {
      logger.warn('[mistake] knowledge point skeleton sync failed', error)
    }
  }
}
