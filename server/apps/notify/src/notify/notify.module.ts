/**
 * 通知 HTTP 入口（保持薄：凭据与字段校验后委托 Service）。
 * 设备是**账号级**资源，路径不带 childId：`/notify/devices`。
 */
import { Body, Controller, Delete, Get, Headers, HttpCode, Module, Param, Post, Req, Res } from '@nestjs/common'
import type { Request, Response } from 'express'
import { PrismaModule } from '../prisma/prisma.module'
import { DevicesService } from './devices.service'
import { requireAccount } from './notify-guard'
import { PushModule } from './push/push.module'

@Controller('notify')
export class NotifyController {
  constructor(private readonly devices: DevicesService) {}

  /** 登录后上报；同 RegistrationID 重复上报 = 刷新心跳（200），首次绑定 201。 */
  @Post('devices')
  async register(
    @Body() body: Record<string, unknown>,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { created, response } = await this.devices.register(requireAccount(req), body, idempotencyKey)
    // 新建绑定 201、刷新心跳 200（D5：POST 建资源 201，其余显式指定）
    res.status(created ? 201 : 200)
    return response
  }

  /** 登出解绑；幂等，重复调用仍 200。 */
  @HttpCode(200)
  @Delete('devices/:registrationId')
  unregister(@Param('registrationId') registrationId: string, @Req() req: Request) {
    return this.devices.unregister(requireAccount(req), registrationId)
  }

  /** 当前账号仍有效的设备（排查用）。 */
  @HttpCode(200)
  @Get('devices')
  list(@Req() req: Request) {
    return this.devices.list(requireAccount(req))
  }
}

@Controller()
class HealthController {
  @Get('healthz')
  health() {
    return { ok: true }
  }
}

@Module({
  imports: [PrismaModule, PushModule],
  controllers: [NotifyController, HealthController],
  providers: [DevicesService],
  exports: [DevicesService],
})
export class NotifyModule {}
