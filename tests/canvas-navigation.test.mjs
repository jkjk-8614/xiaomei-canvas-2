import { test } from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'vite'
import { chromium } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

async function openCanvas(t, { mockClose = false, testPreviewLoading = false, nodes, edges, zoom } = {}) {
  const bundle = await build({ configFile: false, define: { 'process.env.NODE_ENV': '"production"' },
    logLevel: 'error', build: { write: false, lib: {
      entry: 'tests/canvas-navigation-fixture.js', name: 'navigation', formats: ['iife'],
    } } })
  const browser = await chromium.launch({ executablePath: chromium.executablePath() })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } })
  page.setDefaultTimeout(5000)
  await page.route('https://canvas.local/**', route => route.fulfill({
    contentType: 'text/html', body: '<!doctype html><div id="root" style="height:100vh"></div>',
  }))
  await page.addInitScript(options => { Object.assign(window, options) }, { mockClose, testPreviewLoading, testNodes: nodes, testEdges: edges, testZoom: zoom })
  await page.goto('https://canvas.local/')
  const output = [bundle].flat()[0].output
  for (const item of output) {
    if (item.fileName.endsWith('.css')) await page.addStyleTag({ content: item.source })
  }
  await page.addStyleTag({ content: '.canvas-view-host, .canvas-fullscreen, .canvas-stage-full { height: 100vh }' })
  for (const item of output) {
    if (item.type === 'chunk') {
      page.remount = () => page.addScriptTag({ content: item.code })
      await page.remount()
    }
  }
  return page
}

test('moving an image into a video frame consumes the source and undoes in one step', async t => {
  const page = await openCanvas(t, { zoom: 0.65, nodes: [
    { id: 'source', type: 'uploadNode', position: { x: 100, y: 180 }, data: { path: 'sample.png' } },
    { id: 'video', type: 'specialistNode', position: { x: 1330, y: 310 }, data: { kind: 'video', title: '视频', videoMode: 'keyframes' } },
    ...['first', 'last'].map((slot, i) => ({
      id: slot, type: 'uploadNode', position: { x: 850, y: 130 + i * 420 },
      data: { path: i ? 'second.png' : '', videoFrameSlot: slot, workflowImageOutput: true },
    })),
  ], edges: ['first', 'last'].map(source => ({ id: source, source, sourceHandle: 'image',
    target: 'video', targetHandle: 'video-input', type: 'removable' })) })
  const node = id => page.locator('.react-flow__node[data-id="' + id + '"]')
  await node('source').locator('img').first().waitFor()
  const origin = await node('source').boundingBox()
  async function assertFrameGeometry(slot) {
    const frame = node(slot)
    assert.equal(await frame.evaluate(el => getComputedStyle(el).position), 'absolute')
    const box = await frame.locator('.upload-node-card, .canvas-uploaded-image').boundingBox()
    const handle = await frame.locator('.react-flow__handle-right').first().boundingBox()
    assert.ok(Math.abs(handle.x + handle.width / 2 - box.x - box.width) < 12, 'output stays at the card edge')
    assert.ok(Math.abs(box.y - (60 + (slot === 'first' ? 130 : 550) * 0.65)) < 2, 'frame stays at its flow position')
    await page.waitForFunction(id => {
      const path = document.querySelector('.react-flow__edge[data-id="' + id + '"] path')
      const port = document.querySelector('.react-flow__node[data-id="' + id + '"] .react-flow__handle-right')
      if (!path || !port) return false
      const start = path.getPointAtLength(0).matrixTransform(path.getScreenCTM())
      const rect = port.getBoundingClientRect()
      return Math.abs(start.x - rect.right) < 6 && Math.abs(start.y - rect.y - rect.height / 2) < 3
    }, slot)
  }
  for (const slot of ['first', 'last']) {
    await assertFrameGeometry(slot)
    const box = await node(slot).boundingBox()
    await page.mouse.move(origin.x + 40, origin.y + 60)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 15 })
    await page.locator('.is-frame-target[data-id="' + slot + '"]').waitFor()
    await page.mouse.up()
    await node(slot).locator('[data-preview-path="sample.png"]').waitFor()
    await assertFrameGeometry(slot)
    assert.equal(await node('source').count(), 0)
    await page.keyboard.press('Control+z')
    await node('source').locator('img').first().waitFor()
    await node(slot).locator(slot === 'first' ? '.upload-dropzone' : '[data-preview-path="second.png"]').waitFor()
    await assertFrameGeometry(slot)
    assert.deepEqual(await node('source').boundingBox(), origin)
  }
})

test('reload restores an unsaved move and closing waits for a successful write', async t => {
  const page = await openCanvas(t, { mockClose: true, nodes: [
    { id: 'one', type: 'uploadNode', position: { x: 100, y: 100 }, data: { path: 'sample.png' } },
  ] })
  const item = page.locator('.react-flow__node[data-id="one"]')
  async function move() {
    const box = await item.boundingBox()
    await page.mouse.move(box.x + 50, box.y + 60)
    await page.mouse.down()
    await page.mouse.move(box.x + 150, box.y + 60, { steps: 10 })
    await page.mouse.up()
    return (await item.boundingBox()).x
  }
  await item.waitFor()
  await page.evaluate(() => { window.api.updateCanvasGraph = () => new Promise(() => {}) })
  const moved = await move()
  assert.ok(moved > 150)
  const styles = await page.locator('style').allTextContents()
  await page.reload()
  await page.addStyleTag({ content: styles.join('\n') })
  await page.remount()
  await item.waitFor()
  assert.equal((await item.boundingBox()).x, moved)
  await page.waitForFunction(() => window.savedGraph && !sessionStorage.getItem('xiaomei:reload-graph:test'))
  await page.evaluate(() => { window.api.updateCanvasGraph = async () => { throw Error('disk unavailable') } })
  await move()
  await page.evaluate(() => window.requestClose())
  await page.locator('.canvas-save-error').waitFor()
  assert.equal(await page.evaluate(() => Boolean(window.destroyed)), false)
  await page.evaluate(() => {
    window.api.updateCanvasGraph = () => new Promise(resolve => { window.finishSave = resolve })
    return window.requestClose()
  })
  await page.waitForFunction(() => !!window.finishSave)
  assert.equal(await page.evaluate(() => Boolean(window.destroyed)), false)
  await page.evaluate(() => window.finishSave())
  await page.waitForFunction(() => window.destroyed)
})

