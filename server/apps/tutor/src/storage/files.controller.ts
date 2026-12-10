/**
 * 对话媒体读取：签名即凭据，不校验 JWT（否则无法直接放进图片组件/播放器）。
 * 只做「校验签名 → 读对象」，不查业务归属；归属由写入时的 childId 路径保证。
 */
import { Controller, Get, HttpCode, Inject, Param, Query, Res } from '@nestjs/common'
import type { Response } from 'express'
import { STORAGE, type StoragePort } from './storage.port'
import { animationKeyOf, storageKeyOf } from './storage.keys'

@Controller('tutor-files')
export class TutorFilesController {
  constructor(@Inject(STORAGE) private readonly storage: StoragePort) {}

  /** 动画 HTML（S18）：两段键、签名即凭据；指纹是哈希、无业务归属可查。 */
  @Get('animation/:fileName')
  @HttpCode(200)
  async readAnimation(
    @Param('fileName') fileName: string,
    @Query('exp') exp: string,
    @Query('sig') sig: string,
    @Res() res: Response,
  ): Promise<void> {
    const key = animationKeyOf(fileName)
    const expiresAt = Number(exp)
    if (!key || !this.storage.verify(key, expiresAt, sig ?? '')) {
      res.status(403).type('application/problem+json').json({
        type: 'TUTOR_FILE_FORBIDDEN',
        title: 'Forbidden',
        status: 403,
        detail: '媒体地址无效或已过期',
      })
      return
    }
    await this.sendObject(key, res)
  }

  @Get(':kind/:childId/:fileName')
  @HttpCode(200)
  async read(
    @Param('kind') kind: string,
    @Param('childId') childId: string,
    @Param('fileName') fileName: string,
    @Query('exp') exp: string,
    @Query('sig') sig: string,
    @Res() res: Response,
  ): Promise<void> {
    const key = storageKeyOf(kind, childId, fileName)
    const expiresAt = Number(exp)
    // 任何一项不合法都统一回 403，不区分「key 不存在」与「签名不对」，避免探测。
    if (!key || !this.storage.verify(key, expiresAt, sig ?? '')) {
      res.status(403).type('application/problem+json').json({
        type: 'TUTOR_FILE_FORBIDDEN',
        title: 'Forbidden',
        status: 403,
        detail: '媒体地址无效或已过期',
      })
      return
    }
    await this.sendObject(key, res)
  }

  private async sendObject(key: string, res: Response): Promise<void> {
    try {
      const { content, contentType } = await this.storage.read(key)
      res.status(200).type(contentType).setHeader('cache-control', 'private, immutable').send(content)
    } catch {
      res.status(404).type('application/problem+json').json({
        type: 'TUTOR_FILE_NOT_FOUND',
        title: 'Not Found',
        status: 404,
        detail: '媒体不存在',
      })
    }
  }
}
