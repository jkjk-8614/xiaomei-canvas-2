import assert from 'node:assert/strict'
import test from 'node:test'
import { build } from 'vite'
import { chromium } from 'playwright-core'
import {
  computeGalleryReorderPlan,
  computeKeyboardReorderTarget,
  isPointerOutsideGallery,
  moveUploadItemByIndex,
  reorderUploadItems,
} from '../src/views/canvas/media/canvasUploadReorder.ts'

const makeItems = (...names) => names.map(name => ({ path: `/img/${name}.png`, label: `${name}.png` }))

test('reorderUploadItems handles single-item moves and skips no-op positions', () => {
  const items = makeItems('a', 'b', 'c', 'd')

  // 原位左右两侧均属于无变化，返回 null
  assert.equal(reorderUploadItems(items, ['/img/b.png'], 1), null)
  assert.equal(reorderUploadItems(items, ['/img/b.png'], 2), null)

  // 后移：b 移到 c 和 d 之间（insertBefore=3）
  assert.deepEqual(
    reorderUploadItems(items, ['/img/b.png'], 3)?.map(i => i.label),
    ['a.png', 'c.png', 'b.png', 'd.png'],
  )

  // 前移：d 移到首位（insertBefore=0）
  assert.deepEqual(
    reorderUploadItems(items, ['/img/d.png'], 0)?.map(i => i.label),
    ['d.png', 'a.png', 'b.png', 'c.png'],
  )

  // 移到末尾（insertBefore=4）
  assert.deepEqual(
    reorderUploadItems(items, ['/img/a.png'], 4)?.map(i => i.label),
    ['b.png', 'c.png', 'd.png', 'a.png'],
  )
})

test('reorderUploadItems preserves relative order when moving multiple selected items', () => {
  const items = makeItems('a', 'b', 'c', 'd', 'e')

  // 选中 a 和 c（即使传入顺序相反）拖到末尾，结果保持 a 在 c 前
  assert.deepEqual(
    reorderUploadItems(items, ['/img/c.png', '/img/a.png'], 5)?.map(i => i.label),
    ['b.png', 'd.png', 'e.png', 'a.png', 'c.png'],
  )

  // 选中 a 和 c 聚拢到 b 后面（insertBefore=2）
  assert.deepEqual(
    reorderUploadItems(items, ['/img/a.png', '/img/c.png'], 2)?.map(i => i.label),
    ['b.png', 'a.png', 'c.png', 'd.png', 'e.png'],
  )

  // 选中相邻的 a、b 并放回原位（insertBefore=0/1/2）均返回 null
  assert.equal(reorderUploadItems(items, ['/img/a.png', '/img/b.png'], 0), null)
  assert.equal(reorderUploadItems(items, ['/img/a.png', '/img/b.png'], 1), null)
  assert.equal(reorderUploadItems(items, ['/img/a.png', '/img/b.png'], 2), null)

  // 全选所有项时移动无意义，返回 null
  assert.equal(reorderUploadItems(items, items.map(i => i.path), 0), null)
})

