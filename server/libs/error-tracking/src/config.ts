/** 受控追踪配置校验；默认禁用，禁止携带凭据和查询串的目标地址。 */
import { SERVICES } from './envelope'
import type { Environment, ServiceName } from './envelope'

export interface SenderConfig {
  service: ServiceName
  environment: Environment
  endpoint: string
  key: string
}

function validateEndpoint(endpoint: string): boolean {
  try {
    const url = new URL(endpoint)
    const localHttp = url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
    return (url.protocol === 'https:' || localHttp) && !url.username && !url.password && !url.search && !url.hash &&
      /^\/api\/\d+\/envelope\/$/.test(url.pathname)
  } catch {
    return false
  }
}

export function readSenderConfig(service: string): SenderConfig | undefined {
  const endpoint = process.env.ERROR_TRACKING_URL
  const key = process.env.ERROR_TRACKING_KEY
  const environment = process.env.ERROR_TRACKING_ENV
  if (!endpoint || !key || !environment || !(SERVICES as readonly string[]).includes(service) ||
      !['dev', 'gate', 'prod'].includes(environment) || !/^[a-fA-F0-9]{32}$/.test(key) || !validateEndpoint(endpoint)) {
    return undefined
  }
  return { service: service as ServiceName, environment: environment as Environment, endpoint, key }
}