test('a saved image group closes gaps before scaling at half zoom and undoes in one step', async t => {
  const group = { id: 'group', type: 'group', data: {}, position: { x: 500, y: 140 }, style: { width: 580, height: 980 } }
  // The top-left image has already been dragged out of the group.
  const images = Array.from({ length: 14 }, (_, i) => ({
    id: String(i), type: i ? 'uploadNode' : 'paintNode', parentId: group.id,
    data: i ? { path: 'sample.png' } : { resultPath: 'sample.png' },
    position: { x: 12 + (i + 1) % 3 * 188, y: 36 + Math.floor((i + 1) / 3) * 188 },
  }))
  images[13].data.preGroupSize = { width: 200, height: 400, cardSized: true }
  const page = await openCanvas(t, { nodes: [group, ...images], zoom: 0.5 })
  const frame = page.locator('.react-flow__node-group')
  await frame.click({ position: { x: 140, y: 8 } })
  const grip = frame.locator('.canvas-group-corner-grip')
  const before = await frame.boundingBox()
  assert.deepEqual(await page.locator('[data-id="0"] .is-in-group').boundingBox(),
    { x: before.x + 6, y: before.y + 18, width: 90, height: 90 })
  async function drag(dx, dy) {
    const handle = await grip.boundingBox()
    const x = handle.x + handle.width / 2
    const y = handle.y + handle.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + dx, y + dy, { steps: 8 })
    await page.mouse.up()
  }
  await drag(-60, -100)
  assert.deepEqual(await frame.boundingBox(), { ...before, width: 230, height: 390 })
  assert.deepEqual(await page.locator('[data-id="0"] .is-in-group').boundingBox(),
    { x: before.x + 6, y: before.y + 18, width: 70, height: 70 })
  assert.deepEqual(await page.locator('[data-id="13"] .is-in-group').boundingBox(),
    { x: before.x + 80, y: before.y + 314, width: 70, height: 70 })
  await page.keyboard.press('Control+z')
  await page.waitForFunction(width => document.querySelector('.react-flow__node-group').offsetWidth === width, 580)
  assert.deepEqual(await frame.boundingBox(), before)
  await drag(60, 100)
  await page.waitForFunction(() => window.savedGraph?.nodes[0].style.width === 700)
  assert.deepEqual(await frame.boundingBox(), { ...before, width: 350, height: 590 })
  await frame.getByRole('button', { name: '折叠', exact: true }).click()
  assert.equal(await grip.count(), 0)
  await frame.getByRole('button', { name: '取消折叠' }).click()
  assert.deepEqual(await frame.boundingBox(), { ...before, width: 350, height: 590 })
  const nodes = await page.evaluate(() => window.savedGraph.nodes)
  await drag(-240, -450)
  assert.deepEqual(await frame.boundingBox(), { ...before, width: 164, height: 280 })
  assert.equal((await page.locator('[data-id="0"] .paint-result-frame').boundingBox()).height, 48)
  const reopened = await openCanvas(t, { nodes, zoom: 0.5 })
  const restored = reopened.locator('.react-flow__node-group')
  await restored.waitFor()
  assert.deepEqual(await restored.boundingBox(), { ...before, width: 350, height: 590 })
  await restored.click({ position: { x: 140, y: 8 } })
  await restored.getByRole('button', { name: '整理排列' }).click()
  await restored.getByRole('button', { name: '宫格排列' }).click()
  assert.equal((await reopened.locator('[data-id="0"] .paint-result-frame').boundingBox()).width, 110)
  await restored.getByRole('button', { name: '解散分组' }).click()
  const original = await reopened.locator('[data-id="13"] .canvas-uploaded-image').boundingBox()
  assert.deepEqual([original.width, original.height], [100, 200])
})

test('dragging out and deleting images in a resized group closes gaps in reading order', async t => {
  const group = { id: 'group', type: 'group', data: { groupImageEdge: 120 },
    position: { x: 320, y: 60 }, style: { width: 400, height: 424 } }
  const images = Array.from({ length: 7 }, (_, i) => ({
    id: String(i), type: 'uploadNode', parentId: group.id, data: { path: 'sample.png' },
    position: { x: 12 + i % 3 * 128, y: 36 + Math.floor(i / 3) * 128 },
  }))
  const page = await openCanvas(t, { nodes: [group, ...images.slice().reverse()] })
  const frame = page.locator('.react-flow__node-group')
  const tile = id => page.locator(`[data-id="${id}"] .is-in-group`)
  const before = await frame.boundingBox()
  async function checkGrid(ids, height) {
    await page.waitForFunction(count => document.querySelectorAll('.is-in-group').length === count, ids.length)
    assert.deepEqual(await frame.boundingBox(), { ...before, height })
    for (const [i, id] of ids.entries()) {
      assert.deepEqual(await tile(id).boundingBox(), {
        x: before.x + 12 + i % 3 * 128, y: before.y + 36 + Math.floor(i / 3) * 128, width: 120, height: 120,
      })
    }
  }
  await checkGrid([0, 1, 2, 3, 4, 5, 6], 424)
  await tile(0).hover()
  await page.mouse.down()
  await page.mouse.move(840, 240, { steps: 14 })
  await page.mouse.up()
  await checkGrid([1, 2, 3, 4, 5, 6], 296)
  await tile(3).click()
  await page.keyboard.press('Delete')
  await checkGrid([1, 2, 4, 5, 6], 296)
  await page.keyboard.press('Control+z')
  await checkGrid([1, 2, 3, 4, 5, 6], 296)
  await page.keyboard.press('Control+z')
  await checkGrid([0, 1, 2, 3, 4, 5, 6], 424)
})

test('a group frame can grow, but cannot shrink over a non-image member', async t => {
  const nodes = [
    { id: 'empty', type: 'group', data: {}, position: { x: 100, y: 80 }, style: { width: 340, height: 286 } },
    { id: 'mixed', type: 'group', data: {}, position: { x: 560, y: 80 }, style: { width: 328, height: 292 } },
    { id: 'prompt', type: 'promptNode', data: {}, parentId: 'mixed', position: { x: 14, y: 38 },
      width: 300, height: 240 },
  ]
  const page = await openCanvas(t, { nodes })
  for (const id of ['empty', 'mixed']) {
    const frame = page.locator(`.react-flow__node[data-id="${id}"]`)
    await frame.click({ position: { x: 250, y: 12 } })
    const handle = frame.getByRole('button', { name: '调整分组大小' })
    const before = await frame.boundingBox()
    await handle.press('ArrowRight')
    assert.deepEqual(await frame.boundingBox(), { ...before, width: before.width + 16 })
    await handle.press('ArrowLeft')
    await handle.press('ArrowLeft')
    assert.deepEqual(await frame.boundingBox(), { ...before, width: before.width - (id === 'empty' ? 16 : 0) })
  }
})

