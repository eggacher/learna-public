/**
 * 认证（S1 小步 A）：注册 / 登录 / refresh 轮换 / 登出。
 * 错误码按 D5 规则用 ACCOUNT_* 前缀（本服务发出）；响应码：注册 201，其余 200。
 */
import { Body, Controller, HttpCode, Injectable, Module, Post, Req, Inject } from '@nestjs/common'
import type { Request } from 'express'
import { EVENT_TYPES } from '@learna/contracts'
import { EVENT_BUS, EventBus, makeEnvelope } from '@server/bus'
import { ProblemError, newId } from '@server/http'
import { signAccessToken } from '@server/auth'
import { PrismaService } from '../prisma/prisma.module'
import { hashPassword, verifyPassword } from './password'
import { REFRESH_TOKEN_TTL_DAYS, generateRefreshToken, hashToken } from './refresh-token'

const JWT_SECRET = () => process.env.JWT_SECRET ?? 'dev-secret-change-me'

interface TokenPair {
  parentId: string
  accessToken: string
  refreshToken: string
}

function validateUsername(username: unknown): string {
  if (typeof username !== 'string' || username.length < 3 || username.length > 32) {
    throw new ProblemError(400, 'ACCOUNT_USERNAME_INVALID', '用户名需为 3-32 个字符（规则为 PRD 9.2 待决项，先占位）')
  }
  return username
}

function validatePassword(password: unknown): string {
  if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
    throw new ProblemError(400, 'ACCOUNT_PASSWORD_INVALID', '密码需为 8-128 个字符（规则为 PRD 9.2 待决项，先占位）')
  }
  return password
}

function validateDeviceLabel(label: unknown): string {
  if (label === undefined || label === null) return 'default'
  if (typeof label !== 'string' || label.length === 0 || label.length > 64) {
    throw new ProblemError(400, 'ACCOUNT_DEVICE_LABEL_INVALID', 'deviceLabel 需为 1-64 个字符')
  }
  return label
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(EVENT_BUS) private readonly bus: EventBus,
  ) {}

  async register(username: unknown, password: unknown, deviceLabel: unknown, traceId: string): Promise<TokenPair> {
    const uname = validateUsername(username)
    const pwd = validatePassword(password)
    const parentId = newId()
    const passwordHash = await hashPassword(pwd)
    try {
      await this.prisma.parent.create({ data: { id: parentId, username: uname, passwordHash } })
    } catch (err) {
      if ((err as { code?: string }).code === 'P2002') throw new ProblemError(409, 'ACCOUNT_USERNAME_TAKEN', '用户名已被占用')
      throw err
    }
    await this.bus.publish(
      makeEnvelope({
        eventType: EVENT_TYPES.accountRegistered,
        actor: { type: 'PARENT', id: parentId },
        traceId,
        payload: { parentId, username: uname },
      }),
    )
    return this.issueTokens(parentId, uname, validateDeviceLabel(deviceLabel))
  }

  async login(username: unknown, password: unknown, deviceLabel: unknown): Promise<TokenPair> {
    const uname = validateUsername(username)
    const pwd = validatePassword(password)
    const parent = await this.prisma.parent.findUnique({ where: { username: uname } })
    // 不区分"用户不存在/密码错"，避免探测；S0 无哈希的遗留账号同样走这里
    if (!parent?.passwordHash || !(await verifyPassword(parent.passwordHash, pwd))) {
      throw new ProblemError(401, 'ACCOUNT_INVALID_CREDENTIALS', '用户名或密码不正确')
    }
    return this.issueTokens(parent.id, parent.username, validateDeviceLabel(deviceLabel))
  }

  async refresh(refreshToken: unknown): Promise<TokenPair> {
    if (typeof refreshToken !== 'string' || refreshToken.length === 0) {
      throw new ProblemError(401, 'ACCOUNT_REFRESH_INVALID', 'refreshToken 无效')
    }
    const row = await this.prisma.refreshToken.findUnique({ where: { tokenHash: hashToken(refreshToken) } })
    if (!row || row.revokedAt || row.expiresAt.getTime() <= Date.now()) {
      throw new ProblemError(401, 'ACCOUNT_REFRESH_INVALID', 'refreshToken 无效或已过期')
    }
    const parent = await this.prisma.parent.findUnique({ where: { id: row.parentId } })
    if (!parent) throw new ProblemError(401, 'ACCOUNT_REFRESH_INVALID', 'refreshToken 无效')
    // 轮换：吊销旧串（重放旧串立即失效），再发新串
    await this.prisma.refreshToken.update({ where: { id: row.id }, data: { revokedAt: new Date() } })
    return this.issueTokens(parent.id, parent.username, row.deviceLabel)
  }

  async logout(refreshToken: unknown): Promise<{ ok: true }> {
    if (typeof refreshToken === 'string' && refreshToken.length > 0) {
      const row = await this.prisma.refreshToken.findUnique({ where: { tokenHash: hashToken(refreshToken) } })
      if (row && !row.revokedAt) {
        await this.prisma.refreshToken.update({ where: { id: row.id }, data: { revokedAt: new Date() } })
      }
    }
    // 幂等：未知/已吊销的令牌也返回成功，不泄露令牌状态
    return { ok: true }
  }

  private async issueTokens(parentId: string, username: string, deviceLabel: string): Promise<TokenPair> {
    const { token, tokenHash } = generateRefreshToken()
    await this.prisma.refreshToken.create({
      data: {
        id: newId(),
        parentId,
        deviceLabel,
        tokenHash,
        expiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_DAYS * 24 * 3600 * 1000),
      },
    })
    return { parentId, accessToken: signAccessToken({ sub: parentId, username }, JWT_SECRET()), refreshToken: token }
  }
}

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('register')
  register(@Body() body: { username?: unknown; password?: unknown; deviceLabel?: unknown }, @Req() req: Request) {
    return this.auth.register(body.username, body.password, body.deviceLabel, traceOf(req))
  }

  @Post('login')
  @HttpCode(200)
  login(@Body() body: { username?: unknown; password?: unknown; deviceLabel?: unknown }) {
    return this.auth.login(body.username, body.password, body.deviceLabel)
  }

  @Post('refresh')
  @HttpCode(200)
  refresh(@Body() body: { refreshToken?: unknown }) {
    return this.auth.refresh(body.refreshToken)
  }

  @Post('logout')
  @HttpCode(200)
  logout(@Body() body: { refreshToken?: unknown }) {
    return this.auth.logout(body.refreshToken)
  }
}

function traceOf(req: Request): string {
  return (req.headers['x-trace-id'] as string | undefined) ?? 'no-trace'
}

@Module({
  providers: [AuthService],
  controllers: [AuthController],
})
export class AuthModule {}