test('computeGalleryReorderPlan supports 2D grid rows including partial last row', () => {
  const items = makeItems('1', '2', '3', '4', '5')
  // 3 列 2 行（每格 100x100，间距 10）
  const tileRects = [
    { path: '/img/1.png', left: 100, top: 100, right: 200, bottom: 200, width: 100, height: 100 },
    { path: '/img/2.png', left: 210, top: 100, right: 310, bottom: 200, width: 100, height: 100 },
    { path: '/img/3.png', left: 320, top: 100, right: 420, bottom: 200, width: 100, height: 100 },
    { path: '/img/4.png', left: 100, top: 210, right: 200, bottom: 310, width: 100, height: 100 },
    { path: '/img/5.png', left: 210, top: 210, right: 310, bottom: 310, width: 100, height: 100 },
  ]
  const containerRect = { left: 80, top: 80, right: 440, bottom: 330 }

  // 拖第 1 张到第 2 行右侧空白处（第 5 张之后）
  const toEnd = computeGalleryReorderPlan({
    items,
    tileRects,
    movingPaths: ['/img/1.png'],
    layout: 'grid',
    pointerX: 380,
    pointerY: 260,
    containerRect,
  })
  assert.ok(toEnd)
  assert.equal(toEnd.targetPosition, 5)
  assert.equal(toEnd.marker.orientation, 'vertical')
  assert.deepEqual(toEnd.nextItems.map(i => i.label), ['2.png', '3.png', '4.png', '5.png', '1.png'])
  assert.ok(toEnd.marker.x >= containerRect.left && toEnd.marker.x <= containerRect.right)
  assert.ok(toEnd.marker.y >= 210 && toEnd.marker.y + toEnd.marker.height <= 310)

  // 拖第 5 张到第 1 张左半边 -> 移到第 1 位
  const toStart = computeGalleryReorderPlan({
    items,
    tileRects,
    movingPaths: ['/img/5.png'],
    layout: 'grid',
    pointerX: 110,
    pointerY: 140,
    containerRect,
  })
  assert.ok(toStart)
  assert.equal(toStart.targetPosition, 1)
  assert.deepEqual(toStart.nextItems.map(i => i.label), ['5.png', '1.png', '2.png', '3.png', '4.png'])

  // 拖第 2 张悬停在自己身上 -> no-op 返回 null
  const noOp = computeGalleryReorderPlan({
    items,
    tileRects,
    movingPaths: ['/img/2.png'],
    layout: 'grid',
    pointerX: 250,
    pointerY: 150,
    containerRect,
  })
  assert.equal(noOp, null)
})

test('computeGalleryReorderPlan supports vertical and horizontal single-axis layouts', () => {
  const items = makeItems('a', 'b', 'c')
  const vRects = [
    { path: '/img/a.png', left: 20, top: 20, right: 180, bottom: 120, width: 160, height: 100 },
    { path: '/img/b.png', left: 20, top: 132, right: 180, bottom: 232, width: 160, height: 100 },
    { path: '/img/c.png', left: 20, top: 244, right: 180, bottom: 344, width: 160, height: 100 },
  ]
  const vContainer = { left: 0, top: 0, right: 200, bottom: 364 }
  const vPlan = computeGalleryReorderPlan({
    items,
    tileRects: vRects,
    movingPaths: ['/img/a.png'],
    layout: 'vertical',
    pointerX: 100,
    pointerY: 320,
    containerRect: vContainer,
  })
  assert.ok(vPlan)
  assert.equal(vPlan.marker.orientation, 'horizontal')
  assert.equal(vPlan.targetPosition, 3)
  assert.deepEqual(vPlan.nextItems.map(i => i.label), ['b.png', 'c.png', 'a.png'])

  const hRects = [
    { path: '/img/a.png', left: 20, top: 20, right: 120, bottom: 120, width: 100, height: 100 },
    { path: '/img/b.png', left: 128, top: 20, right: 228, bottom: 120, width: 100, height: 100 },
    { path: '/img/c.png', left: 236, top: 20, right: 336, bottom: 120, width: 100, height: 100 },
  ]
  const hContainer = { left: 0, top: 0, right: 356, bottom: 140 }
  const hPlan = computeGalleryReorderPlan({
    items,
    tileRects: hRects,
    movingPaths: ['/img/c.png'],
    layout: 'horizontal',
    pointerX: 40,
    pointerY: 70,
    containerRect: hContainer,
  })
  assert.ok(hPlan)
  assert.equal(hPlan.marker.orientation, 'vertical')
  assert.equal(hPlan.targetPosition, 1)
  assert.deepEqual(hPlan.nextItems.map(i => i.label), ['c.png', 'a.png', 'b.png'])
})

