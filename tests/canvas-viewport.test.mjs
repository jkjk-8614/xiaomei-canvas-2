import assert from 'node:assert/strict'
import test from 'node:test'
import { readCanvasViewport, rememberCanvasViewport, shouldCullCanvasNodes } from '../src/views/canvas/canvasViewport.ts'

test('ordinary graphs keep node identity while very large graphs bound the mounted nodes', () => {
  const nodes = Array.from({ length: 150 }, () => ({ data: {} }))
  assert.equal(shouldCullCanvasNodes(nodes), false)
  assert.equal(shouldCullCanvasNodes([...nodes, { data: {} }]), true)
  const batch = { data: { kind: 'batch_gen' } }
  assert.equal(shouldCullCanvasNodes([...nodes, batch]), false)
  assert.equal(shouldCullCanvasNodes([...nodes, { ...batch, hidden: true }]), true)
  assert.equal(shouldCullCanvasNodes([...nodes, { data: { ...batch.data, batchOverviewOpen: false } }]), true)
})

test('each canvas restores its own pan and zoom, even without graph edits', () => {
  const values = new Map()
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  } })
  const first = { x: -1092.5, y: 54, zoom: 0.01 }
  const second = { x: 0, y: -210, zoom: 4 }
  assert.equal(readCanvasViewport('a'), undefined)
  rememberCanvasViewport('a', first)
  rememberCanvasViewport('b', second)
  assert.deepEqual(readCanvasViewport('a'), first)
  assert.deepEqual(readCanvasViewport('b'), second)
  rememberCanvasViewport('a', second)
  assert.deepEqual(readCanvasViewport('a'), second)

  for (const bad of ['{', 'null', '{"x":0,"y":0,"zoom":0}', '{"x":"1","y":0,"zoom":1}']) {
    values.set([...values.keys()][0], bad)
    assert.equal(readCanvasViewport('a'), undefined)
  }
  delete globalThis.localStorage
})
