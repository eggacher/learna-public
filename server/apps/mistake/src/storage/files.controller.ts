/**
 * 签名图片读取：签名即凭据，不校验 JWT（否则无法直接放进 <img src>）。
 * 只做「校验签名 → 读对象」，不查业务归属；归属由写入时的 childId 路径保证。
 */
import { Controller, Get, HttpCode, Param, Query, Req, Res } from '@nestjs/common'
import { Inject } from '@nestjs/common'
import type { Request, Response } from 'express'
import { STORAGE, type StoragePort } from './storage.port'
import { storageKeyOf } from './storage.keys'

@Controller('mistake-files')
export class MistakeFilesController {
  constructor(@Inject(STORAGE) private readonly storage: StoragePort) {}

  @Get(':kind/:childId/:fileName')
  @HttpCode(200)
  async read(
    @Param('kind') kind: string,
    @Param('childId') childId: string,
    @Param('fileName') fileName: string,
    @Query('exp') exp: string,
    @Query('sig') sig: string,
    @Req() _req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const key = storageKeyOf(kind, childId, fileName)
    const expiresAt = Number(exp)
    // 任何一项不合法都统一回 403，不区分「key 不存在」与「签名不对」，避免探测。
    if (!key || !this.storage.verify(key, expiresAt, sig ?? '')) {
      res.status(403).type('application/problem+json').json({
        type: 'MISTAKE_FILE_FORBIDDEN',
        title: 'Forbidden',
        status: 403,
        detail: '图片地址无效或已过期',
      })
      return
    }
    try {
      const { content, contentType } = await this.storage.read(key)
      res.status(200).type(contentType).setHeader('cache-control', 'private, immutable').send(content)
    } catch {
      res.status(404).type('application/problem+json').json({
        type: 'MISTAKE_FILE_NOT_FOUND',
        title: 'Not Found',
        status: 404,
        detail: '图片不存在',
      })
    }
  }
}
