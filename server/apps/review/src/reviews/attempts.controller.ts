/**
 * 作答与拍照作答的对外端点：只做参数校验与委托，业务在 AttemptsService / JudgingService。
 * 归属校验：网关已验登录与孩子归属，这里再按 childId 收窄查询（越权即 404）。
 */
import { Controller, Get, HttpCode, Param, Post, Query, Req, UploadedFile, UseInterceptors } from '@nestjs/common'
import type { Request } from 'express'
import { FileInterceptor } from '@nestjs/platform-express'
import { AttemptsService } from './attempts.service'
import { requireGateway, traceOf } from './gateway-guard'
import { PracticesService } from './practices.service'
import { ReviewImagesService } from './review-images.service'

@Controller('children/:childId')
export class ReviewAttemptsController {
  constructor(
    private readonly attempts: AttemptsService,
    private readonly images: ReviewImagesService,
    private readonly practices: PracticesService,
  ) {}

  @Post('reviews/:scheduleId/attempts')
  create(
    @Param('childId') childId: string,
    @Param('scheduleId') scheduleId: string,
    @Req() req: Request,
  ) {
    requireGateway(req)
    return this.attempts.create(childId, scheduleId, headerOf(req, 'idempotency-key'))
  }

  @HttpCode(200)
  @Get('reviews/:scheduleId/attempts')
  history(
    @Param('childId') childId: string,
    @Param('scheduleId') scheduleId: string,
    @Query('cursor') cursor: string | undefined,
    @Query('limit') limit: string | undefined,
    @Req() req: Request,
  ) {
    requireGateway(req)
    return this.attempts.history(childId, scheduleId, cursor, limit)
  }

  @HttpCode(200)
  @Get('review-attempts/:attemptId')
  get(@Param('childId') childId: string, @Param('attemptId') attemptId: string, @Req() req: Request) {
    requireGateway(req)
    return this.attempts.get(childId, attemptId)
  }

  /** 提示：提交前首次调用才记 hintUsed，重复调用不重复记。 */
  @HttpCode(200)
  @Post('review-attempts/:attemptId/hint')
  hint(@Param('childId') childId: string, @Param('attemptId') attemptId: string, @Req() req: Request) {
    requireGateway(req)
    return this.attempts.hint(childId, attemptId)
  }

  /** 提交作答：文字与照片二选一，同步可判就直接回结果。 */
  @HttpCode(200)
  @Post('review-attempts/:attemptId/submission')
  submit(
    @Param('childId') childId: string,
    @Param('attemptId') attemptId: string,
    @Req() req: Request,
  ) {
    requireGateway(req)
    return this.attempts.submit(childId, attemptId, req.body ?? {}, headerOf(req, 'idempotency-key'))
  }

  /** 举一反三：独立练习，不挂调度、不占上限、不推进进度（AC-019）。 */
  @Post('reviews/practices')
  practice(@Param('childId') childId: string, @Req() req: Request) {
    requireGateway(req)
    return this.practices.create(childId, req.body ?? {}, headerOf(req, 'idempotency-key'))
  }

  /** 纸面作答拍照上传：先拿到 imageId，再随提交一起送判定。 */
  @Post('review-images')
  @UseInterceptors(FileInterceptor('image', { limits: { fileSize: 2_500_000 } }))
  uploadImage(
    @Param('childId') childId: string,
    @UploadedFile() image: { buffer: Buffer; mimetype: string } | undefined,
    @Req() req: Request,
  ) {
    requireGateway(req)
    void traceOf(req)
    return this.images.upload(childId, image)
  }
}

function headerOf(req: Request, name: string): string | undefined {
  const raw = req.headers[name]
  return Array.isArray(raw) ? raw[0] : raw
}
