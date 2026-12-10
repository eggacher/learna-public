/**
 * JWT 签发与校验（技术决策 D4）。
 * S0 只用 access token；refresh 及按设备吊销在 S1 落地。
 */
import jwt from 'jsonwebtoken'

export interface JwtClaims {
  /** 账号（家长）ID */
  sub: string
  username: string
}

export const ACCESS_TOKEN_TTL = '2h'

export function signAccessToken(claims: JwtClaims, secret: string): string {
  return jwt.sign(claims, secret, { expiresIn: ACCESS_TOKEN_TTL })
}

/** 校验失败抛错（jsonwebtoken 的 TokenExpiredError / JsonWebTokenError），调用方转 401 */
export function verifyAccessToken(token: string, secret: string): JwtClaims {
  return jwt.verify(token, secret) as JwtClaims
}
