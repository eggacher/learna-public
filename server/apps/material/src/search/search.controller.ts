/**
 * 教辅检索与资料修改的 internal 接口（服务间调用，内部令牌鉴权）。
 */
import { Controller, Get, HttpCode, Param, Query } from '@nestjs/common'
import type { Request } from 'express'
import { Req } from '@nestjs/common'
import { MaterialSearchService } from './search.service'
import { DictationService, parseOptionalDictationKind } from './dictation.service'
import { requireInternal } from '../materials/gateway-guard'
import { ProblemError } from '@server/http'

/** 词条检索条数：缺省 20（工具默认值），上限 50；非法值按缺省处理，不因一个查询参数报错。 */
function parseLimit(raw: string | undefined): number {
  const parsed = Number.parseInt(raw ?? '', 10)
  return Number.isFinite(parsed) ? parsed : 20
}

@Controller('internal/children')
export class MaterialSearchController {
  constructor(
    private readonly searchService: MaterialSearchService,
    private readonly dictationService: DictationService,
  ) {}

  /** 听写走 mode=exact（section+kind 精确词表）；解惑走缺省双路。 */
  @Get(':childId/material-search')
  @HttpCode(200)
  async search(
    @Param('childId') childId: string,
    @Query('q') query: string,
    @Query('section') sectionLabel: string | undefined,
    @Query('kind') kind: string | undefined,
    @Query('mode') mode: string | undefined,
    @Req() req: Request,
  ) {
    requireInternal(req)
    return this.searchService.search({
      childId,
      query: query ?? '',
      sectionLabel,
      kind,
      mode: mode === 'exact' ? 'exact' : undefined,
    })
  }

  /** 听写候选：同名板块跨多份资料时全部列出，按确认时间倒序（最近确认优先）。 */
  @Get(':childId/dictation-candidates')
  @HttpCode(200)
  async dictationCandidates(
    @Param('childId') childId: string,
    @Query('section') sectionLabel: string,
    @Query('kind') kind: string | undefined,
    @Req() req: Request,
  ) {
    requireInternal(req)
    if (!sectionLabel?.trim()) {
      throw new ProblemError(400, 'MATERIAL_DICTATION_SECTION_REQUIRED', '缺板块名')
    }
    return this.dictationService.listCandidates(childId, sectionLabel, parseOptionalDictationKind(kind))
  }

  /**
   * 词条级听写检索（S26）：孩子点名要听写某个词时用，不要求先报板块。
   * 精确 + 关键词匹配、跨资料按词条原文去重；不走向量 top-K。
   */
  @Get(':childId/dictation-words')
  @HttpCode(200)
  async dictationWords(
    @Param('childId') childId: string,
    @Query('q') query: string,
    @Query('kind') kind: string | undefined,
    @Query('limit') limit: string | undefined,
    @Req() req: Request,
  ) {
    requireInternal(req)
    return this.dictationService.searchWords(
      childId,
      query ?? '',
      parseOptionalDictationKind(kind),
      parseLimit(limit),
    )
  }

  /** 听写词表：全量词条（听写漏词是事故级错误，不走 top-K）。 */
  @Get(':childId/dictation-wordlist/:sectionId')
  @HttpCode(200)
  async dictationWordlist(
    @Param('childId') childId: string,
    @Param('sectionId') sectionId: string,
    @Query('kind') kind: string | undefined,
    @Req() req: Request,
  ) {
    requireInternal(req)
    return this.dictationService.getWordlist(childId, sectionId, parseOptionalDictationKind(kind))
  }
}
