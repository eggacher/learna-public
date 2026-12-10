/** 装配任务接口及服务，替代 S0 临时建任务端点。 */
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Module,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common'
import type { Request } from 'express'
import { FileFieldsInterceptor, FileInterceptor } from '@nestjs/platform-express'
import { PhotoRecognitionService } from './photo-recognition.service'
import { ProblemError } from '@server/http'
import { verifyAccessToken } from '@server/auth'
import { TaskOperations } from './task-operations'
import { TasksService } from './tasks.service'
import { TaskOccupancyService } from './task-occupancy.service'
import { FocusSessionService } from './focus-session.service'
import { FocusHistoryService } from './focus-history.service'
import { TaskRollover } from './task-rollover.service'
import { TaskScheduler } from './task-scheduler.service'
import { PrismaService } from '../prisma/prisma.module'
import { DictationTaskService } from './dictation.service'
import { DictationGradingService } from './dictation-grading'
import { TaskWeeklySummaryService } from './task-weekly-summary.service'
import { StudyReportService } from './study-report.service'
import { TaskTimeCorrectionService } from './task-time-correction.service'
import { validateCorrectionBody } from './task-time-correction.service'
import { runWithObservation } from '@server/llm'
import { ObservabilityModule } from '../observability/observability.module'
import { LlmObservationService } from '../observability/llm-observation.service'

@Controller('children')
export class TasksController {
  constructor(
    private readonly tasks: TasksService,
    private readonly operations: TaskOperations,
    private readonly photoRecognition: PhotoRecognitionService,
    private readonly occupancy: TaskOccupancyService,
    private readonly focus: FocusSessionService,
    private readonly focusHistory: FocusHistoryService,
    private readonly studyReport: StudyReportService,
    private readonly timeCorrection: TaskTimeCorrectionService,
    private readonly dictation: DictationTaskService,
    private readonly observation: LlmObservationService,
  ) {}

  /** 听写任务（S13 D 步）：点词表卡片建任务；同板块未完成时幂等复用。 */
  @Post(':childId/tasks/dictation-tasks')
  createDictationTask(@Param('childId') childId: string, @Body() body: unknown, @Req() req: Request) {
    requireGateway(req)
    return this.dictation.createDictationTask(childId, body)
  }

  /** 独立读取听写记录，兼容原作业任务。 */
  @Get(':childId/tasks/:taskId/dictation')
  @HttpCode(200)
  getDictationRecord(@Param('childId') childId: string, @Param('taskId') taskId: string, @Req() req: Request) {
    requireGateway(req)
    return this.dictation.getDictationRecord(childId, taskId)
  }

  /** 听写结果回传：客户端规则判分，服务端对账词条并置 DONE、发完成事件。 */
  @Post(':childId/tasks/:taskId/dictation-result')
  @HttpCode(200)
  submitDictationResult(
    @Param('childId') childId: string,
    @Param('taskId') taskId: string,
    @Body() body: unknown,
    @Req() req: Request,
  ) {
    requireGateway(req)
    return this.dictation.submitDictationResult(childId, taskId, body, traceOf(req))
  }

  /** 纸笔听写拍照批改（S14）：照片+词表 → VLM 转写 → 服务端判对 → 直接交卷。
   * entryIds：本次实际听的有序子集（multipart 文本字段，JSON 字符串），缺省全量。 */
  @Post(':childId/tasks/:taskId/dictation-grade')
  @HttpCode(200)
  // 多页：新客户端按顺序传 images（最多 4 页）；image 单张保留给旧包，两者可同时存在
  @UseInterceptors(
    FileFieldsInterceptor(
      [{ name: 'image', maxCount: 1 }, { name: 'images', maxCount: 4 }],
      { limits: { fileSize: 2_500_000 } },
    ),
  )
  gradePaperDictation(
    @Param('childId') childId: string,
    @Param('taskId') taskId: string,
    @Req() req: Request,
  ) {
    requireGateway(req)
    const body = req.body as Record<string, unknown> | undefined
    // multer 把文件挂在 req.files 上，express 的 Request 类型里没有这个字段
    const uploadedFiles = (req as Request & { files?: Record<string, { buffer: Buffer; mimetype: string }[]> }).files
    const pages = [...(uploadedFiles?.images ?? []), ...(uploadedFiles?.image ?? [])]
    // S19 P0：听写转写挂观测上下文（用任务 id 关联）
    return runWithObservation(
      { sink: this.observation, traceId: `task-dictation:${taskId}` },
      () => this.dictation.gradePaperDictation(childId, taskId, pages, traceOf(req), body?.entryIds),
    )
  }

