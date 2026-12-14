import assert from 'node:assert/strict'
import test from 'node:test'
import { previewAnchor, previewLayout, zoomPreview } from '../src/views/canvasImagePreview.ts'

const initial = { zoom: 1, x: 0, y: 0 }

test('long previews can pass 400% with both wheel and button steps and stop at four times source size', () => {
  const { baseWidth, maxZoom } = previewLayout([750, 15000], [1200, 800], true)
  assert.equal(baseWidth, 37.5)
  for (const factor of [1.12, 1.25]) {
    let view = { ...initial, zoom: 4 }
    view = zoomPreview(view, factor, maxZoom, [0, 0])
    assert.ok(view.zoom > 4)
    for (let i = 0; i < 40; i++) view = zoomPreview(view, factor, maxZoom, [0, 0])
    assert.equal(view.zoom * baseWidth, 3000)
    assert.deepEqual(zoomPreview(view, factor, maxZoom, [60, 150]), view)
  }
})

test('fit width starts at the top in both the gallery and the top-aligned editor', () => {
  for (const centered of [true, false]) {
    const { baseWidth, fitWidth, maxZoom } = previewLayout([200, 4000], [1200, 800], centered)
    assert.equal(fitWidth.zoom * baseWidth, 1200)
    assert.ok(fitWidth.zoom <= maxZoom)
    const top = centered ? (800 - 1200 * 20) / 2 : 0
    assert.equal(top + fitWidth.y, 0)
  }
})

test('zoom anchors account for gallery centering and ignore horizontal whitespace', () => {
  const picture = { getBoundingClientRect: () => ({ left: 500, right: 540, width: 40, top: 20, bottom: 820, height: 800 }) }
  assert.deepEqual(previewAnchor(picture, 530, 220, false), [10, 200])
  const anchor = previewAnchor(picture, 530, 220, true)
  assert.deepEqual(anchor, [10, -200])
  assert.deepEqual(zoomPreview(initial, 1.25, 40, anchor), { zoom: 1.25, x: -2.5, y: 50 })
  assert.deepEqual(previewAnchor(picture, 200, 220, true), [0, -200])
})

test('small images keep their native size and unmeasured previews have no layout', () => {
  assert.deepEqual(previewLayout([240, 150], [1206, 750], true), { baseWidth: 240, maxZoom: 4, fitWidth: undefined })
  assert.equal(previewLayout([750, 15000], [0, 800], false), undefined)
  assert.equal(zoomPreview(initial, .1, 4, [0, 0]).zoom, .25)
})
