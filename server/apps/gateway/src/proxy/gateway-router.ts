/**
 * gateway 路由与鉴权（技术决策 D1 通讯纪律 / D4）：
 * - /api/v1/auth/* → account；/api/v1/children/{childId}/tasks* → task；
 *   /api/v1/children/{childId}/grading-* 与 /api/v1/grading-files/* → grading；其余 /api/v1/children* → account
 * - JWT 校验 + childId 归属校验（查询 account /internal/ownership，使用内部令牌）
 * - 注入/生成 x-trace-id 并向下游透传（D5/D6 排障链路）
 *
 * 注意：转发是 express 中间件，不走 Nest Guard —— 鉴权在本文件内完成后再交给 proxy。
 */
import { randomUUID } from 'node:crypto'
import type { NextFunction, Request, Response, Router } from 'express'
import { Router as createRouter } from 'express'
import { createProxyMiddleware } from 'http-proxy-middleware'
import { verifyAccessToken } from '@server/auth'
import { ProblemError, reportGatewayHttpError } from '@server/http'

const ULID_RE = /^[0-9A-HJKMNP-TV-Z]{26}$/
const CHILD_PATH_RE = /^\/children\/([0-9A-HJKMNP-TV-Z]+)(\/|$)/
/** 免鉴权路径：注册/登录/刷新/登出（D4），以及签名自保护的图片读取路径。 */
const PUBLIC_PATHS = new Set(['/auth/register', '/auth/login', '/auth/refresh', '/auth/logout'])
/** 图片读取用短时效签名代替 JWT：链接要能直接进 <img>，签名由 grading 服务校验。 */
const SIGNED_FILE_PREFIX = '/grading-files/'
/** 批改路径：图片上传、报告读写都走 grading 服务。 */
const GRADING_PATH_RE = /^\/children\/[^/]+\/grading-(images|reports)(?:\/|$)/
/** 错题路径：收录操作、拍题上传、错题列表与详情都走 mistake 服务。 */
const MISTAKE_PATH_RE = /^\/children\/[^/]+\/(?:mistakes|mistake-collections|mistake-photos|mistake-search)(?:\/|$)/
/** 错题图片读取用短时效签名，与批改图片同处理：签名即凭据。 */
const MISTAKE_SIGNED_FILE_PREFIX = '/mistake-files/'
/** 复习路径：今日计划、作答、提交与拍照上传都走 review 服务。 */
const REVIEW_PATH_RE = /^\/children\/[^/]+\/(?:reviews|review-attempts|review-images)(?:\/|$)/
/** 复习作答照片同样走签名读取。 */
const REVIEW_SIGNED_FILE_PREFIX = '/review-files/'
/** 学情与周报：只读查询走 insight 服务。 */
const INSIGHT_PATH_RE = /^\/children\/[^/]+\/(?:insights|weekly-reports)(?:\/|$)/
/** 小书童辅导：会话、消息（/tutor/sessions）、题图与录音上传（/tutor-images、/tutor-audio）都走 tutor 服务（S8）。 */
const TUTOR_PATH_RE = /^\/children\/[^/]+\/tutor(?:\/sessions|-(?:images|audio))(?:\/|$)/
/** 对话媒体读取用短时效签名，与图片同处理：签名即凭据。 */
const TUTOR_SIGNED_FILE_PREFIX = '/tutor-files/'
/** 教辅资料（S13）：资料上传/列表/详情/确认、确认页条目修改与文件读取都走 material 服务。 */
const MATERIAL_PATH_RE = /^\/children\/[^/]+\/(?:materials|material-files)(?:\/|$)/
/** 教辅图片读取用短时效签名，与图片同处理：签名即凭据。 */
const MATERIAL_SIGNED_FILE_PREFIX = '/material-files/'
/** 评价报表（S13 E 步）：只读，走 material 服务（EvalRun 表在那边）。 */
const EVAL_PATH_RE = /^\/eval(?:\/|$)/
/**
 * 通知（S9）：设备注册/解绑走 notify 服务。
 * 路径刻意不带 childId——设备是账号级资源（拍板 #4：不区分家长/孩子设备）。
 */
const NOTIFY_PATH_RE = /^\/notify(?:\/|$)/

/** 需要先做 childId 归属校验、并经网关注入内部令牌的孩子数据路径。 */
function isChildDataPath(path: string): boolean {
  return (
    GRADING_PATH_RE.test(path) ||
    MISTAKE_PATH_RE.test(path) ||
    REVIEW_PATH_RE.test(path) ||
    INSIGHT_PATH_RE.test(path) ||
    TUTOR_PATH_RE.test(path) ||
    MATERIAL_PATH_RE.test(path) ||
    EVAL_PATH_RE.test(path) ||
    /^\/children\/[^/]+\/tasks(?:\/|$)/.test(path)
  )
}

export interface GatewayOptions {
  internalToken: string
  secret: string
  accountUrl: string
  taskUrl: string
  gradingUrl: string
  mistakeUrl: string
  reviewUrl: string
  insightUrl: string
  tutorUrl: string
  notifyUrl: string
  materialUrl: string
}