test('vertical stitches match the moved batch overview and keep their size on reopen', async t => {
  const screens = Array.from({ length: 14 }, (_, i) => ({
    headline: '第 ' + (i + 1) + ' 屏', prompt: '分屏文案', taskId: String(i),
  }))
  const batch = {
    id: 'batch', type: 'specialistNode', position: { x: 200, y: 360 },
    data: { kind: 'batch_gen', title: '批量生图', screens, market: '亚马逊 · A+ 模块', batchOverviewOpen: false,
      batchOverviewWidth: 976, batchOverviewOffset: { x: 93, y: -213 } },
  }
  const zoom = 0.29
  const page = await openCanvas(t, { nodes: [batch], zoom })
  const stitchLong = page.getByRole('button', { name: '拼接长图', exact: true })
  assert.ok(await stitchLong.isDisabled())
  assert.equal(await page.locator('.canvas-batch-group.is-output label').filter({ hasText: '画幅比例' }).locator('select').inputValue(), '21:9')
  await page.evaluate(screens => {
    const tasks = screens.map(({ taskId: id }) => ({
      id, status: 'succeeded', resultPaths: [id + '.png'], referencePaths: [], params: {},
    }))
    window.workbench.setState({ tasks, tasksById: Object.fromEntries(tasks.map(task => [task.id, task])) })
    window.stitches = []
    window.api.editCanvasImage = async input => 'long-' + window.stitches.push(input) + '.png'
    window.api.uploadCanvasAssets = async () => {}
    window.api.canvasImageSize = async () => [900, 22400]
    window.api.readCanvasImagePreview = async path => {
      const canvas = document.createElement('canvas')
      canvas.width = 90
      canvas.height = path.startsWith('long-') ? 2240 : 160
      const ctx = canvas.getContext('2d')
      for (let y = 0; y < canvas.height; y += 160) {
        const screen = path.startsWith('long-') ? y / 160 : Number.parseInt(path, 10)
        ctx.fillStyle = screen % 2 ? '#9d2525' : '#d85939'
        ctx.fillRect(0, y, 90, 160)
      }
      return { dataUrl: canvas.toDataURL(), width: 900, height: canvas.height * 10 }
    }
  }, screens)
  const overview = page.locator('.canvas-batch-overview')
  const button = overview.getByRole('button', { name: '拼接', exact: true })
  const results = page.locator('.canvas-uploaded-image')
  async function stitch(index) {
    if (index === 0) {
      assert.equal(await overview.count(), 0)
      await stitchLong.click()
      await overview.waitFor()
      assert.equal(await overview.getByText('切换为 9:16').count(), 0)
    } else await button.click()
    await results.nth(index).locator('img').waitFor()
    const panel = await overview.boundingBox()
    const image = await results.nth(index).boundingBox()
    assert.ok(image.x > panel.x + panel.width)
    assert.ok(Math.abs(image.y - panel.y) < 1)
    assert.ok(Math.abs(image.height - panel.height) < 1)
    assert.ok(Math.abs(image.width - panel.height * 900 / 22400) < 1)
    return image
  }
  const first = await stitch(0)
  assert.deepEqual(await page.evaluate(() => window.stitches[0]), {
    operation: 'stitch_vertical', sources: screens.map(item => item.taskId + '.png'),
  })
  await overview.locator('.canvas-batch-overview-resize').press('ArrowDown')
  const second = await stitch(1)
  assert.ok(second.height > first.height && second.x > first.x + first.width)
  assert.deepEqual(await results.first().boundingBox(), first)
  await page.waitForFunction(() => window.savedGraph?.nodes.length === 3)
  const nodes = await page.evaluate(() => window.savedGraph.nodes)
  const reopenedZoom = 0.45
  const reopened = await openCanvas(t, { nodes, zoom: reopenedZoom })
  const restored = await reopened.locator('.canvas-uploaded-image').nth(1).boundingBox()
  assert.ok(Math.abs(restored.height / reopenedZoom - second.height / zoom) < 1)
  assert.ok(Math.abs(restored.width / reopenedZoom - second.width / zoom) < 1)
  assert.ok(Math.abs(restored.y - (await reopened.locator('.canvas-batch-overview').boundingBox()).y) < 1)

  await page.evaluate(() => { window.api.canvasImageSize = async () => { throw new Error('no dimensions') } })
  await button.click()
  await results.nth(2).waitFor()
  assert.equal(await results.nth(2).evaluate(el => el.closest('.react-flow__node').classList.contains('canvas-resized-node')), false)
})

test('zooming into a very tall upload requests bounded detail and keeps a usable preview on failure', async t => {
  const nodes = [{ id: 'long', type: 'uploadNode', position: { x: 1250, y: 100 },
    width: 112, height: 2447, data: { path: 'long.png' } }]
  const page = await openCanvas(t, { testPreviewLoading: 'long', nodes, zoom: 0.45 })
  const slider = page.locator('.canvas-nav-slider')
  const image = page.locator('.upload-preview-img')
  const waitForHeight = height => page.waitForFunction(
    h => document.querySelector('.upload-preview-img')?.naturalHeight === h, height)
  await waitForHeight(1200)
  assert.equal(await image.evaluate(img => img.naturalWidth), 48)
  await page.mouse.move(600, 400)
  await page.mouse.wheel(0, -2000)
  await waitForHeight(16384)
  assert.equal(await image.evaluate(img => img.naturalWidth), 658)
  assert.equal(await page.evaluate(() => window.workbench.getState().canvasPreviewCache['long.png'].maxEdge), 1200)
  await slider.fill('45')
  await waitForHeight(1200)
  await page.evaluate(() => { window.failDetail = true })
  await slider.fill('100')
  await page.waitForFunction(() => window.previewReads.some(read => read.edge === 4096))
  assert.equal(await image.evaluate(img => img.naturalHeight), 1200)
  assert.deepEqual(await page.evaluate(() => window.originalReads), [])
})

