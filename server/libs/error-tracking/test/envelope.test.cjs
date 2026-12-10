/** 验证信封允许列表对未知字段、条目和畸形输入默认拒绝。 */
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { createEvent, serializeEvent, validateEnvelope } = require('../dist/envelope')

test('受控服务名参与分组：同服务同源归并，不同服务分开', () => {
  const gateway = createEvent('gateway', 'gate', 'HTTP_UNEXPECTED', ['GET', '/unmatched', '500'])
  const gatewayAgain = createEvent('gateway', 'gate', 'HTTP_UNEXPECTED', ['GET', '/unmatched', '500'])
  const account = createEvent('account', 'gate', 'HTTP_UNEXPECTED', ['GET', '/unmatched', '500'])
  assert.equal(validateEnvelope(serializeEvent(gateway)), true)
  assert.deepEqual(gateway.fingerprint, ['HTTP_UNEXPECTED', 'gateway', 'GET', '/unmatched', '500'])
  assert.deepEqual(gateway.fingerprint, gatewayAgain.fingerprint)
  assert.notDeepEqual(gateway.fingerprint, account.fingerprint)
})

test('额外字段、未知类型及非法值均拒绝', () => {
  const event = createEvent('gateway', 'gate', 'HTTP_UNEXPECTED', ['GET', '/unmatched', '500'])
  const envelope = serializeEvent(event).split('\n')
  const cases = [
    [JSON.stringify({ event_id: event.event_id, extra: 'secret' }), envelope[1], envelope[2]],
    [envelope[0], JSON.stringify({ type: 'attachment' }), envelope[2]],
    [envelope[0], JSON.stringify({ type: 'span' }), envelope[2]],
    [envelope[0], JSON.stringify({ type: 'log' }), envelope[2]],
    [envelope[0], JSON.stringify({ type: 'client_report' }), envelope[2]],
    [envelope[0], JSON.stringify({ type: 'unknown' }), envelope[2]],
    [envelope[0], envelope[1], JSON.stringify({ ...event, extra: 'secret' })],
    [envelope[0], envelope[1], JSON.stringify({ ...event, message: 'secret' })],
    [envelope[0], envelope[1], JSON.stringify({ ...event, release: 'secret' })],
    [envelope[0], envelope[1], JSON.stringify({ ...event, fingerprint: ['HTTP_UNEXPECTED', 'gateway', 'GET', '/child/SECRET', '500'] })],
    [envelope[0], envelope[1], JSON.stringify({ ...event, server_name: 'account' })],
    [envelope[0], envelope[1], JSON.stringify({ ...event, server_name: 'PRIVATE_SERVICE' })],
    [envelope[0], envelope[1], JSON.stringify({ ...event, fingerprint: ['HTTP_UNEXPECTED', 'account', 'GET', '/unmatched', '500'] })],
    [envelope[0], envelope[1], JSON.stringify({ ...event, fingerprint: ['HTTP_UNEXPECTED', 'PRIVATE_SERVICE', 'GET', '/unmatched', '500'] })],
    [envelope[0], envelope[1], JSON.stringify({ ...event, fingerprint: ['HTTP_UNEXPECTED', 'GET', '/unmatched', '500'] })],
    [...envelope, JSON.stringify({ type: 'attachment' })],
  ]
  for (const candidate of cases) {
    assert.equal(validateEnvelope(candidate.join('\n')), false)
  }
  assert.equal(validateEnvelope(envelope[0] + '\n' + envelope[1] + '\n' + envelope[2].replace('{', '{"message":"PRIVATE_DUPLICATE",')), false)
  assert.equal(validateEnvelope('not json'), false)
  assert.equal(validateEnvelope('x'.repeat(4097)), false)
})