test('isPointerOutsideGallery applies forgiving edge margin for reorderable galleries', () => {
  const box = { left: 100, top: 100, right: 400, bottom: 300 }
  // 在容器边缘外 12px 内仍视为组内排序区域，避免拖到首尾时误触发移出
  assert.equal(isPointerOutsideGallery(88, 150, box), false)
  assert.equal(isPointerOutsideGallery(415, 150, box), false)
  // 超出 18px 容差后切换为移出模式
  assert.equal(isPointerOutsideGallery(75, 150, box), true)
  assert.equal(isPointerOutsideGallery(425, 150, box), true)
  // 0 容差严格判定
  assert.equal(isPointerOutsideGallery(99, 150, box, 0), true)
})

test('keyboard reordering follows layout axis and bounds safely', () => {
  // 3 列 5 项宫格
  assert.equal(computeKeyboardReorderTarget(0, 5, 3, 'grid', 'ArrowLeft'), null)
  assert.equal(computeKeyboardReorderTarget(0, 5, 3, 'grid', 'ArrowRight'), 1)
  assert.equal(computeKeyboardReorderTarget(0, 5, 3, 'grid', 'ArrowDown'), 3)
  assert.equal(computeKeyboardReorderTarget(2, 5, 3, 'grid', 'ArrowDown'), null)
  assert.equal(computeKeyboardReorderTarget(4, 5, 3, 'grid', 'ArrowUp'), 1)

  // 垂直模式忽略左右键
  assert.equal(computeKeyboardReorderTarget(1, 4, 1, 'vertical', 'ArrowLeft'), null)
  assert.equal(computeKeyboardReorderTarget(1, 4, 1, 'vertical', 'ArrowUp'), 0)
  assert.equal(computeKeyboardReorderTarget(1, 4, 1, 'vertical', 'ArrowDown'), 2)

  // 水平模式忽略上下键
  assert.equal(computeKeyboardReorderTarget(1, 4, 4, 'horizontal', 'ArrowUp'), null)
  assert.equal(computeKeyboardReorderTarget(1, 4, 4, 'horizontal', 'ArrowLeft'), 0)
  assert.equal(computeKeyboardReorderTarget(1, 4, 4, 'horizontal', 'ArrowRight'), 2)

  const items = makeItems('a', 'b', 'c')
  assert.deepEqual(moveUploadItemByIndex(items, 2, 0)?.map(i => i.label), ['c.png', 'a.png', 'b.png'])
  assert.equal(moveUploadItemByIndex(items, 1, 1), null)
})

async function openGalleryCanvas(t, { nodes, zoom = 1 } = {}) {
  const bundle = await build({
    configFile: false,
    define: { 'process.env.NODE_ENV': '"production"' },
    logLevel: 'error',
    build: {
      write: false,
      lib: {
        entry: 'tests/canvas-navigation-fixture.js',
        name: 'galleryReorder',
        formats: ['iife'],
      },
    },
  })
  const browser = await chromium.launch({ executablePath: chromium.executablePath() })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1280, height: 820 } })
  page.setDefaultTimeout(6000)
  const errors = []
  page.on('pageerror', error => errors.push(String(error)))
  page.on('console', msg => {
    if (msg.type() === 'error') errors.push(msg.text())
  })
  await page.route('https://canvas.local/**', route => route.fulfill({
    contentType: 'text/html',
    body: '<!doctype html><div id="root" style="height:100vh"></div>',
  }))
  await page.goto('https://canvas.local/')
  await page.evaluate(options => { Object.assign(window, options) }, { testNodes: nodes, testEdges: [], testZoom: zoom })
  const output = [bundle].flat()[0].output
  for (const item of output) {
    if (item.fileName.endsWith('.css')) await page.addStyleTag({ content: item.source })
  }
  await page.addStyleTag({ content: '.canvas-view-host, .canvas-fullscreen, .canvas-stage-full { height: 100vh }' })
  for (const item of output) {
    if (item.type === 'chunk') await page.addScriptTag({ content: item.code })
  }
  await page.evaluate(() => {
    const colors = ['#e76f51', '#2a9d8f', '#e9c46a', '#457b9d', '#8ab17d']
    const cache = {}
    colors.forEach((color, idx) => {
      const c = document.createElement('canvas')
      c.width = 240
      c.height = 240
      const ctx = c.getContext('2d')
      ctx.fillStyle = color
      ctx.fillRect(0, 0, 240, 240)
      ctx.fillStyle = '#ffffff'
      ctx.font = 'bold 96px sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(String(idx + 1), 120, 120)
      cache[`shot-${idx + 1}.png`] = { url: c.toDataURL(), width: 240, height: 240 }
    })
    window.workbench.setState(state => ({
      canvasPreviewCache: { ...state.canvasPreviewCache, ...cache },
    }))
  })
  return { page, errors }
}