test('zooming into batch results keeps the image when its parent leaves a large canvas viewport', async t => {
  const nodes = Array.from({ length: 151 }, (_, i) => ({
    id: String(i), type: 'uploadNode', data: {}, position: { x: i * 400, y: 0 },
  }))
  const page = await openCanvas(t, { nodes, zoom: 0.3, testPreviewLoading: true })
  const image = page.locator('.canvas-batch-result-preview img')
  await image.waitFor()
  const box = await image.boundingBox()
  const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  await page.mouse.move(point.x, point.y)
  await page.mouse.wheel(0, -2200)
  await page.waitForFunction(() => Number(document.querySelector('.canvas-nav-slider').value) === 200)
  await page.waitForTimeout(350)
  assert.equal(await image.count(), 1)
  const parent = await page.locator('.react-flow__node[data-id="batch"]').boundingBox()
  assert.ok(parent.x + parent.width < 0)
  assert.ok(await image.evaluate((img, p) => img.naturalWidth > 0 &&
    document.elementsFromPoint(p.x, p.y).some(el => el.closest('.canvas-batch-result-preview')), point))
})

test('visible images load first and giant originals stay out of hover, zoom and failed previews', async t => {
  const page = await openCanvas(t, { testPreviewLoading: true })
  const image = page.locator('.react-flow__node[data-id="large"] .upload-preview-img')
  await image.waitFor()
  assert.deepEqual(await page.evaluate(() => window.previewReads[0]), { path: 'large.png', edge: 1200 })
  assert.equal(await page.evaluate(() => window.previewReads.find(r => r.path === '0.png')?.edge), 384)
  await image.hover()
  await page.waitForTimeout(300)
  await page.mouse.wheel(0, -650)
  await page.waitForFunction(() => Number(document.querySelector('.canvas-nav-slider').value) > 100)
  await page.waitForTimeout(700)
  assert.deepEqual(await page.evaluate(() => window.originalReads), [])
  const fallback = await page.evaluate(async () => {
    const ensure = window.workbench.getState().ensureCanvasPreview
    await ensure('failed-large.png')
    await ensure('failed-small.png')
    const cache = window.workbench.getState().canvasPreviewCache
    return [!!cache['failed-large.png'], !!cache['failed-small.png'], window.originalReads]
  })
  assert.deepEqual(fallback, [false, true, ['failed-small.png']])

  // Explicit copy still prepares the original. The next pan/zoom restores the preview.
  await image.click({ button: 'right' })
  await page.waitForFunction(() => document.querySelector('[data-id="large"] img')?.src.startsWith('data:'))
  assert.deepEqual(await page.evaluate(() => window.originalReads), ['failed-small.png', 'large.png'])
  await page.mouse.wheel(0, 220)
  await page.waitForFunction(() => document.querySelector('[data-id="large"] img')?.src.startsWith('blob:'))

  const result = page.locator('.canvas-batch-result-preview')
  await result.waitFor({ state: 'attached' })
  assert.equal(await page.evaluate(() => window.previewReads.some(r => r.path === 'batch.png')), false)
  await page.locator('.canvas-nav-slider').fill('20')
  await result.locator('img').waitFor()
  assert.equal(await page.evaluate(() => window.previewReads.find(r => r.path === 'batch.png')?.edge), 384)
})

test('canvas keeps image nodes stable through pan and zoom and updates resolution after navigation', async t => {
  const page = await openCanvas(t)
  await page.waitForFunction(() => document.querySelectorAll('.react-flow__minimap-node').length === 81)
  const count = await page.locator('.react-flow__node').count()
  assert.equal(count, 81)
  const original = await page.locator('.react-flow__node[data-id="0"] img').first().elementHandle()
  const zoom = page.locator('.canvas-nav-slider')
  async function setZoom(value, height) {
    await zoom.fill(String(value))
    await page.waitForFunction(([percent, h]) => {
      const view = document.querySelector('.react-flow__viewport')
      const scale = new DOMMatrix(getComputedStyle(view).transform).a
      return Math.round(scale * 100) === percent &&
        document.querySelector('.react-flow__node[data-id="0"] .upload-preview-img')?.naturalHeight === h
    }, [value, height])
  }
  await setZoom(35, 320)
  await setZoom(20, 320)
  await page.waitForFunction(() => document.querySelectorAll('.react-flow__node').length === 81)
  await setZoom(100, 1200)
  const first = page.locator('.react-flow__node[data-id="0"]')
  await first.waitFor()
  const map = page.locator('.react-flow__minimap-svg')
  // The viewBox covers the whole graph and may stay fixed as the viewport moves.
  const before = await map.locator('.react-flow__minimap-mask').getAttribute('d')
  await page.mouse.move(510, 320)
  await page.mouse.down()
  await page.mouse.move(80, 320, { steps: 18 })
  await page.mouse.up()
  assert.ok(await original.evaluate(img => img.isConnected && img.getBoundingClientRect().right < 0))
  await page.waitForFunction(previous => document.querySelector('.react-flow__minimap-mask').getAttribute('d') !== previous, before)
  await page.mouse.move(80, 320)
  await page.mouse.down()
  await page.mouse.move(510, 320, { steps: 18 })
  await page.mouse.up()
  await first.waitFor()
  assert.ok(await original.evaluate(img => img.isConnected && img.getBoundingClientRect().right > 0))
  await map.hover()
  await page.mouse.wheel(0, 120)
  await page.waitForFunction(() => Number(document.querySelector('.canvas-nav-slider').value) < 100)
  assert.equal(await page.locator('.react-flow__minimap-node').count(), 81)
})

test('generated image moves with favorites open and returns after a library drop', async t => {
  const page = await openCanvas(t, { nodes: [
    { id: 'result', type: 'paintNode', data: { resultPath: 'sample.png' }, position: { x: 140, y: 100 } },
  ] })
  await page.evaluate(() => {
    window.api.getCanvasWorkspace = async () => ({ folders: [], canvases: [] })
    window.workbench.setState({ scanAssets: async () => {} })
    window.saves = []
    window.api.saveCanvasAsset = async path => {
      window.saves.push(path)
      return { name: path }
    }
  })
  await page.getByRole('button', { name: '收藏库', exact: true }).click()
  const image = page.locator('.paint-result-img[data-canvas-image]')
  await image.hover()
  const before = await image.boundingBox()
  await page.mouse.down()
  await page.mouse.move(before.x + before.width / 2 + 110, before.y + before.height / 2 + 60, { steps: 10 })
  await page.mouse.up()
  const moved = await image.boundingBox()
  assert.ok(moved.x - before.x > 90 && moved.y - before.y > 40)
  assert.deepEqual(await page.evaluate(() => window.saves), [])
  await image.dragTo(page.locator('.canvas-assets-drop'))
  await page.waitForFunction(() => window.saves.length > 0)
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  assert.deepEqual(await image.boundingBox(), moved)
  assert.deepEqual(await page.evaluate(() => window.saves), ['sample.png'])
})

