/**
 * 教辅资料服务装配（S13）：Prisma（material schema）、存储、OCR、抽取端口、
 * 录入/解析装配与检索装配（B 步）。
 */
import { Module } from '@nestjs/common'
import { Controller, Get } from '@nestjs/common'
import { BusModule } from '@server/bus'
import { PrismaModule } from './prisma/prisma.module'
import { ExtractModule } from './extract/extract.module'
import { OcrModule } from './ocr/ocr.module'
import { StorageModule } from './storage/storage.module'
import { SearchModule } from './search/search.module'
import { MaterialFilesController } from './storage/files.controller'
import { MaterialsController } from './materials/materials.controller'
import { OnlineStatsController } from './materials/online-stats.controller'
import { MaterialsService } from './materials/materials.service'
import { ExtractionWorker } from './materials/extraction-worker.service'
import { TextExtractionService } from './pipeline/text-extraction.service'
import { ObservabilityModule } from './observability/observability.module'

@Controller()
class HealthController {
  @Get('healthz')
  health() {
    return { ok: true }
  }
}

@Module({
  imports: [
    ObservabilityModule,
    PrismaModule,
    ExtractModule,
    OcrModule,
    StorageModule,
    SearchModule,
    BusModule.register({ url: process.env.RABBITMQ_URL ?? 'amqp://localhost:5672' }),
  ],
  controllers: [HealthController, MaterialsController, MaterialFilesController, OnlineStatsController],
  providers: [MaterialsService, ExtractionWorker, TextExtractionService],
})
export class AppModule {}