export function mountGatewayRouter(app: { use: (path: string, router: Router) => void }, options: GatewayOptions): void {
  const router = createRouter()

  const proxy = createProxyMiddleware({
    // 挂载在 /api/v1 之下，内部 req.url 已去掉前缀，原样转发即可
    router: (req) => {
      // req.url 带查询串，先剥离，否则 /grading-reports?limit=2 会匹配不上而被转去 account。
      const url = (req.url ?? '').split('?')[0]!
      if (/^\/children\/[^/]+\/tasks/.test(url)) return options.taskUrl
      if (MISTAKE_PATH_RE.test(url) || url.startsWith(MISTAKE_SIGNED_FILE_PREFIX)) return options.mistakeUrl
      if (REVIEW_PATH_RE.test(url) || url.startsWith(REVIEW_SIGNED_FILE_PREFIX)) return options.reviewUrl
      if (INSIGHT_PATH_RE.test(url)) return options.insightUrl
      if (TUTOR_PATH_RE.test(url) || url.startsWith(TUTOR_SIGNED_FILE_PREFIX)) return options.tutorUrl
      if (MATERIAL_PATH_RE.test(url) || url.startsWith(MATERIAL_SIGNED_FILE_PREFIX)) return options.materialUrl
      if (EVAL_PATH_RE.test(url)) return options.materialUrl
      if (NOTIFY_PATH_RE.test(url)) return options.notifyUrl
      if (GRADING_PATH_RE.test(url) || url.startsWith(SIGNED_FILE_PREFIX)) return options.gradingUrl
      return options.accountUrl
    },
    changeOrigin: true,
    xfwd: true,
    // 保留代理库默认错误处理器；额外插件只观察其已经写出的状态码。
    plugins: [(proxyServer) => {
      proxyServer.on('error', (_error, request, response) => {
        try {
          if (response && 'statusCode' in response && typeof response.statusCode === 'number' && response.statusCode >= 500) {
            reportGatewayHttpError(request?.method, response.statusCode)
          }
        } catch {
          // 观测故障不得影响代理库既有响应或异常处理。
        }
      })
    }],
  })

  router.use((req: Request, res: Response, next: NextFunction) => {
    void handleAuth(req, res, next, options)
  })
  router.use(proxy)

  app.use('/api/v1', router)
}

async function handleAuth(req: Request, res: Response, next: NextFunction, options: GatewayOptions): Promise<void> {
  // 网关不能把监控端点代理到业务账户服务，即便请求带有有效令牌。
  if (req.path === '/metrics' || req.path === '/metrics/') {
    res.sendStatus(404)
    return
  }
  ensureTraceId(req)
  const traceId = req.headers['x-trace-id'] as string
  try {
    // 白名单：认证四端点（注册/登录/刷新/登出）
    if (PUBLIC_PATHS.has(req.path)) return next()
    // 图片读取：签名即凭据，不校验 JWT（否则无法直接放进 <img src>）。
    if (req.path.startsWith(SIGNED_FILE_PREFIX)) return next()
    if (req.path.startsWith(MISTAKE_SIGNED_FILE_PREFIX)) return next()
    if (req.path.startsWith(REVIEW_SIGNED_FILE_PREFIX)) return next()
    if (req.path.startsWith(TUTOR_SIGNED_FILE_PREFIX)) return next()

    const auth = req.headers.authorization
    if (!auth?.startsWith('Bearer ')) {
      throw new ProblemError(401, 'AUTH_UNAUTHENTICATED', '缺少 Bearer 令牌')
    }
    const claims = verifyAccessToken(auth.slice(7), options.secret) // 失败抛错 → 401
    req.headers['x-parent-id'] = claims.sub

    // childId 归属校验：childId 只在路径参数出现（D4），越权一律 403
    const isChildData = isChildDataPath(req.path)
    const childId = extractChildId(req.path)
    // 任务与批改路由都必须先完成归属校验；不接受编码或格式异常的 childId 绕过匹配。
    if (isChildData && !childId) {
      throw new ProblemError(400, 'ACCOUNT_CHILD_ID_INVALID', '孩子档案标识无效')
    }
    if (childId) {
      let resp: Awaited<ReturnType<typeof fetch>>
      try {
        resp = await fetch(`${options.accountUrl}/internal/children/${childId}/ownership`, {
          headers: { 'x-trace-id': traceId, 'x-internal-token': options.internalToken },
        })
      } catch {
        throw new ProblemError(502, 'GATEWAY_UPSTREAM_ERROR', '归属校验服务暂不可用')
      }
      if (resp.status === 404) {
        throw new ProblemError(404, 'ACCOUNT_CHILD_NOT_FOUND', '孩子档案不存在')
      }
      if (!resp.ok) {
        throw new ProblemError(502, 'GATEWAY_UPSTREAM_ERROR', '归属校验服务暂不可用')
      }
      const { parentId } = (await resp.json()) as { parentId: string }
      if (parentId !== claims.sub) {
        throw new ProblemError(403, 'ACCOUNT_CHILD_NOT_OWNED', 'childId 不属于当前账号')
      }
    }
    // 覆盖客户端同名请求头，只向已通过校验的下游服务转发内部凭据。
    if (isChildData) {
      req.headers['x-internal-token'] = options.internalToken
    }
    next()
  } catch (err) {
    const problem =
      err instanceof ProblemError
        ? err
        : new ProblemError(401, 'AUTH_INVALID_TOKEN', '令牌无效或已过期')
    if (problem.status >= 500) {
      reportGatewayHttpError(req.method, problem.status, problem.type)
    }
    res.type('application/problem+json').status(problem.status).json({
      type: problem.type,
      title: problem.status === 401 ? 'Unauthorized' : problem.status === 403 ? 'Forbidden' : problem.status === 404 ? 'Not Found' : 'Error',
      status: problem.status,
      detail: problem.detail,
      traceId,
    })
  }
}

function ensureTraceId(req: Request): void {
  if (!req.headers['x-trace-id']) req.headers['x-trace-id'] = randomUUID()
}

function extractChildId(path: string): string | null {
  const m = path.match(CHILD_PATH_RE)
  return m?.[1] && ULID_RE.test(m[1]) ? m[1] : null
}
