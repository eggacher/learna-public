/** 在生产迁移前核对 RabbitMQ 的节点名和既有数据卷，避免读取空消息库。 */
import { execFileSync } from 'node:child_process'
import { strict as assert } from 'node:assert'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export function validateRabbitIdentity(configuration, hostname, volume) {
  assert.ok(hostname && volume, 'RabbitMQ 容器必须存在并挂载既有数据卷')
  assert.equal(configuration.services.rabbitmq.hostname, hostname, 'RabbitMQ 节点主机名与现有容器不一致')
  assert.equal(configuration.volumes.learna_rabbitmq_existing?.name, volume, 'RabbitMQ 数据卷与现有容器不一致')
  assert.equal(configuration.volumes.learna_rabbitmq_existing?.external, true, 'RabbitMQ 数据卷必须由外部管理')
  assert.ok(configuration.services.rabbitmq.volumes?.some(mount => mount.source === 'learna_rabbitmq_existing' && mount.target === '/var/lib/rabbitmq'), 'RabbitMQ 必须挂载已核对的数据卷')
}

function main() {
  const runDocker = (args) => execFileSync('docker', args, { encoding: 'utf8' }).trim()
  const identityFile = resolve(homedir(), '.config/learna-monitoring/infra.env')
  const configuration = JSON.parse(runDocker([
    'compose', '--env-file', '.env', '--env-file', identityFile,
    '-f', 'docker-compose.yml', '-f', 'deploy/monitoring/learna-logging.override.yml',
    '-f', 'deploy/monitoring/infra-logging.override.yml', 'config', '--format', 'json',
  ]))
  const hostname = runDocker(['inspect', 'learna-rabbitmq-1', '--format', '{{.Config.Hostname}}'])
  const volume = runDocker(['inspect', 'learna-rabbitmq-1', '--format', '{{range .Mounts}}{{if eq .Destination "/var/lib/rabbitmq"}}{{.Name}}{{end}}{{end}}'])
  validateRabbitIdentity(configuration, hostname, volume)
  process.stdout.write('RabbitMQ 节点身份与既有数据卷检查通过\n')
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main()
}
