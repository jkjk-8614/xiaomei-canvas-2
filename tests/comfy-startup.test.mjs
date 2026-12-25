import assert from 'node:assert/strict'
import test from 'node:test'
import { startComfyService, useComfyStartup } from '../src/views/comfy/comfyStartup.ts'

test('one background launch survives a transient connection failure', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval', 'setTimeout'] })
  let probes = 0
  const pending = startComfyService(async () => 'started', async () => {
    if (++probes === 1) throw Error('refused')
    return { ok: true, detail: 'ready' }
  })
  assert.equal(startComfyService(assert.fail, assert.fail), pending)
  await new Promise(resolve => setImmediate(resolve))
  t.mock.timers.tick(2000)
  assert.equal(useComfyStartup.getState().seconds, 2)
  assert.equal((await pending).ok, true)
  assert.equal(useComfyStartup.getState().pending, null)
})

test('launch error releases the lock and timeout allows another check', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval', 'setTimeout'] })
  const error = await startComfyService(async () => { throw Error('missing') }, assert.fail)
  assert.match(error.detail, /missing/)
  const pending = startComfyService(async () => 'started', async () => ({ ok: false, detail: '' }))
  await new Promise(resolve => setImmediate(resolve))
  t.mock.timers.tick(120000)
  assert.match((await pending).detail, /重新检测/)
  assert.equal(useComfyStartup.getState().pending, null)
})
