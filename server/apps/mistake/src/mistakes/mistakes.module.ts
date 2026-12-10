/**
 * 错题本接口入口（S5 A 小步）：收录操作、错题列表/详情、独立拍题。
 * 鉴权与孩子归属由网关完成；服务内按 childId 再过滤一遍，越权一律 404/403。
 */
import { logger } from '@server/log'
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Module,
  Param,
  Post,
  Query,
  Req,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common'
import type { Request, Response } from 'express'
import { FileInterceptor } from '@nestjs/platform-express'
import { BusModule } from '@server/bus'
import { PrismaModule } from '../prisma/prisma.module'
import { ObservabilityModule } from '../observability/observability.module'
import { SearchModule } from '../search/search.module'
import { StorageModule } from '../storage/storage.module'
import { MistakeFilesController } from '../storage/files.controller'
import { CLASSIFIER } from './classification.port'
import { ClassificationAdminService } from './classification-admin.service'
import { ClassificationInternalController } from './classification-internal.controller'
import { ClassificationWorker } from './classification-worker.service'
import { CollectionWorker } from './collection-worker.service'
import { DIAGRAM_DETECTOR } from './diagram-detection.port'
import { DiagramWorker } from './diagram-worker.service'
import { ErrorReasonBackfillController } from './error-reason-backfill.controller'
import { ErrorInferenceAdminService } from './error-inference-admin.service'
import { ErrorInferenceCluesService } from './error-inference-clues.service'
import { ErrorInferenceInternalController } from './error-inference-internal.controller'
import { ErrorInferenceWorker } from './error-inference-worker.service'
import { ERROR_INFERRER } from './error-inference.port'
import { ErrorReasonBackfillService } from './error-reason-backfill.service'
import { LatexInternalController } from './latex-internal.controller'
import { LatexRepairService } from './latex-repair.service'
import { CollectionsService } from './collections.service'
import { GradingSourceClient } from './grading-source.client'
import { ImageCopyWorker } from './image-copy-worker.service'
import { KnowledgePointsService } from './knowledge-points.service'
import { MistakesQueryService } from './mistakes-query.service'
import { MistakeWriter } from './mistake-writer'
import { PhotosService } from './photos.service'
import { QuestionImageService } from './question-image.service'
import { createFakeClassifier } from './providers/fake-classifier'
import { createLlmClassifier } from './providers/llm-classifier'
import { createFakeDiagramDetector, createVisionDiagramDetector } from './providers/vision-diagram-detector'
import { createFakeErrorInferrer, createVisionErrorInferrer } from './providers/vision-error-inferrer'
import { requireGateway, requireInternal, traceOf } from './gateway-guard'

@Controller('children')
export class MistakesController {
  constructor(
    private readonly collections: CollectionsService,
    private readonly query: MistakesQueryService,
    private readonly photos: PhotosService,
  ) {}

  @Post(':childId/mistake-collections')
  createCollection(
    @Param('childId') childId: string,
    @Body() body: Record<string, unknown>,
    @Req() req: Request,
  ) {
    requireGateway(req)
    return this.collections.create(childId, body ?? {}, req.headers['idempotency-key'] as string | undefined)
  }

  @Get(':childId/mistake-collections/:collectionId')
  @HttpCode(200)
  getCollection(
    @Param('childId') childId: string,
    @Param('collectionId') collectionId: string,
    @Req() req: Request,
  ) {
    requireGateway(req)
    return this.collections.get(childId, collectionId)
  }

  @Get(':childId/mistakes')
  @HttpCode(200)
  list(
    @Param('childId') childId: string,
    @Query('subject') subject: unknown,
    @Query('cursor') cursor: unknown,
    @Query('limit') limit: unknown,
    @Req() req: Request,
  ) {
    requireGateway(req)
    return this.query.list(childId, subject, cursor, limit)
  }

  @Get(':childId/mistakes/:mistakeId')
  @HttpCode(200)
  get(@Param('childId') childId: string, @Param('mistakeId') mistakeId: string, @Req() req: Request) {
    requireGateway(req)
    return this.query.get(childId, mistakeId)
  }

  @Post(':childId/mistake-photos')
  @UseInterceptors(FileInterceptor('image', { limits: { fileSize: 2_500_000 } }))
  uploadPhoto(
    @Param('childId') childId: string,
    @UploadedFile() image: { buffer: Buffer; mimetype: string } | undefined,
    @Req() req: Request,
  ) {
    requireGateway(req)
    return this.photos.upload(childId, image)
  }

  @Post(':childId/mistake-photos/:photoId/recognize')
  @HttpCode(200)
  recognize(
    @Param('childId') childId: string,
    @Param('photoId') photoId: string,
    @Req() req: Request,
  ) {
    requireGateway(req)
    return this.photos.recognize(childId, photoId)
  }
}

/**
 * 内部只读查询：供批改服务判断「这一题是否已被收录」，
 * 用于落实拍板「收录后的题不可调整题框」。不带 JWT，只认内部令牌。
 */
