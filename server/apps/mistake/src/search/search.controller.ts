/**
 * 检索与索引维护接口。
 *
 * - 面向客户端：`GET /children/:childId/mistakes/search?q=&limit=`，资格与孩子约束在服务端完成；
 * - 面向运维：内部重建接口，按需为某个孩子或全量重排索引任务（换切片策略/换模型后用）。
 */
import { BadRequestException, Body, Controller, Get, Headers, HttpCode, Param, Post, Query, Req } from '@nestjs/common'
import type { Request } from 'express'
import { ProblemError } from '@server/http'
import { requireInternal } from '../mistakes/gateway-guard'
import { SemanticIndexService } from './index.service'
import { emptyResult, SemanticSearchService } from './search.service'

@Controller()
export class SearchController {
  constructor(
    private readonly search: SemanticSearchService,
    private readonly index: SemanticIndexService,
  ) {}

  // 用独立路径而不是 /mistakes/search：后者会被 mistakes/:mistakeId 先匹配走，
  // 依赖控制器注册顺序太脆弱，换个名字直接消除歧义。
  @Get('children/:childId/mistake-search')
  async find(
    @Param('childId') childId: string,
    @Query('q') q: string | undefined,
    @Query('limit') limit: string | undefined,
  ) {
    const parsed = parseSearchRequest(q, limit)
    // 空查询不报错也不返回全量：相似搜索只提供候选，不是列表接口
    if (!parsed) return emptyResult()
    return this.search.search(childId, parsed.query, parsed.limit)
  }
}

/**
 * 服务端跨上下文检索（S8 拍板 #7）：供小书童在对话里回顾历史错题。
 * 与网关端点同形状（含 routes/rerank/degradedReasons），降级不伪装成「找到了」；
 * 只认内部令牌，不经 JWT——调用方是 tutor 服务，不是客户端。
 */
@Controller('internal/children')
export class SearchInternalChildrenController {
  constructor(private readonly search: SemanticSearchService) {}

  @Get(':childId/mistake-search')
  @HttpCode(200)
  async find(
    @Param('childId') childId: string,
    @Query('q') q: string | undefined,
    @Query('limit') limit: string | undefined,
    @Req() req: Request,
  ) {
    requireInternal(req)
    const parsed = parseSearchRequest(q, limit)
    if (!parsed) return emptyResult()
    return this.search.search(childId, parsed.query, parsed.limit)
  }
}

/** 两个入口共用同一套参数口径：免得内部端点悄悄比客户端端点宽松。 */
function parseSearchRequest(q: string | undefined, limit: string | undefined): { query: string; limit: number } | null {
  const query = (q ?? '').trim()
  if (!query) return null

  const parsed = limit === undefined ? 10 : Number(limit)
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 30) {
    throw new BadRequestException({ type: 'MISTAKE_INVALID_LIMIT', detail: 'limit 必须是 1–30 的整数' })
  }
  return { query, limit: parsed }
}

@Controller('internal/mistakes')
export class SearchInternalController {
  constructor(private readonly index: SemanticIndexService) {}

  /** 重建索引任务：换切片策略或 embedding 模型后调用，不阻塞请求。 */
  @Post('reindex')
  async reindex(
    @Headers('x-internal-token') token: string | undefined,
    @Body() body: { childId?: string } | undefined,
  ) {
    if (token !== process.env.INTERNAL_TOKEN) throw new ProblemError(403, 'INVALID_INTERNAL_TOKEN')
    const enqueued = await this.index.enqueueRebuild({ childId: body?.childId })
    return { enqueued, identity: this.index.identity }
  }
}
