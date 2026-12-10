/**
 * 批改接口入口（S4 A 小步）：图片上传、报告创建/查询/列表。
 * 鉴权与孩子归属由网关完成；服务内再校验图片与报告同属该孩子。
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
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common'
import type { Request } from 'express'
import { FileInterceptor } from '@nestjs/platform-express'
import { FrameAdjustService } from '../frames/frame-adjust.service'
import { RevisionsController } from '../frames/revisions.controller'
import { PipelineModule } from '../pipeline/pipeline.module'
import { requireGateway, traceOf } from './request-guard'
import { FilesController } from '../storage/files.controller'
import { GradingInternalController } from './internal.controller'
import { ImagesService } from './images.service'
import { ReportReadService } from './report-read.service'
import { ReportsService } from './reports.service'
import { GpuReviewController, GpuReviewLatestController } from './gpu-review.controller'
import { GpuReviewService } from './gpu-review.service'
import { GpuConfirmService } from './gpu-confirm.service'

@Controller('children')
export class GradingController {
  constructor(
    private readonly images: ImagesService,
    private readonly reports: ReportsService,
    private readonly reportRead: ReportReadService,
  ) {}

  @Post(':childId/grading-images')
  @UseInterceptors(FileInterceptor('image', { limits: { fileSize: 2_500_000 } }))
  uploadImage(
    @Param('childId') childId: string,
    @UploadedFile() image: { buffer: Buffer; mimetype: string } | undefined,
    @Req() req: Request,
  ) {
    requireGateway(req)
    return this.images.upload(childId, image)
  }

  @Post(':childId/grading-reports')
  createReport(
    @Param('childId') childId: string,
    @Body() body: Record<string, unknown>,
    @Req() req: Request,
  ) {
    requireGateway(req)
    return this.reports.create(childId, body ?? {}, req.headers['idempotency-key'], traceOf(req))
  }

  @Get(':childId/grading-reports')
  @HttpCode(200)
  listReports(
    @Param('childId') childId: string,
    @Query('cursor') cursor: unknown,
    @Query('limit') limit: unknown,
    @Req() req: Request,
  ) {
    requireGateway(req)
    return this.reportRead.list(childId, cursor, limit)
  }

  @Post(':childId/grading-reports/:reportId/retry')
  @HttpCode(200)
  retryReport(
    @Param('childId') childId: string,
    @Param('reportId') reportId: string,
    @Req() req: Request,
  ) {
    requireGateway(req)
    return this.reports.retry(childId, reportId)
  }

  @Get(':childId/grading-reports/:reportId')
  @HttpCode(200)
  getReport(
    @Param('childId') childId: string,
    @Param('reportId') reportId: string,
    @Req() req: Request,
  ) {
    requireGateway(req)
    return this.reportRead.get(childId, reportId)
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
  imports: [PipelineModule],
  providers: [ImagesService, ReportsService, ReportReadService, FrameAdjustService, GpuReviewService, GpuConfirmService],
  controllers: [GradingController, RevisionsController, FilesController, GradingInternalController,
    GpuReviewController, GpuReviewLatestController, HealthController],
})
export class GradingModule {}