test('library drag moves the asset between categories without inserting a node', async t => {
  const page = await openCanvas(t, { nodes: [] })
  await page.evaluate(() => {
    window.api.getCanvasWorkspace = async () => ({
      folders: [{ id: 'p', title: '人物', deletedAt: null }, { id: 's', title: '风景', deletedAt: null }],
      canvases: [],
    })
    window.moves = []
    window.api.moveCollectionAsset = async (id, projectId) => { window.moves.push([id, projectId]) }
    window.workbench.setState({
      scanAssets: async () => {},
      assets: [{ id: 'photo', path: 'sample.png', folder: '本地素材', name: '样图.png', deletedAt: null }],
    })
  })
  await page.getByRole('button', { name: '收藏库', exact: true }).click()
  const thumb = page.locator('[data-library-id="photo"]')
  for (const scope of ['project:p', 'project:s', 'unassigned']) {
    const target = page.locator('[data-collection-scope="' + scope + '"]')
    await thumb.hover()
    await page.mouse.down()
    const rect = await target.boundingBox()
    await page.mouse.move(rect.x + 24, rect.y + rect.height / 2, { steps: 10 })
    await page.locator('[data-drop-target="true"]').waitFor()
    await page.mouse.up()
    await target.click()
    await thumb.waitFor()
    assert.equal(await page.locator('.react-flow__node').count(), 0)
  }
  assert.deepEqual(await page.evaluate(() => window.moves), [['photo', 'p'], ['photo', 's'], ['photo', '']])
  assert.equal(await page.evaluate(() => window.workbench.getState().assets.length), 1)
})

test('comparison takes one image per link before extra results from the first link', async t => {
  const page = await openCanvas(t, {
    nodes: [
      { id: 'output', type: 'paintNode', data: { gridSlices: ['sample.png', 'extra.png'] }, position: { x: 10, y: 0 } },
      { id: 'original', type: 'uploadNode', data: { path: 'second.png' }, position: { x: 10, y: 350 } },
      { id: 'compare', type: 'specialistNode', data: { kind: 'compare_slider' }, position: { x: 500, y: 100 } },
    ],
    edges: ['output', 'original'].map(source => ({ id: source, source, sourceHandle: 'image', target: 'compare', targetHandle: 'image' })),
  })
  const labels = page.locator('.canvas-compare-sources small')
  await labels.first().waitFor()
  assert.deepEqual(await labels.allTextContents(), ['sample.png', 'second.png'])
})

test('comparison keeps gallery selection first and falls back to previews if originals fail', async t => {
  const page = await openCanvas(t, {
    nodes: [
      { id: 'gallery', type: 'uploadNode', data: {
        uploadImages: ['sample.png', 'second.png'].map(path => ({ path, label: path })),
        uploadSelection: ['second.png'],
      }, position: { x: 10, y: 0 } },
      { id: 'compare', type: 'specialistNode', data: { kind: 'compare_slider' }, position: { x: 500, y: 100 } },
    ],
    edges: [{ id: 'link', source: 'gallery', sourceHandle: 'image', target: 'compare', targetHandle: 'image' }],
  })
  await page.evaluate(() => {
    window.reads = []
    window.api.readImageDataUrl = async path => { window.reads.push(path); throw new Error('missing') }
  })
  await page.locator('.canvas-compare-enlarge').click()
  await page.waitForFunction(() => window.reads.length === 2)
  assert.deepEqual(await page.evaluate(() => window.reads), ['second.png', 'sample.png'])
  assert.deepEqual(await page.locator('.canvas-compare-dialog .canvas-compare img').evaluateAll(images =>
    images.map(img => img.naturalWidth)), [600, 600])
})

test('comparison divider can be dragged repeatedly in a node and zoomed preview', async t => {
  const sources = ['sample.png', 'second.png']
  const page = await openCanvas(t, {
    nodes: [
      ...sources.map((path, i) => ({ id: path, type: 'uploadNode', data: { path }, position: { x: 10, y: i * 310 } })),
      { id: 'compare', type: 'specialistNode', data: { kind: 'compare_slider', title: 'Compare' }, position: { x: 500, y: 100 } },
    ],
    edges: sources.map(source => ({ id: source, source, sourceHandle: 'image', target: 'compare', targetHandle: 'image' })),
  })
  const comparison = page.locator('.canvas-compare:visible').last()
  async function drag(fraction, y = .5) {
    const box = await comparison.boundingBox()
    const line = await comparison.locator('.canvas-compare-line').boundingBox()
    await page.mouse.move(line.x + 1, box.y + box.height * y)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width * fraction, box.y + box.height * y, { steps: 8 })
    await page.mouse.up()
    assert.ok(Math.abs(Number(await comparison.locator('input').inputValue()) - fraction * 100) <= 1)
  }
  await comparison.waitFor()
  await drag(.7)
  await page.evaluate(() => {
    window.api.readImageDataUrl = async path => {
      const canvas = document.createElement('canvas')
      canvas.width = path === 'sample.png' ? 800 : 900
      canvas.height = canvas.width * 2
      return canvas.toDataURL()
    }
  })
  await page.locator('.canvas-compare-enlarge').click()
  await page.waitForFunction(() => [...document.querySelectorAll('.canvas-compare-dialog .canvas-compare img')]
    .map(img => img.naturalWidth).join() === '800,900')
  await comparison.locator('.canvas-compare-line i').dblclick()
  await drag(.25)
  await comparison.hover()
  await page.mouse.wheel(0, -100)
  await page.waitForFunction(() => document.querySelector('.canvas-compare-dialog footer button').textContent.includes('112%'))
  await drag(.75, .3)
  const box = await comparison.boundingBox()
  await page.mouse.move(box.x + 40, box.y + 150)
  await page.mouse.down()
  await page.mouse.move(box.x + 80, box.y + 150, { steps: 5 })
  await page.mouse.up()
  assert.equal((await comparison.boundingBox()).x, box.x + 40)
  assert.equal(await comparison.locator('input').inputValue(), '75')
  const before = await comparison.boundingBox()
  const x = Math.round(before.x + before.width * .18)
  const y = Math.round(before.y + before.height * .8)
  await page.mouse.move(x, y)
  for (const [delta, percent] of [[-100, 125], [-100, 140], [100, 125], [100, 112]]) {
    await page.mouse.wheel(0, delta)
    await page.waitForFunction(p => document.querySelector('.canvas-compare-dialog footer button').textContent === p + '%', percent)
    const after = await comparison.boundingBox()
    for (const [coord, axis, dimension] of [[x, 'x', 'width'], [y, 'y', 'height']]) {
      const fraction = (coord - before[axis]) / before[dimension]
      assert.ok(Math.abs(after[axis] + fraction * after[dimension] - coord) < 1)
    }
  }
})