async function readTilePaths(page) {
  return page.locator('.canvas-upload-tile[data-upload-tile-path]').evaluateAll(els =>
    els.map(el => el.dataset.uploadTilePath),
  )
}

test('E2E: upload gallery supports drag reorder, cross-row move, Escape cancel, Alt+Arrow, Ctrl+Z and drag-out extract', async t => {
  const initialImages = [1, 2, 3, 4, 5].map(n => ({ path: `shot-${n}.png`, label: `shot-${n}.png` }))
  const galleryNode = {
    id: 'gallery-1',
    type: 'uploadNode',
    position: { x: 180, y: 120 },
    data: {
      path: initialImages[0].path,
      label: initialImages[0].label,
      uploadImages: initialImages,
      uploadSelection: [],
    },
  }
  const { page, errors } = await openGalleryCanvas(t, { nodes: [galleryNode], zoom: 0.85 })
  await page.locator('.canvas-upload-tile[data-upload-tile-path="shot-1.png"]').waitFor()
  assert.deepEqual(await readTilePaths(page), ['shot-1.png', 'shot-2.png', 'shot-3.png', 'shot-4.png', 'shot-5.png'])

  // 1. 同行拖拽：将第 1 张拖到第 3 张右半边 -> 插入第 3 位
  const tile1 = await page.locator('.canvas-upload-tile[data-upload-tile-path="shot-1.png"]').boundingBox()
  const tile3 = await page.locator('.canvas-upload-tile[data-upload-tile-path="shot-3.png"]').boundingBox()
  await page.mouse.move(tile1.x + tile1.width / 2, tile1.y + tile1.height / 2)
  await page.mouse.down()
  await page.mouse.move(tile3.x + tile3.width * 0.85, tile3.y + tile3.height / 2, { steps: 10 })

  const midDrag = await page.evaluate(() => {
    const marker = document.querySelector('.canvas-gallery-drop-marker')
    const ghost = document.querySelector('.canvas-gallery-extract-ghost')
    const tip = ghost?.querySelector('.canvas-gallery-extract-tip')?.textContent ?? ''
    const ghostRect = ghost?.getBoundingClientRect()
    return {
      dropOrientation: marker?.getAttribute('data-gallery-drop'),
      markerTop: marker ? Number.parseFloat(marker.style.getPropertyValue('--gallery-drop-y')) : NaN,
      markerHeight: marker ? Number.parseFloat(marker.style.getPropertyValue('--gallery-drop-h')) : NaN,
      tip,
      ghostInViewport: Boolean(
        ghostRect
        && ghostRect.left >= 0
        && ghostRect.top >= 0
        && ghostRect.right <= window.innerWidth
        && ghostRect.bottom <= window.innerHeight,
      ),
    }
  })
  assert.equal(midDrag.dropOrientation, 'vertical')
  assert.equal(midDrag.tip, '松开移至第 3 位')
  assert.equal(midDrag.ghostInViewport, true)
  assert.ok(Math.abs(midDrag.markerTop - tile3.y) <= 6, `markerTop=${midDrag.markerTop}, tile3.y=${tile3.y}`)
  assert.ok(Math.abs(midDrag.markerHeight - tile3.height) <= 10, `markerHeight=${midDrag.markerHeight}, tile3.height=${tile3.height}`)

  if (process.env.CAPTURE_REORDER_SCREENSHOT) {
    await page.screenshot({ path: process.env.CAPTURE_REORDER_SCREENSHOT })
  }

  await page.mouse.up()
  assert.deepEqual(await readTilePaths(page), ['shot-2.png', 'shot-3.png', 'shot-1.png', 'shot-4.png', 'shot-5.png'])

  // 等待自动保存验证持久化顺序与首图字段同步更新
  await page.waitForFunction(() => window.savedGraph?.nodes?.[0]?.data?.path === 'shot-2.png')
  const savedAfterDrag = await page.evaluate(() => window.savedGraph.nodes[0].data.uploadImages.map(i => i.path))
  assert.deepEqual(savedAfterDrag, ['shot-2.png', 'shot-3.png', 'shot-1.png', 'shot-4.png', 'shot-5.png'])

  // 2. 跨行拖拽：将第 2 行末位 shot-5.png 拖到第 1 行第 1 张左半边 -> 移至第 1 位
  const tile5 = await page.locator('.canvas-upload-tile[data-upload-tile-path="shot-5.png"]').boundingBox()
  const tile2 = await page.locator('.canvas-upload-tile[data-upload-tile-path="shot-2.png"]').boundingBox()
  await page.mouse.move(tile5.x + tile5.width / 2, tile5.y + tile5.height / 2)
  await page.mouse.down()
  await page.mouse.move(tile2.x + tile2.width * 0.15, tile2.y + tile2.height / 2, { steps: 10 })
  await page.mouse.up()
  assert.deepEqual(await readTilePaths(page), ['shot-5.png', 'shot-2.png', 'shot-3.png', 'shot-1.png', 'shot-4.png'])

  // 3. Escape 取消拖拽：拖起后按 Escape 不改变顺序并清除指示线
  await page.evaluate(() => {
    for (const el of document.querySelectorAll('.canvas-upload-tile')) {
      el.getAnimations?.().forEach(animation => animation.finish())
    }
  })
  const tile4 = await page.locator('.canvas-upload-tile[data-upload-tile-path="shot-4.png"]').boundingBox()
  const tileFirst = await page.locator('.canvas-upload-tile[data-upload-tile-path="shot-5.png"]').boundingBox()
  await page.mouse.move(tile4.x + tile4.width / 2, tile4.y + tile4.height / 2)
  await page.mouse.down()
  await page.mouse.move(tileFirst.x + tileFirst.width * 0.15, tileFirst.y + tileFirst.height / 2, { steps: 8 })
  assert.equal(await page.locator('.canvas-gallery-drop-marker').getAttribute('data-gallery-drop'), 'vertical')
  await page.keyboard.press('Escape')
  await page.mouse.up()
  assert.equal(await page.locator('.canvas-gallery-drop-marker').getAttribute('data-gallery-drop'), null)
  assert.deepEqual(await readTilePaths(page), ['shot-5.png', 'shot-2.png', 'shot-3.png', 'shot-1.png', 'shot-4.png'])

  // 4. Ctrl+Z 撤销上一次跨行排序
  await page.keyboard.press('Control+z')
  assert.deepEqual(await readTilePaths(page), ['shot-2.png', 'shot-3.png', 'shot-1.png', 'shot-4.png', 'shot-5.png'])

  // 5. 键盘 Alt+方向键微调（向右移位 + 向下跨行）并保持焦点
  const pick2 = page.locator('.canvas-upload-tile[data-upload-tile-path="shot-2.png"] .canvas-upload-tile-pick')
  await pick2.focus()
  await page.keyboard.press('Alt+ArrowRight')
  assert.deepEqual(await readTilePaths(page), ['shot-3.png', 'shot-2.png', 'shot-1.png', 'shot-4.png', 'shot-5.png'])
  assert.equal(await page.evaluate(() => document.activeElement?.closest('.canvas-upload-tile')?.dataset.uploadTilePath), 'shot-2.png')
  await page.keyboard.press('Alt+ArrowDown')
  assert.deepEqual(await readTilePaths(page), ['shot-3.png', 'shot-1.png', 'shot-4.png', 'shot-5.png', 'shot-2.png'])

  // 6. 拖出容器空白处仍可正常移出为独立节点
  await page.evaluate(() => {
    for (const el of document.querySelectorAll('.canvas-upload-tile')) {
      el.getAnimations?.().forEach(animation => animation.finish())
    }
  })
  const tile3Box = await page.locator('.canvas-upload-tile[data-upload-tile-path="shot-3.png"]').boundingBox()
  const gridBox = await page.locator('.canvas-upload-grid').boundingBox()
  await page.mouse.move(tile3Box.x + tile3Box.width / 2, tile3Box.y + tile3Box.height / 2)
  await page.mouse.down()
  await page.mouse.move(gridBox.x + gridBox.width + 180, gridBox.y + 80, { steps: 10 })
  assert.equal(await page.locator('.canvas-gallery-drop-marker').getAttribute('data-gallery-drop'), null)
  assert.equal(await page.locator('.canvas-gallery-extract-tip').textContent(), '松开移出为独立节点')
  await page.mouse.up()

  assert.deepEqual(await readTilePaths(page), ['shot-1.png', 'shot-4.png', 'shot-5.png', 'shot-2.png'])
  assert.equal(await page.locator('.react-flow__node').count(), 2)
  assert.deepEqual(errors, [])
})