  @Post(':childId/tasks')
  async create(@Param('childId') childId: string, @Body() body: Record<string, unknown>, @Req() req: Request) {
    const parentId = requireGateway(req)
    return this.tasks.create(childId, body, parentId, traceOf(req))
  }

  @Post(':childId/tasks/photo-draft')
  @HttpCode(200)
  @UseInterceptors(FileInterceptor('image', { limits: { fileSize: 2_500_000 } }))
  recognizePhoto(@Req() req: Request, @UploadedFile() image: { buffer: Buffer; mimetype: string } | undefined) {
    requireGateway(req)
    // S19 P0：拍照识别挂观测上下文（用请求 traceId 关联）
    return runWithObservation(
      { sink: this.observation, traceId: `task-photo:${traceOf(req)}` },
      () => this.photoRecognition.recognize(image),
    )
  }

  @Post(':childId/tasks/from-photo')
  createFromPhoto(@Param('childId') childId: string, @Body() body: { items?: unknown }, @Req() req: Request) {
    return this.tasks.createFromPhoto(childId, body?.items, requireGateway(req), traceOf(req), req.headers['idempotency-key'])
  }

  @Get(':childId/tasks/today')
  @HttpCode(200)
  listToday(@Param('childId') childId: string, @Req() req: Request) {
    requireGateway(req)
    return this.operations.listToday(childId)
  }

  @Get(':childId/tasks/focus-achievement')
  @HttpCode(200)
  focusAchievement(@Param('childId') childId: string, @Req() req: Request) {
    requireGateway(req)
    return this.studyReport.focusAchievement(childId)
  }

  @Get(':childId/tasks/daily-report')
  @HttpCode(200)
  dailyReport(@Param('childId') childId: string, @Query('date') date: string | undefined, @Req() req: Request) {
    requireGateway(req)
    if (!date) {
      throw new ProblemError(400, 'TASK_DATE_INVALID', '请提供日期')
    }
    return this.studyReport.dailyReport(childId, date)
  }

  /**
   * 人工修正某天的实际起止（S33）：家长补录或纠正记录时间。
   * 只改回执展示，不动专注时长与达成率；两端都为 null 表示恢复自动记录。
   */
  @Put(':childId/tasks/:taskId/time-correction')
  @HttpCode(200)
  async correctTime(
    @Param('childId') childId: string,
    @Param('taskId') taskId: string,
    @Body() body: unknown,
    @Req() req: Request,
  ) {
    requireGateway(req)
    const input = validateCorrectionBody(body)
    await this.timeCorrection.correct(childId, taskId, input)
    return this.studyReport.dailyReport(childId, input.date)
  }

  @Post(':childId/tasks/:taskId/occupancy')
  @HttpCode(200)
  acquireOccupancy(@Param('childId') childId: string, @Param('taskId') taskId: string, @Body() body: { deviceId?: unknown }, @Req() req: Request) {
    requireGateway(req)
    return this.occupancy.acquire(childId, taskId, body?.deviceId)
  }

  @Get(':childId/tasks/:taskId/occupancy')
  inspectOccupancy(@Param('childId') childId: string, @Param('taskId') taskId: string, @Req() req: Request) {
    requireGateway(req)
    return this.occupancy.inspect(childId, taskId)
  }

  @Post(':childId/tasks/:taskId/occupancy/force-release')
  @HttpCode(200)
  forceRelease(@Param('childId') childId: string, @Param('taskId') taskId: string, @Body() body: { leaseId?: unknown }, @Req() req: Request) {
    requireGateway(req)
    return this.occupancy.forceRelease(childId, taskId, body?.leaseId)
  }

  @Delete(':childId/tasks/:taskId/occupancy')
  @HttpCode(200)
  releaseOccupancy(@Param('childId') childId: string, @Param('taskId') taskId: string, @Body() body: { deviceId?: unknown; leaseId?: unknown }, @Req() req: Request) {
    requireGateway(req)
    return this.occupancy.release(childId, taskId, body?.deviceId, body?.leaseId)
  }

  @Put(':childId/tasks/:taskId/occupancy/heartbeat')
  @HttpCode(200)
  heartbeatOccupancy(@Param('childId') childId: string, @Param('taskId') taskId: string, @Body() body: { deviceId?: unknown }, @Req() req: Request) {
    requireGateway(req)
    return this.occupancy.heartbeat(childId, taskId, body?.deviceId)
  }

