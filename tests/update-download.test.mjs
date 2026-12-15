import test from 'node:test'
import assert from 'node:assert/strict'
import { trackUpdateDownload } from '../src/updateDownload.ts'

test('download speed follows bytes, stalls, reconnects and installation', t => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'] })
  let label
  const tracker = trackUpdateDownload(s => { label = s }, Date.now)
  tracker.progress([0, 0])
  tracker.progress([10, 1572864])
  t.mock.timers.tick(1000)
  assert.equal(label, '下载 10% · 1.5 MB/s')
  tracker.progress([10, 1574912])
  t.mock.timers.tick(1000)
  assert.equal(label, '下载 10% · 2 KB/s')
  t.mock.timers.tick(1000)
  assert.equal(label, '下载 10% · 0 B/s')
  tracker.progress(null)
  t.mock.timers.tick(2000)
  assert.equal(label, '正在重连…')
  tracker.progress([10, 1574912])
  tracker.progress([10, 1575424])
  t.mock.timers.tick(1000)
  assert.equal(label, '下载 10% · 512 B/s')
  tracker.progress([100, 15728640])
  t.mock.timers.tick(1000)
  assert.equal(label, '正在安装更新…')
  tracker.stop()
})