test('E2E: gallery drag reorder works while favorites drawer is open and in vertical layout', async t => {
  const initialImages = [1, 2, 3].map(n => ({ path: `shot-${n}.png`, label: `shot-${n}.png` }))
  const galleryNode = {
    id: 'gallery-vert',
    type: 'uploadNode',
    position: { x: 160, y: 100 },
    data: {
      path: initialImages[0].path,
      label: initialImages[0].label,
      uploadImages: initialImages,
      uploadLayout: 'vertical',
      uploadSelection: [],
    },
  }
  const { page, errors } = await openGalleryCanvas(t, { nodes: [galleryNode], zoom: 1 })
  await page.locator('.canvas-upload-tile[data-upload-tile-path="shot-1.png"]').waitFor()

  // 打开右侧收藏库面板（确保 imageDrag 与 galleryExtractDrag 协同无冲突）
  await page.getByRole('button', { name: '收藏库' }).click()
  await page.locator('.canvas-favorites').waitFor()

  // 垂直排列下将第 1 张拖到第 3 张下半部分 -> 插入第 3 位，且指示线为水平线
  const tile1 = await page.locator('.canvas-upload-tile[data-upload-tile-path="shot-1.png"]').boundingBox()
  const tile3 = await page.locator('.canvas-upload-tile[data-upload-tile-path="shot-3.png"]').boundingBox()
  await page.mouse.move(tile1.x + tile1.width / 2, tile1.y + tile1.height / 2)
  await page.mouse.down()
  await page.mouse.move(tile3.x + tile3.width / 2, tile3.y + tile3.height * 0.85, { steps: 10 })

  assert.equal(await page.locator('.canvas-gallery-drop-marker').getAttribute('data-gallery-drop'), 'horizontal')
  assert.equal(await page.locator('.canvas-gallery-extract-tip').textContent(), '松开移至第 3 位')

  await page.mouse.up()
  assert.deepEqual(await readTilePaths(page), ['shot-2.png', 'shot-3.png', 'shot-1.png'])
  assert.deepEqual(errors, [])
})