  @Get(':childId/tasks/:taskId/focus-sessions')
  @HttpCode(200)
  listFocus(
    @Param('childId') childId: string,
    @Param('taskId') taskId: string,
    @Query('date') date: string | undefined,
    @Query('cursor') cursor: string | undefined,
    @Query('limit') limit: string | undefined,
    @Req() req: Request,
  ) {
    requireGateway(req)
    return this.focusHistory.list(childId, taskId, date, cursor, limit)
  }

  @Post(':childId/tasks/:taskId/focus-sessions')
  startFocus(
    @Param('childId') childId: string,
    @Param('taskId') taskId: string,
    @Body() body: { deviceId?: unknown; plannedMinutes?: unknown },
    @Req() req: Request,
  ) {
    const parentId = requireGateway(req)
    return this.focus.start(childId, taskId, body, { parentId, traceId: traceOf(req) })
  }

  @Patch(':childId/tasks/:taskId/focus-sessions/:sessionId/pause')
  @HttpCode(200)
  pauseFocus(
    @Param('childId') childId: string,
    @Param('taskId') taskId: string,
    @Param('sessionId') sessionId: string,
    @Body() body: Record<string, unknown>,
    @Req() req: Request,
  ) {
    const parentId = requireGateway(req)
    return this.focus.pause(childId, taskId, sessionId, body, { parentId, traceId: traceOf(req) })
  }

  @Patch(':childId/tasks/:taskId/focus-sessions/:sessionId/resume')
  @HttpCode(200)
  resumeFocus(
    @Param('childId') childId: string,
    @Param('taskId') taskId: string,
    @Param('sessionId') sessionId: string,
    @Body() body: Record<string, unknown>,
    @Req() req: Request,
  ) {
    const parentId = requireGateway(req)
    return this.focus.resume(childId, taskId, sessionId, body, { parentId, traceId: traceOf(req) })
  }

  @Patch(':childId/tasks/:taskId/focus-sessions/:sessionId/finish')
  @HttpCode(200)
  finishFocus(
    @Param('childId') childId: string,
    @Param('taskId') taskId: string,
    @Param('sessionId') sessionId: string,
    @Body() body: Record<string, unknown>,
    @Req() req: Request,
  ) {
    const parentId = requireGateway(req)
    return this.focus.finish(childId, taskId, sessionId, body, { parentId, traceId: traceOf(req) })
  }

  @Patch(':childId/tasks/:taskId/complete')
  @HttpCode(200)
  complete(@Param('childId') childId: string, @Param('taskId') taskId: string, @Body() body: { leaseId?: unknown }, @Req() req: Request) {
    return this.operations.changeTask(childId, taskId, requireGateway(req), traceOf(req), 'complete', body?.leaseId)
  }

  @Delete(':childId/tasks/:taskId')
  @HttpCode(200)
  remove(@Param('childId') childId: string, @Param('taskId') taskId: string, @Body() body: { leaseId?: unknown }, @Req() req: Request) {
    return this.operations.changeTask(childId, taskId, requireGateway(req), traceOf(req), 'remove', body?.leaseId)
  }

  @Patch(':childId/tasks/:taskId')
  @HttpCode(200)
  updateEstimatedMinutes(@Param('childId') childId: string, @Param('taskId') taskId: string, @Body() body: unknown, @Req() req: Request) {
    requireGateway(req)
    return this.operations.updateEstimatedMinutes(childId, taskId, body)
  }
}

/**
 * 内部归属查询：供批改服务校验 taskId 属于该孩子（只读，不写任务）。
 * 不走 JWT，改用内部令牌；与 account 的 childId 归属校验同一模式。
 */
