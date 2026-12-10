/**
 * 教辅资料录入接口：批量上传、列表、详情（轮询解析状态）、删除/取消。
 * 鉴权与孩子归属由网关完成；服务内按 childId 再过滤一遍。
 */
import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query, Req, UploadedFiles, UseInterceptors } from '@nestjs/common'
import type { Request } from 'express'
import { FileFieldsInterceptor } from '@nestjs/platform-express'
import { ProblemError } from '@server/http'
import { DictationService, parseOptionalDictationKind } from '../search/dictation.service'
import { MaterialsService } from './materials.service'
import { ExtractionWorker } from './extraction-worker.service'
import { requireGateway, traceOf } from './gateway-guard'

@Controller('children')
export class MaterialsController {
  constructor(
    private readonly materials: MaterialsService,
    private readonly worker: ExtractionWorker,
    private readonly dictation: DictationService,
  ) {}

  @Post(':childId/materials')
  @HttpCode(201)
  @UseInterceptors(FileFieldsInterceptor([{ name: 'files', maxCount: 10 }], { limits: { fileSize: 50 * 1024 * 1024 } }))
  async upload(
    @Param('childId') childId: string,
    @UploadedFiles() files: Record<string, { originalname: string; buffer: Buffer; mimetype: string; size: number }[]> | undefined,
    @Req() req: Request,
  ) {
    requireGateway(req)
    const result = await this.materials.upload(childId, files?.files)
    // 逐份立即触发解析；失败不影响上传返回（worker 轮询兜底）
    for (const material of result.materials) {
      void this.worker.kick(material.id)
    }
    return result
  }

  @Get(':childId/materials')
  @HttpCode(200)
  async list(
    @Param('childId') childId: string,
    @Query('status') status: string | undefined,
    @Query('limit') limit: string | undefined,
    @Req() req: Request,
  ) {
    requireGateway(req)
    return this.materials.list(childId, status, Number(limit ?? 50))
  }

  @Get(':childId/materials/:materialId')
  @HttpCode(200)
  async detail(@Param('childId') childId: string, @Param('materialId') materialId: string, @Req() req: Request) {
    requireGateway(req)
    return this.materials.detail(childId, materialId)
  }

  /**
   * 孩子端听写词表（S13 D4）：聊天卡片候选点选后前端拿全量词表建任务。
   * 与 internal 同一份取数逻辑，只是换成网关鉴权。
   */
  @Get(':childId/materials/dictation/:sectionId/wordlist')
  @HttpCode(200)
  dictationWordlist(
    @Param('childId') childId: string,
    @Param('sectionId') sectionId: string,
    @Query('kind') kind: string | undefined,
    @Req() req: Request,
  ) {
    requireGateway(req)
    // kind 不传=混排（S14 词句混排默认），传了精确过滤
    return this.dictation.getWordlist(childId, sectionId, parseOptionalDictationKind(kind))
  }

  /** 删除（解析中删除即取消）：级联清板块/条目/向量块与原图。 */
  @Delete(':childId/materials/:materialId')
  @HttpCode(200)
  async delete(@Param('childId') childId: string, @Param('materialId') materialId: string, @Req() req: Request) {
    requireGateway(req)
    await this.materials.delete(childId, materialId)
    return { ok: true }
  }

  /** 确认页保存（标题/板块名/条目类型与内容），DRAFT 态可改。 */
  @Patch(':childId/materials/:materialId')
  @HttpCode(200)
  async updateEntries(
    @Param('childId') childId: string,
    @Param('materialId') materialId: string,
    @Body() body: unknown,
    @Req() req: Request,
  ) {
    requireGateway(req)
    const input = validateUpdateInput(body)
    await this.materials.updateEntries(childId, materialId, input)
    return { ok: true }
  }

  /** 确认入库：DRAFT → CONFIRMED 冻结，发事件 + 异步建索引。 */
  @Post(':childId/materials/:materialId/confirm')
  @HttpCode(200)
  async confirm(@Param('childId') childId: string, @Param('materialId') materialId: string, @Req() req: Request) {
    requireGateway(req)
    return this.materials.confirm(childId, materialId, traceOf(req))
  }
}

/** 确认页保存入参校验：手写窄化，与范式文件一致（strict 模式不用装饰器校验）。 */
function validateUpdateInput(body: unknown): {
  title?: string
  sectionLabels?: Record<string, string>
  entryUpdates?: { id: string; kind?: string; payload?: unknown }[]
  entryDeletes?: string[]
} {
  if (typeof body !== 'object' || body === null) throw new ProblemError(400, 'MATERIAL_INVALID_BODY', '请求体必须是对象')
  const raw = body as Record<string, unknown>
  const input: {
    title?: string
    sectionLabels?: Record<string, string>
    entryUpdates?: { id: string; kind?: string; payload?: unknown }[]
    entryDeletes?: string[]
  } = {}
  if (raw.title !== undefined) {
    if (typeof raw.title !== 'string') throw new ProblemError(400, 'MATERIAL_INVALID_BODY', 'title 必须是字符串')
    input.title = raw.title
  }
  if (raw.sectionLabels !== undefined) {
    if (typeof raw.sectionLabels !== 'object' || raw.sectionLabels === null) throw new ProblemError(400, 'MATERIAL_INVALID_BODY', 'sectionLabels 必须是对象')
    input.sectionLabels = raw.sectionLabels as Record<string, string>
  }
  if (raw.entryUpdates !== undefined) {
    if (!Array.isArray(raw.entryUpdates)) throw new ProblemError(400, 'MATERIAL_INVALID_BODY', 'entryUpdates 必须是数组')
    input.entryUpdates = raw.entryUpdates.map((item) => {
      const entry = (typeof item === 'object' && item !== null ? item : {}) as Record<string, unknown>
      if (typeof entry.id !== 'string' || entry.id === '') throw new ProblemError(400, 'MATERIAL_INVALID_BODY', 'entryUpdates[].id 必须是非空字符串')
      return { id: entry.id, kind: entry.kind as string | undefined, payload: entry.payload }
    })
  }
  if (raw.entryDeletes !== undefined) {
    if (!Array.isArray(raw.entryDeletes)) throw new ProblemError(400, 'MATERIAL_INVALID_BODY', 'entryDeletes 必须是字符串数组')
    for (const entryId of raw.entryDeletes) {
      if (typeof entryId !== 'string' || entryId === '') throw new ProblemError(400, 'MATERIAL_INVALID_BODY', 'entryDeletes[] 必须是非空字符串')
    }
    input.entryDeletes = raw.entryDeletes
  }
  return input
}
