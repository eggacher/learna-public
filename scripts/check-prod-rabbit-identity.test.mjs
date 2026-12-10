/** 验证产线消息队列身份保护在节点名或数据卷漂移时阻止发布。 */
import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { validateRabbitIdentity } from './check-prod-rabbit-identity.mjs'

const configuration = () => ({
  services: { rabbitmq: { hostname: 'existing-node', volumes: [{ source: 'learna_rabbitmq_existing', target: '/var/lib/rabbitmq' }] } },
  volumes: { learna_rabbitmq_existing: { name: 'existing-volume', external: true } },
})

test('现有节点与数据卷一致时允许继续', () => {
  assert.doesNotThrow(() => validateRabbitIdentity(configuration(), 'existing-node', 'existing-volume'))
})

test('节点名、卷名、挂载或卷归属不一致时阻止发布', () => {
  assert.throws(() => validateRabbitIdentity(configuration(), 'other-node', 'existing-volume'))
  assert.throws(() => validateRabbitIdentity(configuration(), 'existing-node', 'other-volume'))
  assert.throws(() => validateRabbitIdentity(configuration(), '', 'existing-volume'))
  const wrongMount = configuration()
  wrongMount.services.rabbitmq.volumes = []
  assert.throws(() => validateRabbitIdentity(wrongMount, 'existing-node', 'existing-volume'))
  const managedVolume = configuration()
  managedVolume.volumes.learna_rabbitmq_existing.external = false
  assert.throws(() => validateRabbitIdentity(managedVolume, 'existing-node', 'existing-volume'))
})