test('arrangement stays closed until requested and works without the Popover API', async t => {
  const page = await openCanvas(t, { nodes: [0, 1].map(i => ({
    id: String(i), type: 'uploadNode', data: { path: 'sample.png' },
    position: { x: 200 + i * 300, y: 180 + i * 150 },
  })) })
  await page.evaluate(() => {
    delete HTMLElement.prototype.showPopover
    delete HTMLElement.prototype.hidePopover
  })
  await page.locator('.react-flow__node-uploadNode').first().click()
  await page.keyboard.press('Control+a')
  const trigger = page.getByRole('button', { name: '整理', exact: true })
  await trigger.waitFor()
  const menu = page.locator('.canvas-arrange-menu')
  assert.equal(await menu.isVisible(), false)
  await trigger.click()
  const anchor = await trigger.boundingBox()
  const box = await menu.boundingBox()
  assert.ok(box.y + box.height <= anchor.y || box.y >= anchor.y + anchor.height)
  await page.keyboard.press('Escape')
  await menu.waitFor({ state: 'hidden' })
  await trigger.click()
  await page.getByRole('button', { name: '水平排列' }).click()
  await menu.waitFor({ state: 'hidden' })
  const rows = await page.locator('.react-flow__node-uploadNode').evaluateAll(nodes =>
    nodes.map(node => node.getBoundingClientRect().y))
  assert.equal(rows.length, 2)
  assert.equal(rows[0], rows[1])
})

test('arrangement menu switches between rows, columns and grid and supports undo', async t => {
  const images = Array.from({ length: 4 }, (_, i) => ({
    id: String(i), type: 'uploadNode', data: { path: 'sample.png' },
    position: { x: 12 + i % 2 * 128, y: 36 + Math.floor(i / 2) * 128 },
  }))
  const group = { id: 'group', type: 'group', data: { groupImageEdge: 120 },
    position: { x: 360, y: 180 }, style: { width: 272, height: 296 } }
  const page = await openCanvas(t, { nodes: [group, ...images.map(node => ({ ...node, parentId: group.id }))] })
  const frame = page.locator('.react-flow__node-group')
  await frame.click({ position: { x: 140, y: 8 } })
  const choose = async (label, option) => {
    await page.getByRole('button', { name: label, exact: true }).click()
    await page.getByRole('button', { name: option, exact: true }).click()
  }
  const check = async (width, height) => {
    await page.waitForFunction(([w, h]) => {
      const el = document.querySelector('.react-flow__node-group')
      return el.offsetWidth === w && el.offsetHeight === h
    }, [width, height])
  }
  await choose('整理排列', '水平排列')
  await check(528, 168)
  await choose('整理排列', '垂直排列')
  await check(144, 552)
  await page.waitForFunction(() => window.savedGraph?.nodes[0].data.arrangement === 'vertical')
  const reopened = await openCanvas(t, { nodes: await page.evaluate(() => window.savedGraph.nodes) })
  const savedFrame = reopened.locator('.react-flow__node-group')
  await savedFrame.click({ position: { x: 60, y: 8 } })
  await savedFrame.locator('.canvas-group-corner-grip').press('ArrowRight')
  await reopened.waitForFunction(() => {
    const el = document.querySelector('.react-flow__node-group')
    return el.offsetWidth === 160 && el.offsetHeight === 616
  })
  await page.keyboard.press('Control+z')
  await check(528, 168)
  await choose('整理排列', '宫格排列')
  await check(272, 296)
  await frame.getByRole('button', { name: '解散分组' }).click()
  await frame.waitFor({ state: 'detached' })
  await page.keyboard.press('Control+a')
  await choose('整理', '垂直排列')
  const tiles = await page.locator('.react-flow__node-uploadNode').evaluateAll(nodes => nodes.map(node => {
    const { x, y } = node.getBoundingClientRect()
    return { x, y }
  }))
  assert.equal(tiles.length, 4)
  assert.equal(new Set(tiles.map(tile => tile.x)).size, 1)
  assert.equal(new Set(tiles.map(tile => tile.y)).size, 4)
})

