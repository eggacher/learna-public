/** 接收档案 HTTP 请求，鉴权后委托档案服务。 */
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Req,
} from '@nestjs/common'
import type { Request } from 'express'
import { ChildrenService } from './children.service'
import { requireParent, traceOf } from './profile-helpers'
import { requireInternal } from './internal'

@Controller()
export class ChildrenController {
  constructor(private readonly children: ChildrenService) {}
  @Post('children')
  create(@Body() body: Record<string, unknown>, @Req() req: Request) {
    return this.children.createChild(requireParent(req), body, traceOf(req))
  }
  @HttpCode(200)
  @Get('children')
  list(@Req() req: Request) {
    return this.children.listChildren(requireParent(req))
  }
  @HttpCode(200)
  @Patch('children/:id')
  update(
    @Param('id') id: string,
    @Body() body: Record<string, unknown>,
    @Req() req: Request,
  ) {
    return this.children.updateChild(id, requireParent(req), body)
  }
  @HttpCode(200)
  @Patch('children/:id/review-limit')
  limit(
    @Param('id') id: string,
    @Body() body: { value?: unknown },
    @Req() req: Request,
  ) {
    return this.children.setReviewLimit(
      id,
      requireParent(req),
      body.value,
      traceOf(req),
    )
  }
  @HttpCode(200)
  @Get('internal/children/:id/ownership')
  ownership(@Param('id') id: string, @Req() req: Request) {
    requireInternal(req)
    return this.children.getOwnership(id)
  }

  /** S6 出题需要年级判断难度；只读档案字段，不返回昵称头像等展示信息。 */
  @HttpCode(200)
  @Get('internal/children/:id/profile')
  profile(@Param('id') id: string, @Req() req: Request) {
    requireInternal(req)
    return this.children.getProfile(id)
  }

  /** S9 推送要「推给谁」与「横幅叫谁」：只读，只认内部令牌。 */
  @HttpCode(200)
  @Get('internal/children/:id/notification-target')
  notifyTarget(@Param('id') id: string, @Req() req: Request) {
    requireInternal(req)
    return this.children.getNotifyTarget(id)
  }

  /** S6 凌晨排计划读「当日已生效上限」；只读、只认内部令牌。 */
  @HttpCode(200)
  @Get('internal/children/:id/review-limit')
  effectiveReviewLimit(@Param('id') id: string, @Req() req: Request) {
    requireInternal(req)
    return this.children.getEffectiveReviewLimit(id)
  }
}
