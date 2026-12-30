import assert from 'node:assert/strict'
import test from 'node:test'
import {
  applyScrollZoomAnchor,
  captureScrollZoomAnchor,
  cropLayout,
  previewAnchor,
  previewLayout,
  zoomAroundOrigin,
  zoomPreview,
} from '../src/views/canvas/images/canvasImagePreview.ts'

const initial = { zoom: 1, x: 0, y: 0 }

test('crop wheel zoom passes 400% on tall images and stops at the source-based limit', () => {
  for (const gallery of [false, true]) {
    const { baseWidth, maxZoom } = cropLayout([750, 24000], [1300, 900], gallery)
    assert.equal(baseWidth, (gallery ? 840 : 750) / 32)
    const next = zoomPreview({ ...initial, zoom: 4 }, 1.12, maxZoom, [0, 0])
    assert.ok(next.zoom > 4)
    assert.equal(zoomPreview(next, 100, maxZoom, [0, 0]).zoom * baseWidth, 3000)
  }
})

test('crop zoom allows narrow images to fill the stage and ignores invalid sizes', () => {
  const narrow = cropLayout([100, 5000], [1228, 800], false)
  assert.equal(narrow.baseWidth * narrow.maxZoom, 1200)
  assert.equal(cropLayout([200, 200], [800, 800], false).maxZoom, 4)
  assert.equal(cropLayout([750, 0], [800, 800], false), undefined)
  assert.equal(cropLayout([750, 15000], [0, 800], true), undefined)
})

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

test('scroll zoom anchor keeps the hovered pixel fixed under the cursor across zooms', () => {
  const container = {
    scrollLeft: 0,
    scrollTop: 0,
    getBoundingClientRect: () => ({ left: 100, top: 50, right: 900, bottom: 650, width: 800, height: 600 }),
  }
  let targetRect = { left: 300, top: 150, right: 700, bottom: 550, width: 400, height: 400 }
  const target = { getBoundingClientRect: () => targetRect }

  // 鼠标位于目标图 (3/4, 1/4) 处：屏幕坐标 (600, 250)
  const anchor = captureScrollZoomAnchor(container, target, 600, 250)
  assert.deepEqual(anchor, { u: 0.75, v: 0.25, vx: 500, vy: 200 })

  // 放大 3 倍到 1200x1200，布局左边缘贴容器内边距 (118, 68)
  targetRect = { left: 118, top: 68, right: 1318, bottom: 1268, width: 1200, height: 1200 }
  applyScrollZoomAnchor(container, target, anchor)
  // 放大后原像素位于 (118 + 900, 68 + 300) = (1018, 368)，滚走 (418, 118) 后正好落回 (600, 250)
  assert.equal(container.scrollLeft, 418)
  assert.equal(container.scrollTop, 118)

  // 鼠标落在图片外部留白时钳位到最近边缘，防止图片漂离视口
  targetRect = { left: 300, top: 150, right: 700, bottom: 550, width: 400, height: 400 }
  const clamped = captureScrollZoomAnchor(container, target, 120, 700)
  assert.deepEqual(clamped, { u: 0, v: 1, vx: 200, vy: 500 })
})

test('zoomAroundOrigin keeps pointer offset invariant during zoom', () => {
  const before = { zoom: 1, x: 40, y: -20 }
  const pointerX = 180
  const pointerY = 100
  const after = zoomAroundOrigin(before, 2, pointerX, pointerY)
  assert.deepEqual(after, { zoom: 2, x: -100, y: -140 })
  // 缩放前后，指针对应的世界坐标不变：(pointer - x) / zoom 保持一致
  assert.equal((pointerX - before.x) / before.zoom, (pointerX - after.x) / after.zoom)
  assert.equal((pointerY - before.y) / before.zoom, (pointerY - after.y) / after.zoom)
})