test('video node retries a failed load, samples frames, and keeps the original', async t => {
  try { execFileSync('ffmpeg', ['-version']) } catch { return t.skip('FFmpeg unavailable') }
  const root = mkdtempSync(join(tmpdir(), 'xm-video-'))
  t.after(() => rmSync(root, { recursive: true }))
  const file = join(root, 'fixture.webm')
  execFileSync('ffmpeg', ['-v','error','-f','lavfi','-i','testsrc2=size=320x180:rate=12','-t','2','-c:v','libvpx',file])
  const page = await openCanvas(t, { nodes: [
    { id: 'vid', type: 'uploadNode', data: { path: 'fixture.webm' }, position: { x: 250, y: 155 } },
  ] })
  await page.getByText('重新加载', { exact: true }).first().waitFor()
  await page.evaluate(encoded => {
    window.captures = []
    window.api.readCanvasMedia = async () => Uint8Array.from(atob(encoded), c => c.charCodeAt(0))
    window.api.saveCanvasClipboardImage = async data => {
      window.captures.push(data)
      return window.captures.length % 2 ? 'sample.png' : 'second.png'
    }
  }, readFileSync(file).toString('base64'))
  await page.locator('.uv-status button').click()
  await page.waitForFunction(() => document.querySelector('.uploaded-video video')?.readyState >= 2)
  await page.locator('.uploaded-video video').click()
  await page.locator('.uploaded-video-controls [aria-label="取消静音"]').click()
  assert.equal(await page.locator('.uploaded-video video').evaluate(el => el.muted), false)
  await page.locator('.uploaded-video-controls [aria-label="播放"]').click()
  await page.waitForFunction(() => document.querySelector('.uploaded-video video').currentTime > 0)
  await page.locator('.uploaded-video-controls [aria-label="暂停"]').click()
  await page.getByRole('button', { name: '提取视频帧' }).click()
  await page.locator('.uv-menu').getByText('自定义').click()
  await page.locator('.uv-thumbs img').nth(9).waitFor()
  await page.locator('.uv-row').getByText('截取帧').click()
  await page.locator('.uv-picks img').waitFor()
  await page.locator('.uv-bar [title="工具"]').click()
  await page.locator('.uv-menu').getByText('画幅裁切').waitFor()
  await page.locator('.uv-menu').getByText('时长裁切').click()
  await page.locator('.uv-form [name=start]').fill('1.8')
  await page.locator('.uv-form [name=end]').fill('0.2')
  await page.locator('.uv-form [type=submit]').click()
  await page.locator('.uv-form [role=alert]').waitFor()
  await page.locator('.uv-form [aria-label=关闭]').click()
  await page.locator('.uv-row .uv-primary').click()
  await page.waitForFunction(() => window.captures.length === 1)
  await page.locator('.uploaded-video video').click()
  await page.locator('.uv-bar [title="提取视频帧"]').click()
  await page.locator('.uv-menu').getByText('提取首尾帧').click()
  await page.waitForFunction(() => window.captures.length === 3)
  const [first, last] = await page.evaluate(() => window.captures.slice(1))
  assert.match(first, /^data:image\/png/)
  assert.notEqual(first, last)
  await page.locator('.uv-capture').click()
  await page.waitForFunction(() => window.captures.length === 4)
  assert.equal(await page.locator('.uploaded-video video').count(), 1)
})

test('generated video offers the same player and confirms before CLI submission', async t => {
  const page = await openCanvas(t, { nodes: [
    { id: 'render', type: 'specialistNode', position: { x: 220, y: 150 },
      data: { kind: 'video', title: '视频', resultPath: 'render.mp4' } },
  ] })
  await page.locator('.canvas-video-result-wrap .uv-status').click()
  await page.evaluate(() => {
    window.edits = []
    window.api.canvasEditVideo = async (path, input) => {
      window.edits.push({ path, input })
      return 'result.mp4'
    }
  })
  await page.locator('.uv-bar [title="工具"]').click()
  await page.locator('.uv-menu').getByText('即梦 CLI 补帧').click()
  assert.deepEqual(await page.evaluate(() => window.edits), [])
  await page.locator('.uv-form [type=submit]').click()
  await page.waitForFunction(() => window.edits.length === 1)
  assert.deepEqual(await page.evaluate(() => window.edits[0]), {
    path: 'render.mp4', input: { kind: 'interpolate', fps: 60, credits: 0 },
  })
  await page.locator('.react-flow__node-uploadNode .uploaded-video').waitFor()
})

test('图片工具移除角度调整后仍支持智能扩图和编辑已有视角节点', async t => {
  const page = await openCanvas(t, { zoom: 0.7, nodes: [
    { id: 'angle', type: 'uploadNode', position: { x: 665, y: 130 }, data: { path: 'sample.png' } },
    { id: 'camera', type: 'specialistNode', position: { x: 1100, y: 130 },
      data: { kind: 'camera_control', title: '视角控制', cameraView: 'third',
        camera: { yaw: 0.5, pitch: 0, distance: 6.5, fov: 50, roll: 0, target: 'camera' } } },
  ], edges: [{ id: 'link', source: 'angle', sourceHandle: 'image', target: 'camera', targetHandle: 'image' }] })
  await page.evaluate(() => {
    const c = document.createElement('canvas')
    c.width = 360; c.height = 450
    const g = c.getContext('2d')
    g.fillStyle = '#80aa93'; g.fillRect(0,0,360,450)
    g.fillStyle = '#f8ebc3'; g.fillRect(120,100,120,250)
    const url = c.toDataURL()
    window.workbench.setState({ imageCache: { 'sample.png': url },
      canvasPreviewCache: { 'sample.png': { url, width: 360, height: 450 } } })
  })
  await page.locator('[data-id="angle"]').first().click()
  const toolbar = page.locator('.paint-result-toolbar')
  await toolbar.getByText('替换').waitFor()
  assert.equal(await toolbar.getByRole('button', { name: '角度调整' }).count(), 0)
  await page.locator('.canvas-camera-card-preview img').waitFor()
  await page.locator('.react-flow__edge').first().waitFor({state:'attached'})
  await page.getByRole('button',{name:'编辑视角'}).click()
  const dialog = page.locator('.canvas-camera-dialog')
  assert.equal(await dialog.getByLabel('偏航角数值').inputValue(), '0.5')
  assert.equal(await dialog.getByRole('button',{name:'摄像头'}).getAttribute('aria-pressed'), 'true')
  await dialog.getByRole('button',{name:'主体'}).click()
  const cube = await dialog.locator('.xm-angle-preview').boundingBox()
  await page.mouse.move(cube.x+60,cube.y+80)
  await page.mouse.down()
  await page.mouse.move(cube.x+90,cube.y+95)
  await page.mouse.up()
  assert.equal(await dialog.getByLabel('俯仰角数值').inputValue(), '15')
  await dialog.getByRole('button',{name:'完成'}).click()
  await page.locator('[data-id="angle"]').first().click()
  await page.locator('.paint-result-toolbar').getByText('设置').click()
  await page.getByText('智能扩图',{exact:true}).click()
  await page.locator('.xm-expand-quick').getByText('原比例').click()
  await page.locator('.outpaint-edge[data-edge="右边"]').press('ArrowRight')
  const frame = await page.locator('.outpaint-frame').boundingBox()
  assert.ok(Math.abs(frame.width/frame.height - 0.8)<0.01)
})

