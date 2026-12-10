/** 图片预览入口：网关校验身份，服务再校验图片所属孩子。 */
import { Body, Controller, Get, HttpCode, Param, Patch, Post, Req } from '@nestjs/common'
import type { Request } from 'express'
import { GpuReviewService } from './gpu-review.service'
import { requireGateway, traceOf } from './request-guard'
import { GpuConfirmService } from './gpu-confirm.service'

@Controller('children/:childId/grading-images/:imageId/gpu-preview')
export class GpuReviewController {
  constructor(private readonly reviews: GpuReviewService, private readonly confirmations: GpuConfirmService) {}

  @Post()
  @HttpCode(200)
  preview(@Param('childId') childId: string, @Param('imageId') imageId: string, @Body() body: unknown, @Req() request: Request) {
    requireGateway(request)
    return this.reviews.preview(childId, imageId, body)
  }

  @Get(':previewId')
  @HttpCode(200)
  get(@Param('childId') childId: string, @Param('imageId') imageId: string,
    @Param('previewId') previewId: string, @Req() request: Request) {
    requireGateway(request)
    return this.reviews.get(childId, imageId, previewId)
  }

  @Patch(':previewId')
  @HttpCode(200)
  save(@Param('childId') childId: string, @Param('imageId') imageId: string,
    @Param('previewId') previewId: string, @Body() body: unknown, @Req() request: Request) {
    requireGateway(request)
    return this.reviews.save(childId, imageId, previewId, body)
  }

  @Post(':previewId/confirm')
  confirm(@Param('childId') childId: string, @Param('imageId') imageId: string,
    @Param('previewId') previewId: string, @Body() body: unknown, @Req() request: Request) {
    requireGateway(request)
    return this.confirmations.confirm(childId, imageId, previewId, body,
      request.headers['idempotency-key'], traceOf(request))
  }
}

@Controller('children/:childId/grading-images/gpu-preview-latest')
export class GpuReviewLatestController {
  constructor(private readonly reviews: GpuReviewService) {}

  @Get()
  @HttpCode(200)
  latest(@Param('childId') childId: string, @Req() request: Request) {
    requireGateway(request)
    return this.reviews.latest(childId)
  }
}
