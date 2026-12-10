/**
 * 小书童 HTTP 入口（保持薄：凭据与字段校验后委托 Service）。
 * 路径前缀 /children/{childId}；归属由网关校验，服务内再按 childId 过滤一遍（DDD 不变量）。
 */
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
import { streamReplySnapshots } from './reply-stream'
import { FileInterceptor } from '@nestjs/platform-express'
import { BusModule } from '@server/bus'
import { logger } from '@server/log'
import { SchedulerModule } from '@server/scheduler'
import { LlmObservationService } from './llm-observation.service'
import { AnimationPipeline } from '../animation/animation-pipeline'
import { createAnimationProvidersFromEnv } from '../animation/pipeline/providers/create-from-env'
import { ANIMATION_EXECUTOR } from '../animation/pipeline/executor.port'
import { GENERAL_LANE } from '../animation/general/general-lane'
import { createGeneralLaneFromEnv } from '../animation/general/create-lane-from-env'
import { FREE_PAGE_GATE, createFreePageGateFromEnv, createFreePageLaneFromEnv } from '../animation/freepage/create-lane-from-env'
import { FREE_PAGE_LANE } from '../animation/freepage/freepage-lane'
import { ANIMATION_JUDGE } from '../animation/pipeline/judge.port'
import { ANIMATION_PLANNER } from '../animation/pipeline/planner.port'
import { PrismaModule } from '../prisma/prisma.module'
import { StorageModule } from '../storage/storage.module'
import { TutorFilesController } from '../storage/files.controller'
import { ArtifactStore, ARTIFACT_STORE } from '../animation/artifact-store'
import { MediaService } from './media.service'
import { MessagesService } from './messages.service'
import { createPipelineFromEnv } from './pipeline/create-pipeline'
import { REPLY_PIPELINE } from './reply-pipeline.port'
import { ReplyWorker } from './reply-worker.service'
import { SessionsService } from './sessions.service'
import { ASR_PROVIDER } from './transcription/asr.port'
import { createAsrFromEnv } from './transcription/create-asr'
import { TranscriptionService } from './transcription/transcription.service'
import { requireGateway, supportsSafeAnimationBridge, traceOf } from './tutor-guard'
import { TutorInternalController } from './internal.controller'

@Controller('children/:childId')
export class TutorController {
  constructor(
    private readonly sessions: SessionsService,
    private readonly messages: MessagesService,
    private readonly media: MediaService,
    private readonly transcription: TranscriptionService,
  ) {}

  @Post('tutor/sessions')
  createSession(
    @Param('childId') childId: string,
    @Body() body: Record<string, unknown>,
    @Req() req: Request,
  ) {
    requireGateway(req)
    return this.sessions.create(childId, body ?? {}, req.headers['idempotency-key'] as string | undefined)
  }

  @Get('tutor/sessions')
  @HttpCode(200)
  listSessions(
    @Param('childId') childId: string,
    @Query('cursor') cursor: unknown,
    @Query('limit') limit: unknown,
    @Req() req: Request,
  ) {
    requireGateway(req)
    return this.sessions.list(childId, cursor, limit)
  }

  @Get('tutor/sessions/:sessionId')
  @HttpCode(200)
  getSession(
    @Param('childId') childId: string,
    @Param('sessionId') sessionId: string,
    @Req() req: Request,
  ) {
    requireGateway(req)
    return this.sessions.get(childId, sessionId)
  }

  @Get('tutor/sessions/:sessionId/messages')
  @HttpCode(200)
  listMessages(
    @Param('childId') childId: string,
    @Param('sessionId') sessionId: string,
    @Query('afterMessageId') afterMessageId: unknown,
    @Query('beforeMessageId') beforeMessageId: unknown,
    @Query('limit') limit: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    requireGateway(req)
    // 同一个会话对不同客户端返回的卡可能不同，不能被中间缓存混用。
    res.setHeader('Cache-Control', 'private, no-store')
    res.vary('x-learna-animation-capability')
    return this.messages.list(childId, sessionId, afterMessageId, beforeMessageId, limit, supportsSafeAnimationBridge(req))
  }

  @Get('tutor/sessions/:sessionId/reply-stream')
  async streamReply(
    @Param('childId') childId: string,
    @Param('sessionId') sessionId: string,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    requireGateway(req)
    const loadPage = () => this.messages.list(childId, sessionId, undefined, undefined, undefined, supportsSafeAnimationBridge(req))
    const first = await loadPage()
    await streamReplySnapshots(res, loadPage, first)
  }

