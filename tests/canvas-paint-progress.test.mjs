import assert from 'node:assert/strict'
import test from 'node:test'
import { isPaintBusy } from '../src/views/canvas/paint/paintProgressState.ts'

test('paint inputs stay active from submission through queued and running tasks', () => {
  assert.equal(isPaintBusy(true), true)
  assert.equal(isPaintBusy(true, 'failed'), true)
  assert.equal(isPaintBusy(false, 'queued'), true)
  assert.equal(isPaintBusy(undefined, 'running'), true)
})

test('paint inputs are idle without an active submission or task', () => {
  for (const status of [undefined, 'succeeded', 'failed', 'cancelled']) {
    assert.equal(isPaintBusy(false, status), false)
  }
})