test('视角控制将主体姿态和镜头参数传入下游绘画', async t => {
  const page = await openCanvas(t, { zoom: 0.7, nodes: [
    { id: 'camera', type: 'specialistNode', position: { x: 60, y: 100 },
      data: { kind: 'camera_control', slotPaths: { image: ['sample.png'] },
        camera: { target: 'subject', pitch: 16, yaw: -33, roll: 5, distance: 4, fov: 45 } } },
    { id: 'draw', type: 'paintNode', position: { x: 600, y: 120 }, data: {} },
  ], edges: [{ id: 'link', source: 'camera', sourceHandle: 'mixed', target: 'draw', targetHandle: 'image' }] })
  await page.locator('[data-id="draw"]').first().click()
  assert.match(await page.locator('.paint-upstream pre').textContent(), /主体自身中心.*向左旋转33度.*向前倾斜16度.*拉近景别.*距离 4.*45°.*5°/)
})

test('图片设置跟随缩放后的按钮且无需选择工具即可退出', async t => {
  const page = await openCanvas(t, { zoom: 0.7, nodes: [
    { id: 'photo', type: 'uploadNode', position: { x: 450, y: 210 }, data: { path: 'sample.png' } },
  ], edges: [] })
  const photo = page.locator('[data-id="photo"]').first()
  await photo.click()
  const trigger = page.locator('.paint-result-toolbar').getByText('设置')
  const menu = page.locator('.canvas-image-settings')
  await trigger.click()
  await menu.waitFor()
  const anchor = await trigger.boundingBox()
  const box = await menu.boundingBox()
  assert.ok(Math.abs(box.x + box.width - anchor.x - anchor.width) < 1)
  assert.ok(Math.abs(box.y - anchor.y - anchor.height - 5) < 1)
  // 模拟画布平移到左下角，菜单应上翻并留在窗口内。
  const viewport = page.locator('.react-flow__viewport')
  await viewport.evaluate((el, rect) => {
    el.style.translate = `${150 - rect.x}px ${690 - rect.y}px`
  }, anchor)
  await page.waitForFunction(() => {
    const panel = document.querySelector('.canvas-image-settings').getBoundingClientRect()
    const button = document.querySelector('.paint-result-toolbar [aria-expanded="true"]').getBoundingClientRect()
    return panel.left >= 8 && panel.top >= 8 && Math.abs(panel.bottom + 5 - button.top) < 1
  })
  await viewport.evaluate(el => { el.style.translate = '' })
  await trigger.click()
  await menu.waitFor({ state: 'hidden' })
  await trigger.click()
  await menu.waitFor()
  await page.keyboard.press('Escape')
  await menu.waitFor({ state: 'hidden' })
  await trigger.click()
  await menu.waitFor()
  await page.mouse.click(940, 540)
  await menu.waitFor({ state: 'hidden' })
  await photo.click()
  await trigger.click()
  await menu.getByText('旋转').click()
  await page.getByLabel('关闭旋转').click()
})

test('图片调整节点不重复出现在图片设置，重打光保留预设', async t => {
  const page = await openCanvas(t, { zoom: 0.7, nodes: [
    { id: 'photo', type: 'uploadNode', position: { x: 150, y: 150 }, data: { path: 'sample.png' } },
    { id: 'light', type: 'specialistNode', position: { x: 700, y: 150 }, data: { kind: 'relight', title: '重打光' } },
  ], edges: [{ id: 'link', source: 'photo', sourceHandle: 'image', target: 'light', targetHandle: 'image' }] })
  await page.locator('[data-id="photo"]').first().click()
  await page.locator('.paint-result-toolbar').getByText('设置').click()
  const settings = page.locator('.canvas-image-settings')
  await settings.getByText('深度提取').waitFor()
  assert.doesNotMatch(await settings.textContent(), /人像精修|重打光|人像质感调节|情绪调节|产品精修/)
  await page.keyboard.press('Escape')
  const card = page.locator('.canvas-kind-relight')
  await card.getByText(/调整灯光/).click()
  await page.locator('.xm-relight').getByText('黄金时刻').click()
  await page.getByLabel('关闭工具', { exact: true }).click()
  assert.match(await card.textContent(), /黄金时刻/)
  await page.locator('.react-flow__edge').first().waitFor({ state: 'attached' })
})

test('图片调整节点将新参数传给绘画，换图不会沿用人像精修旧结果', async t => {
  const page = await openCanvas(t, { zoom: 0.7, nodes: [
    { id: 'emotion', type: 'specialistNode', position: { x: 60, y: 100 },
      data: { kind: 'expression', title: '情绪调节', slotPaths: { image: ['sample.png'] } } },
    { id: 'draw', type: 'paintNode', position: { x: 600, y: 120 }, data: {} },
  ], edges: [{ id: 'link', source: 'emotion', sourceHandle: 'mixed', target: 'draw', targetHandle: 'image' }] })
  await page.locator('.canvas-kind-expression').getByText('惊喜').click()
  await page.locator('.canvas-kind-expression input[type=range]').press('ArrowRight')
  await page.locator('[data-id="draw"]').first().click()
  assert.match(await page.locator('.paint-upstream pre').textContent(), /惊喜.*41%/)
  assert.deepEqual(await page.evaluate(async () => {
    const { collectOutputImages } = window
    const data = { kind: 'portrait_retouch', resultSource: 'a.png', resultPath: 'done.png' }
    return ['a.png', 'b.png'].map(path => collectOutputImages(
      { id: 'p', data: { ...data, slotPaths: { image: [path] } } }, [], [], new Map()))
  }), [['done.png'], []])
})

test('图片调整节点支持质感选项和人像编辑，缺少原图时禁用编辑', async t => {
  const page = await openCanvas(t, { zoom: 0.7, nodes: [
    { id: 'texture', type: 'specialistNode', position: { x: 50, y: 100 },
      data: { kind: 'portrait_texture', title: '人像质感调节' } },
    { id: 'portrait', type: 'specialistNode', position: { x: 550, y: 100 },
      data: { kind: 'portrait_retouch', title: '人像精修', slotPaths: { image: ['sample.png'] } } },
  ] })
  const texture = page.locator('.canvas-kind-portrait_texture')
  assert.ok(await texture.getByText('进入智能改图').isDisabled())
  await texture.getByText('胶片颗粒').click()
  assert.equal(await texture.getByText('胶片颗粒').getAttribute('aria-pressed'), 'true')
  await page.getByText('打开人像精修').click()
  await page.locator('.canvas-portrait-dialog[open]').waitFor()
})
