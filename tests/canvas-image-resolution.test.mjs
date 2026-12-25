import assert from 'node:assert/strict'
import test from 'node:test'
import { canvasDetailEdge, canvasThumbnailSize, isDownscaledPreview, previewZoomLimit } from '../src/views/canvas/images/canvasImageResolution.ts'

test('overview thumbnails preserve proportions and never upscale small or invalid previews', () => {
  assert.deepEqual(canvasThumbnailSize({ width: 1200, height: 600 }), { width: 320, height: 160 })
  assert.deepEqual(canvasThumbnailSize({ width: 60, height: 1200 }), { width: 16, height: 320 })
  assert.equal(canvasThumbnailSize({ width: 200, height: 300 }), undefined)
  assert.equal(canvasThumbnailSize({ width: 0, height: 1200 }), undefined)
})

const thumbnail = { width: 60, height: 1200 }

test('a long image switches to its original when zooming into a narrow section', () => {
  assert.equal(isDownscaledPreview({ width: 800, height: 16000 }, thumbnail), true)
  const limit = previewZoomLimit(thumbnail, { width: 144, height: 2880 }, 1, 'contain')
  assert.ok(0.25 < limit && 2 > limit)
})

test('a tall detail page requests enough pixels for the entire fitted image at the display density', () => {
  const preview = { width: 48, height: 1200 }
  const box = { width: 112, height: 2447 }
  const limit = previewZoomLimit(preview, box, 1, 'contain')
  assert.equal(canvasDetailEdge(preview, 1, limit), 4096)
  assert.equal(canvasDetailEdge(preview, 2, limit), 8192)
  assert.equal(canvasDetailEdge(preview, 2, previewZoomLimit(preview, box, 2, 'contain')), 16384)
  assert.equal(canvasDetailEdge(preview, 4, previewZoomLimit(preview, box, 4, 'contain')), 32768)
})

test('a small image, full-size fallback or unknown original needs no extra read', () => {
  assert.equal(isDownscaledPreview(thumbnail, thumbnail), false)
  assert.equal(isDownscaledPreview(undefined, thumbnail), false)
  assert.equal(isDownscaledPreview({ width: 800 }, thumbnail), false)
  assert.equal(isDownscaledPreview(thumbnail, { width: 0, height: 0 }), false)
})

test('letterboxing, cropped gallery tiles and device pixels change the zoom threshold', () => {
  const tile = { width: 240, height: 240 }
  assert.equal(previewZoomLimit(thumbnail, tile, 1, 'contain'), 5)
  assert.equal(previewZoomLimit(thumbnail, tile, 1, 'cover'), 0.25)
  assert.equal(previewZoomLimit(thumbnail, tile, 2, 'contain'), 2.5)
  assert.equal(previewZoomLimit(thumbnail, { width: 0, height: 0 }, 2, 'fill'), Infinity)
})

test('enlarging a landscape result card can also exceed its preview resolution', () => {
  const wide = { width: 1200, height: 600 }
  assert.equal(previewZoomLimit(wide, { width: 300, height: 150 }, 2, 'fill'), 2)
  assert.ok(previewZoomLimit(wide, { width: 900, height: 450 }, 2, 'fill') < 1)
})
