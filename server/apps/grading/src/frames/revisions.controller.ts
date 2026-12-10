/**
 * 题框调整与申诉入口。
 * 两个接口都要求 `expectedRevision`：并发时（家长两端同时操作）旧版本写入必须被拒，
 * 而不是后到的静默覆盖。
 */
import { Body, Controller, HttpCode, Module, Param, Patch, Post, Req } from '@nestjs/common'
import type { Request } from 'express'
import { AppealsService } from '../appeals/appeals.service'
import { PipelineModule } from '../pipeline/pipeline.module'
import { FrameAdjustService } from './frame-adjust.service'
import { requireGateway, traceOf } from '../grading/request-guard'

@Controller('children')
export class RevisionsController {
  constructor(
    private readonly frames: FrameAdjustService,
    private readonly appeals: AppealsService,
  ) {}

  @Patch(':childId/grading-reports/:reportId/frames/:frameId')
  @HttpCode(200)
  adjust(
    @Param('childId') childId: string,
    @Param('reportId') reportId: string,
    @Param('frameId') frameId: string,
    @Body() body: Record<string, unknown>,
    @Req() req: Request,
  ) {
    requireGateway(req)
    return this.frames.adjust(childId, reportId, frameId, {
      bbox: body?.bbox,
      expectedRevision: body?.expectedRevision,
    })
  }

  @Post(':childId/grading-reports/:reportId/frames/:frameId/appeals')
  @HttpCode(201)
  appeal(
    @Param('childId') childId: string,
    @Param('reportId') reportId: string,
    @Param('frameId') frameId: string,
    @Body() body: Record<string, unknown>,
    @Req() req: Request,
  ) {
    requireGateway(req)
    return this.appeals.create(childId, reportId, frameId, body ?? {}, traceOf(req))
  }
}

@Module({
  imports: [PipelineModule],
  controllers: [RevisionsController],
})
export class RevisionsModule {}
