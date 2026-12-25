import assert from 'node:assert/strict'
import test from 'node:test'
import {
  aspectRatio, centerSource, changeFrame, edges, expansionOutput, fitExpansion, presetFrame, ratios, resizeView, zoomExpansion,
} from '../src/views/canvas/images/canvasExpansion.ts'

const source = [1240, 1851]
const initial = presetFrame(source, 1.5, 'Auto')
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} ≠ ${b}`)

test('whole-frame rounding keeps output size constant while moving an odd-sized source', () => {
  for (const dy of [-5000, -39.25, 0, 12.5, 5000]) {
    const moved = changeFrame(initial, source, 0, dy)
    assert.deepEqual(centerSource(moved, source), initial)
    const { size, ratio, margins, resolution } = expansionOutput(moved, source, '4K')
    assert.equal(size, '2572x3840')
    assert.equal(resolution, 3840)
    assert.equal(ratio, '2:3')
    assert.equal(margins.top + margins.bottom, 926)
    assert.ok(margins.top >= 0 && margins.bottom >= 0)
    assert.equal(expansionOutput(moved, source, 'Auto').size, '1860x2777')
  }
})

test('every edge respects fixed ratios, keeps the source in bounds and leaves its screen position unchanged', () => {
  const view = { scale: .37, x: 40, y: -50 }
  for (const ratio of ratios) {
    const aspect = aspectRatio(ratio)
    const start = changeFrame(presetFrame(source, 2, ratio), source, 26, -98)
    for (const edge of edges) {
      for (const symmetric of [false, true]) {
        for (const delta of [80, -50000]) {
          const next = changeFrame(start, source, edge[0] * delta, edge[1] * delta, edge, symmetric, aspect)
          if (aspect) close(next.width / next.height, aspect)
          const { margins } = expansionOutput(next, source, '2K')
          assert.ok(Object.values(margins).every(value => value >= 0))
          const after = resizeView(view, start, next)
          close(after.x + (next.x - next.width / 2) * after.scale, view.x + (start.x - start.width / 2) * view.scale)
          close(after.y + (next.y - next.height / 2) * after.scale, view.y + (start.y - start.height / 2) * view.scale)
          if (symmetric) {
            close(after.x, view.x)
            close(after.y, view.y)
          }
        }
      }
    }
  }
})

test('fit shows the full frame and zoom holds the pointer anchor', () => {
  for (const ratio of ratios) {
    const frame = presetFrame(source, 3, ratio)
    const view = fitExpansion(frame, [440, 240])
    assert.ok(frame.width * view.scale < 440 && frame.height * view.scale < 240)
    const zoomed = zoomExpansion(view, 1.12, -50, 72)
    close((-50 - zoomed.x) / zoomed.scale, -50 / view.scale)
    close((72 - zoomed.y) / zoomed.scale, 72 / view.scale)
  }
})

test('empty and oversized ranges are rejected before submission', () => {
  const square = [1000, 1000]
  const output = multiple => expansionOutput(presetFrame(square, multiple, '1:1'), square, '1K')
  assert.match(output(1).error, /扩大/)
  assert.equal(output(8).error, '')
  assert.match(output(8.1).error, /缩小/)
})
