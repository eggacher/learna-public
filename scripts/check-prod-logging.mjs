/** 校验产线发布既使用当前源码构建，也带着业务容器日志的按时间保留策略。 */
import { execFileSync } from 'node:child_process'
import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const output = execFileSync('docker', [
  'compose', '-p', 'learna', '-f', 'docker-compose.yml',
  '-f', 'deploy/monitoring/learna-logging.override.yml',
  '-f', 'deploy/monitoring/infra-logging.override.yml', 'config', '--format', 'json',
], { cwd: root, encoding: 'utf8', env: { ...process.env, LEARNA_RABBITMQ_HOSTNAME: 's21-test-node', LEARNA_RABBITMQ_VOLUME: 's21-test-volume' } })
const configuration = JSON.parse(output)
const retention = readFileSync(resolve(root, 'deploy/monitoring/journald-learna.conf'), 'utf8')
const workflow = readFileSync(resolve(root, '.github/workflows/prod-gate.yml'), 'utf8')
assert.match(workflow, /^\s+test -r "\$HOME\/\.config\/learna-monitoring\/infra\.env"\s*$/m, '产线工作流必须先检查节点身份配置')
assert.ok(workflow.indexOf('node scripts/check-prod-rabbit-identity.mjs') > 0 && workflow.indexOf('node scripts/check-prod-rabbit-identity.mjs') < workflow.indexOf('pnpm migrate'), '必须在产线迁移前核对 RabbitMQ 现有节点身份')
assert.match(workflow, /^\s+test -r \/etc\/systemd\/journald\.conf\.d\/learna\.conf\s*$/m, '产线工作流必须先确认日志保留策略已安装')
assert.ok(workflow.indexOf('test -r /etc/systemd/journald.conf.d/learna.conf') < workflow.indexOf('up -d --build'), '必须在切换日志驱动之前确认保留策略')
assert.match(workflow, /^\s+docker compose --env-file \.env --env-file "\$HOME\/\.config\/learna-monitoring\/infra\.env" -f docker-compose\.yml -f deploy\/monitoring\/learna-logging\.override\.yml -f deploy\/monitoring\/infra-logging\.override\.yml up -d --build\s*$/m, '产线工作流必须同时使用业务和基础设施覆盖文件')
for (const service of ['gateway', 'account', 'task', 'grading', 'mistake', 'review', 'insight', 'tutor', 'notify', 'material']) {
  const definition = configuration.services[service]
  assert.ok(definition?.build, `${service} 必须从当前源码构建`)
  assert.equal(definition.image, undefined, `${service} 不得锁定旧镜像标签`)
  assert.equal(definition.logging?.driver, 'journald', `${service} 日志驱动错误`)
  assert.equal(definition.logging?.options?.tag, 'learna-{{.Name}}', `${service} 日志标签错误`)
}
// 业务日志的保留期由 journald 决定：轮转周期加保留期必须留出 30 天以内的余量。
const journalSettings = new Map(
  retention.split('\n').filter(line => /^[A-Z][A-Za-z]*=/.test(line)).map(line => line.split('=')),
)
assert.equal(journalSettings.get('Storage'), 'persistent', '日志必须落盘，重启后保留策略才继续生效')
assert.equal(journalSettings.get('MaxFileSec'), '1day', '日志轮转周期错误')
assert.equal(journalSettings.get('MaxRetentionSec'), '28day', '日志保留期错误')
// 安装向导靠 scp 单独送到服务器，策略只能内嵌；这里核对它与仓库里的策略文件逐字一致。
const wizard = readFileSync(resolve(root, 'deploy/monitoring/install-log-retention.sh'), 'utf8')
const embeddedPolicy = /# POLICY_BEGIN\n[^\n]*\n[\s\S]*?'EOF' \|\| true\n([\s\S]*?)\nEOF\n# POLICY_END/.exec(wizard)
assert.ok(embeddedPolicy, '安装向导必须内嵌保留策略')
assert.equal(embeddedPolicy[1] + '\n', retention, '安装向导内嵌的保留策略必须与 journald-learna.conf 逐字一致')
for (const service of ['postgres', 'rabbitmq']) {
  const logging = configuration.services[service].logging
  assert.equal(logging?.driver, 'json-file', `${service} 日志驱动错误`)
  assert.equal(logging?.options?.['max-size'], '50m', `${service} 日志大小错误`)
  assert.equal(logging?.options?.['max-file'], '5', `${service} 日志文件数错误`)
}
assert.equal(configuration.services.rabbitmq.hostname, 's21-test-node', 'RabbitMQ 节点名必须来自配置')
assert.ok(configuration.services.rabbitmq.volumes.some(volume => volume.source === 'learna_rabbitmq_existing' && volume.target === '/var/lib/rabbitmq'), 'RabbitMQ 必须挂载指定旧卷')
assert.equal(configuration.volumes.learna_rabbitmq_existing?.name, 's21-test-volume', 'RabbitMQ 旧卷名必须来自配置')
assert.equal(configuration.volumes.learna_rabbitmq_existing?.external, true, 'RabbitMQ 数据卷必须由外部管理')
process.stdout.write('产线发布配置：源码构建、日志保留策略及 RabbitMQ 身份检查通过\n')
