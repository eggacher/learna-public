/**
 * 受保护文件读取：只认短时效签名，不要求 JWT。
 * 这样图片可以直接进 <img src>，同时链接过期后自动失效；
 * 签名覆盖完整存储键与过期时间，改动任一字段都会验签失败。
 *
 * 路由显式写成「类型/孩子/文件名」三段，而不是通配符：
 * 存储键布局由本服务定义（见 storage.keys.ts），显式段在 Express 5 下更稳，
 * 也让非法路径在路由层就被挡掉。
 */
import { Controller, Get, Inject, Param, Query, Req, Res } from '@nestjs/common'
import type { Request, Response } from 'express'
import { ProblemError } from '@server/http'
import { STORAGE, type StoragePort } from './storage.port'
import { storageKeyOf } from './storage.keys'

@Controller('grading-files')
export class FilesController {
  constructor(@Inject(STORAGE) private readonly storage: StoragePort) {}

  @Get(':kind/:childId/:fileName')
  async read(
    @Param('kind') kind: string,
    @Param('childId') childId: string,
    @Param('fileName') fileName: string,
    @Query() query: Record<string, unknown>,
    @Res() res: Response,
    @Req() req: Request,
  ) {
    const key = storageKeyOf(kind, childId, fileName)
    const expiresAt = Number(query.exp)
    const signature = typeof query.sig === 'string' ? query.sig : ''
    // 签名不合法与路径不合法返回同一状态码，避免用响应差异探测图片是否存在。
    if (!key || !signature || !Number.isInteger(expiresAt) || !this.storage.verify(key, expiresAt, signature)) {
      throw new ProblemError(403, 'GRADING_FILE_FORBIDDEN', '图片链接无效或已过期')
    }
    let content: { content: Buffer; contentType: string }
    try {
      content = await this.storage.read(key)
    } catch {
      throw new ProblemError(404, 'GRADING_FILE_NOT_FOUND', '图片不存在')
    }
    res.type(content.contentType)
    // 内容不可变：同一 URL 上的图片永不改变，允许客户端长缓存。
    res.setHeader('cache-control', 'private, max-age=86400, immutable')
    res.setHeader('x-trace-id', (req.headers['x-trace-id'] as string | undefined) ?? '')
    res.end(content.content)
  }
}