@Controller('internal')
class InternalController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly weeklySummary: TaskWeeklySummaryService,
  ) {}

  @Get('children/:childId/tasks/:taskId/ownership')
  @HttpCode(200)
  async taskOwnership(
    @Param('childId') childId: string,
    @Param('taskId') taskId: string,
    @Req() req: Request,
  ) {
    if (req.headers['x-internal-token'] !== (process.env.INTERNAL_TOKEN ?? 'dev-internal-change-me')) {
      throw new ProblemError(401, 'TASK_INTERNAL_UNAUTHORIZED', '内部令牌无效')
    }
    const task = await this.prisma.task.findUnique({ where: { id: taskId }, select: { childId: true } })
    if (!task || task.childId !== childId) {
      throw new ProblemError(404, 'TASK_NOT_FOUND', '任务不存在')
    }
    return { taskId, childId }
  }

  /**
   * 任务周统计（S7 周报用，只读）：四类计数 + 专注秒数。
   * weekStart 必须是周一（上海日历日），非法值直接 400——宁可让调用方修正，
   * 也不要算出一个「跨了半周」的错数字。
   */
  @Get('children/:childId/task-weekly-summary')
  @HttpCode(200)
  async taskWeeklySummary(
    @Param('childId') childId: string,
    @Query('weekStart') weekStart: string | undefined,
    @Req() req: Request,
  ) {
    if (req.headers['x-internal-token'] !== (process.env.INTERNAL_TOKEN ?? 'dev-internal-change-me')) {
      throw new ProblemError(401, 'TASK_INTERNAL_UNAUTHORIZED', '内部令牌无效')
    }
    const monday = parseWeekStart(weekStart)
    return this.weeklySummary.summarize(childId, monday)
  }

  /**
   * 听写完成率（S13 E 步在线指标，只读）：DICTATION 任务建成数 vs 完成数。
   * 采纳率（词表卡片 → 开始听写）由 tutor 端点提供卡片数，报表页合并计算。
   */
  @Get('dictation-stats')
  @HttpCode(200)
  async dictationStats(@Query('childId') childId: string | undefined, @Req() req: Request) {
    if (req.headers['x-internal-token'] !== (process.env.INTERNAL_TOKEN ?? 'dev-internal-change-me')) {
      throw new ProblemError(401, 'TASK_INTERNAL_UNAUTHORIZED', '内部令牌无效')
    }
    const base = { type: 'DICTATION', status: { not: 'REMOVED' }, ...(childId ? { childId } : {}) }
    const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
    const [total, done, recentTotal, recentDone] = await Promise.all([
      this.prisma.task.count({ where: base }),
      this.prisma.task.count({ where: { ...base, status: { in: ['DONE', 'OVERDUE_DONE'] } } }),
      this.prisma.task.count({ where: { ...base, createdAt: { gte: since } } }),
      this.prisma.task.count({ where: { ...base, createdAt: { gte: since }, status: { in: ['DONE', 'OVERDUE_DONE'] } } }),
    ])
    return {
      total,
      done,
      completionRatio: total === 0 ? null : Number((done / total).toFixed(4)),
      recent: {
        total: recentTotal,
        done: recentDone,
        completionRatio: recentTotal === 0 ? null : Number((recentDone / recentTotal).toFixed(4)),
      },
    }
  }
}

/** 只接受「周一」的 YYYY-MM-DD：周统计按自然周，别让调用方传出跨半周的时间窗。 */
function parseWeekStart(raw: string | undefined): string {
  if (!raw || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    throw new ProblemError(400, 'TASK_WEEK_INVALID', 'weekStart 必须是 YYYY-MM-DD')
  }
  const date = new Date(`${raw}T00:00:00Z`)
  if (Number.isNaN(date.getTime())) {
    throw new ProblemError(400, 'TASK_WEEK_INVALID', 'weekStart 不是有效日期')
  }
  // getUTCDay: 0=周日，1=周一
  if (date.getUTCDay() !== 1) {
    throw new ProblemError(400, 'TASK_WEEK_INVALID', 'weekStart 必须是周一')
  }
  return raw
}

@Controller()
class HealthController {
  @Get('healthz')
  health() {
    return { ok: true }
  }
}

@Module({
  imports: [ObservabilityModule],
  providers: [
    TasksService,
    TaskOperations,
    PhotoRecognitionService,
    DictationGradingService,
    TaskOccupancyService,
    FocusSessionService,
    FocusHistoryService,
    TaskRollover,
    TaskScheduler,
    TaskWeeklySummaryService,
    StudyReportService,
    TaskTimeCorrectionService,
    DictationTaskService,
  ],
  controllers: [TasksController, InternalController, HealthController],
})
export class TasksModule {}

function traceOf(req: Request): string {
  return (req.headers['x-trace-id'] as string | undefined) ?? 'no-trace'
}

function requireGateway(req: Request): string {
  const auth = req.headers.authorization
  if (!auth?.startsWith('Bearer ')) {
    throw new ProblemError(401, 'TASK_UNAUTHENTICATED', '缺少 Bearer 令牌')
  }
  let parentId: string
  try {
    parentId = verifyAccessToken(auth.slice(7), process.env.JWT_SECRET ?? 'dev-secret-change-me').sub
  } catch {
    throw new ProblemError(401, 'TASK_INVALID_TOKEN', '令牌无效')
  }
  // 只接受网关归属校验后注入的内部令牌，防止绕过网关直连。
  if (req.headers['x-internal-token'] !== (process.env.INTERNAL_TOKEN ?? 'dev-internal-change-me')) {
    throw new ProblemError(401, 'TASK_INTERNAL_UNAUTHORIZED', '缺少可信网关凭据')
  }
  return parentId
}