@Controller('internal/children')
export class MistakesInternalController {
  constructor(private readonly query: MistakesQueryService) {}

  @Get(':childId/mistake-sources/:reportId/:frameId')
  @HttpCode(200)
  async sourceStatus(
    @Param('childId') childId: string,
    @Param('reportId') reportId: string,
    @Param('frameId') frameId: string,
    @Req() req: Request,
  ) {
    requireInternal(req)
    return this.query.sourceStatus(childId, reportId, frameId)
  }

  /**
   * 复习对账用的全量清单：S6 拿它与自己库里的调度比对，补齐漏事件。
   * 只读、分页，字段与家长侧列表同源，避免两套口径。
   */
  @Get(':childId/mistakes')
  @HttpCode(200)
  async list(@Param('childId') childId: string, @Query('cursor') cursor: string, @Query('limit') limit: string, @Req() req: Request) {
    requireInternal(req)
    return this.query.listInternal(childId, cursor, limit)
  }

  @Get(':childId/classification-corrections')
  @HttpCode(200)
  async corrections(@Param('childId') childId: string, @Query('cursor') cursor: string | undefined, @Req() req: Request) {
    requireInternal(req)
    return this.query.listClassificationCorrections(childId, cursor)
  }

  /** 复习服务取原题图片，图片字节不经公共签名链接或跨服务共享存储。 */
  @Get(':childId/mistakes/:mistakeId/image')
  @HttpCode(200)
  async image(
    @Param('childId') childId: string,
    @Param('mistakeId') mistakeId: string,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    requireInternal(req)
    const image = await this.query.readImage(childId, mistakeId)
    res.status(200).type(image.contentType).send(image.content)
  }

  /** 复习调度取原题快照（S6 出题输入）；只读、不带图片签名。 */
  @Get(':childId/mistakes/:mistakeId/snapshot')
  @HttpCode(200)
  async snapshot(
    @Param('childId') childId: string,
    @Param('mistakeId') mistakeId: string,
    @Req() req: Request,
  ) {
    requireInternal(req)
    return this.query.snapshot(childId, mistakeId)
  }
}

@Controller()
class HealthController {
  @Get('healthz')
  health() {
    return { ok: true }
  }
}

@Module({
  imports: [
    BusModule.register({
      url: process.env.RABBITMQ_URL ?? 'amqp://localhost:5672',
      log: (message, error) => logger.info(message, error ?? ''),
    }),
    PrismaModule,
    StorageModule,
    // 收录成功后登记索引任务（R 小步）
    SearchModule,
    // S19 P0：模型调用观测（落库 + 30 天清理），检索链路共用同一份实例
    ObservabilityModule,
  ],
  providers: [
    CollectionsService,
    CollectionWorker,
    ErrorReasonBackfillService,
    LatexRepairService,
    ErrorInferenceWorker,
    ErrorInferenceAdminService,
    ErrorInferenceCluesService,
    DiagramWorker,
    ClassificationWorker,
    ClassificationAdminService,
    MistakeWriter,
    MistakesQueryService,
    QuestionImageService,
    PhotosService,
    KnowledgePointsService,
    GradingSourceClient,
    ImageCopyWorker,
    {
      // 拍题错因推断与判图同一 profile：真实模型才跑，门禁栈用替身不发图片。
      provide: ERROR_INFERRER,
      useFactory: () =>
        (process.env.MISTAKE_ERROR_INFERRER ?? process.env.MISTAKE_CLASSIFIER ?? 'fake').toLowerCase() === 'llm'
          ? createVisionErrorInferrer()
          : createFakeErrorInferrer(),
    },
    {
      // 跟随错题分类 profile；门禁默认替身，不向外发送真实题图。
      provide: DIAGRAM_DETECTOR,
      useFactory: () =>
        (process.env.MISTAKE_DIAGRAM_DETECTOR ?? process.env.MISTAKE_CLASSIFIER ?? 'fake').toLowerCase() === 'llm'
          ? createVisionDiagramDetector()
          : createFakeDiagramDetector(),
    },
    // A 小步先用受控替身，B 小步替换为真实模型适配器（D2/D4）。
    {
      // MISTAKE_CLASSIFIER=llm 接真实模型；缺省用受控替身，测试与本地开发不花钱。
      provide: CLASSIFIER,
      useFactory: () =>
        (process.env.MISTAKE_CLASSIFIER ?? 'fake').toLowerCase() === 'llm'
          ? createLlmClassifier()
          : createFakeClassifier(),
    },
  ],
  controllers: [
    MistakesController,
    MistakesInternalController,
    ClassificationInternalController,
    ErrorReasonBackfillController,
    LatexInternalController,
    ErrorInferenceInternalController,
    MistakeFilesController,
    HealthController,
  ],
  // 骨架树在启动时同步，故对外暴露知识点服务。
  exports: [KnowledgePointsService],
})
export class MistakesModule {}

export { traceOf }
