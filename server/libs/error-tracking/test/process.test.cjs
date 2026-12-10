/** 子进程对照验证进程异常观察器不改变默认退出语义。 */
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const path = require('node:path')

test('未捕获异常的退出码和错误输出与未安装观察器时一致', () => {
  const modulePath = path.resolve(__dirname, '../dist')
  const baseline = spawnSync(process.execPath, ['-e', "throw new Error('synthetic')"], { encoding: 'utf8' })
  const observed = spawnSync(process.execPath, ['-e', `require(${JSON.stringify(modulePath)}).installProcessErrorMonitor(); throw new Error('synthetic')`], { encoding: 'utf8' })
  assert.equal(observed.status, baseline.status)
  assert.equal(observed.signal, baseline.signal)
  assert.match(observed.stderr, /Error: synthetic/)
})