  @Post('tutor/sessions/:sessionId/messages')
  sendMessage(
    @Param('childId') childId: string,
    @Param('sessionId') sessionId: string,
    @Body() body: Record<string, unknown>,
    @Req() req: Request,
  ) {
    requireGateway(req)
    return this.messages.send(
      childId,
      sessionId,
      body ?? {},
      req.headers['idempotency-key'] as string | undefined,
      traceOf(req),
    )
  }

  /** 生成失败后的重试入口：孩子点「再想一次」走这里（不重发一条新消息）。 */
  @Post('tutor/sessions/:sessionId/messages/:messageId/reply-retry')
  @HttpCode(200)
  retryReply(
    @Param('childId') childId: string,
    @Param('sessionId') sessionId: string,
    @Param('messageId') messageId: string,
    @Req() req: Request,
  ) {
    requireGateway(req)
    return this.messages.retryReply(childId, sessionId, messageId)
  }

  @Post('tutor-images')
  @UseInterceptors(FileInterceptor('image', { limits: { fileSize: 2_500_000 } }))
  uploadImage(
    @Param('childId') childId: string,
    @UploadedFile() image: { buffer: Buffer; mimetype: string } | undefined,
    @Req() req: Request,
  ) {
    requireGateway(req)
    return this.media.uploadImage(childId, image)
  }

  @Post('tutor-audio')
  @UseInterceptors(FileInterceptor('audio', { limits: { fileSize: 5_000_000 } }))
  uploadAudio(
    @Param('childId') childId: string,
    @UploadedFile() audio: { buffer: Buffer; mimetype: string } | undefined,
    @Req() req: Request,
  ) {
    requireGateway(req)
    return this.media.uploadAudio(childId, audio)
  }

  /**
   * 录音转写成可编辑草稿（C 步）。同步返回文本——不是异步任务，所以回 200 而不是 202；
   * 「识别结束不自动发送」由前端保证，服务端只负责给文本。
   */
  @Post('tutor-audio/:audioId/transcription')
  @HttpCode(200)
  transcribe(
    @Param('childId') childId: string,
    @Param('audioId') audioId: string,
    @Req() req: Request,
  ) {
    requireGateway(req)
    return this.transcription.transcribe(childId, audioId, traceOf(req))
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
    SchedulerModule,
  ],
  providers: [
    SessionsService,
    MessagesService,
    MediaService,
    TranscriptionService,
    LlmObservationService,
    {
      provide: ARTIFACT_STORE,
      useClass: ArtifactStore,
    },
    AnimationPipeline,
    {
      // ASR_PROVIDER=baidu 走真实识别，缺省 fake（受控替身）：不联网、不花钱。
      provide: ASR_PROVIDER,
      useFactory: () => createAsrFromEnv(),
    },
    ReplyWorker,
    {
      // TUTOR_PIPELINE=llm 走真实模型，缺省 fake（受控替身）：分类 → 安全短路 → 取证 → 生成。
      provide: REPLY_PIPELINE,
      useFactory: () => createPipelineFromEnv(),
    },
    {
      // S18 动画三端口：TUTOR_ANIMATION_PROVIDER=llm 走真实模型，缺省 fake 受控替身。
      provide: ANIMATION_PLANNER,
      useFactory: () => createAnimationProvidersFromEnv().planner,
    },
    {
      provide: ANIMATION_EXECUTOR,
      useFactory: () => createAnimationProvidersFromEnv().executor,
    },
    {
      // 通用道默认关闭：没设 TUTOR_GENERAL_ANIMATION 时这里是 null，管线行为不变。
      provide: GENERAL_LANE,
      useFactory: () => createGeneralLaneFromEnv(),
    },
    {
      // 自由页道（S23）默认关闭：TUTOR_FREE_PAGE_ANIMATION=off（缺省）时这里是 null，管线行为不变。
      provide: FREE_PAGE_LANE,
      useFactory: (artifacts: ArtifactStore) => createFreePageLaneFromEnv(process.env, artifacts),
      inject: [ARTIFACT_STORE],
    },
    {
      // 放量闸门与道同开同关（同一批 TUTOR_FREE_PAGE_* 开关）：shadow/allowlist/all 的可见性差异在这。
      provide: FREE_PAGE_GATE,
      useFactory: () => createFreePageGateFromEnv(),
    },
    {
      provide: ANIMATION_JUDGE,
      useFactory: () => createAnimationProvidersFromEnv().judge,
    },
  ],
  controllers: [TutorController, TutorFilesController, TutorInternalController, HealthController],
})
export class TutorModule {}
