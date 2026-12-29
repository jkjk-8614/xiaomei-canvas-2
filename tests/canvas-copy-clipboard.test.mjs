import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { createServer } from 'vite'

async function openCanvas(t, layers = false) {
  const server = await createServer({
    cacheDir: 'node_modules/.vite-tests/canvas-copy-clipboard',
    plugins: [{
      name: 'canvas-copy-fixture',
      resolveId(id) { if (id === '/fixture.js') return id },
      load(id) {
        if (id === '/fixture.js') return `
          import * as react from 'react'
          import * as dom from 'react-dom/client'
          export { react, dom }
        `
      },
    }],
    server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false },
    logLevel: 'error',
  })
  await server.listen()
  t.after(() => server.close())
  const browser = await chromium.launch(existsSync(chromium.executablePath())
    ? { executablePath: chromium.executablePath() } : { channel: 'msedge' })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } })
  page.setDefaultTimeout(8000)
  await page.route('**/fixture.html', route => route.fulfill({ contentType: 'text/html', body: '<main style="width:100vw;height:100vh"></main>' }))
  await page.goto(server.resolvedUrls.local[0] + 'fixture.html')
  await page.evaluate(async layers => {
    const { react, dom } = await import('/fixture.js')
    const { api } = await import('/src/api.ts')
    const { useWorkbench } = await import('/src/store.ts')
    const { CanvasView } = await import('/src/views/canvas/CanvasView.tsx')
    const graph = {
      nodes: [{
        id: 'src-node', type: 'paintNode', position: { x: 420, y: 260 }, selected: false,
        data: {
          title: '绘画', subtitle: '使用模型生成或编辑图片',
          providerId: 'preset-6789api', model: 'gpt-image-2',
          paintResolution: '2K', paintRatio: '2:3', quality: 'auto',
          size: '1360x2048', ratioLabel: '2:3', n: 1, extraPrompt: '旧提示词',
        },
      }],
      edges: [],
    }
    if (layers === 'upload') {
      graph.nodes = [{ id: 'src-node', type: 'uploadNode', position: { x: 100, y: 100 }, data: {} }]
    } else if (layers) {
      const layerSource = { canvasId: 'canvas-1', sourceNodeId: 'photo', sourcePath: 'photo.png' }
      const position = { x: 100, y: 110 }
      graph.nodes = [{ id: 'src-node', type: 'layerOutputNode', position, width: 940, height: 620,
        data: { layerSource, layerOrigin: position, layerJobId: 'original' } }]
      const settings = { analysis: null, image: { providerId: 'preset-6789api', model: 'gpt-image-2' },
        layerCount: 5, resolution: '2K', concurrency: 1, maxRetries: 0 }
      api.getCanvasLayerJobs = async source => source.sourceNodeId === 'photo'
        ? [{ id: 'original', settings, status: 'generating', layers: [], updatedAt: 1 }] : []
    }
    const canvas = {
      id: 'canvas-1', title: 'Test', folderId: 'folder-1', deletedAt: null,
      graphJson: JSON.stringify(graph), createdAt: 1, updatedAt: 1,
    }
    window.savedGraphs = []
    api.getCanvasWorkspace = async () => ({ folders: [{ id: 'folder-1', title: '默认项目', deletedAt: null }], canvases: [canvas] })
    api.updateCanvasGraph = async (id, graphJson) => { window.savedGraphs.push(JSON.parse(graphJson)); return { ...canvas, graphJson } }
    api.listTasks = async () => []
    api.readCanvasImagePreview = async () => { throw new Error('no preview') }
    api.readImageDataUrl = async () => { throw new Error('no image') }
    api.canvasImageSize = async () => [0, 0]
    useWorkbench.setState({
      tab: 'canvas',
      providers: [
        {
          id: 'preset-6789api', name: '6789API', transport: 'http', baseUrl: 'https://example.test', hasKey: true,
          models: ['gpt-image-2', 'gemini-nano-banana-3'],
          modelKinds: { 'gpt-image-2': 'image', 'gemini-nano-banana-3': 'image' },
        },
        {
          id: 'flow', name: 'Google Flow', transport: 'flow', baseUrl: '', hasKey: false,
          models: ['Nano Banana 3', 'Nano Banana 2.1'], modelKinds: {},
        },
      ],
      tasks: [], prompts: [],
    })
    localStorage.setItem('xiaomei-open-canvas', 'canvas-1')
    dom.createRoot(document.querySelector('main')).render(react.createElement(CanvasView))
  }, layers)
  await page.waitForSelector('.react-flow__node[data-id="src-node"]')
  return page
}

for (const selected of [true, false]) {
  test(`Explorer file paste creates one gallery (selected upload: ${selected})`, { timeout: 30000 }, async t => {
    const page = await openCanvas(t, 'upload')
    if (selected) await page.locator('.react-flow__node[data-id="src-node"]').click({ position: { x: 15, y: 10 } })
    const paths = await page.evaluate(async selected => {
      const { api } = await import('/src/api.ts')
      const files = Array.from({ length: 5 }, (_, i) => 'C:/测试 目录/主图_0' + (i + 1) + '.JPG')
      window.reads = 0
      api.canvasClipboardFiles = async () => { window.reads++; return [...files, 'C:/notes.txt'] }
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'v', ctrlKey: true }))
      if (selected) window.dispatchEvent(new ClipboardEvent('paste', { clipboardData: new DataTransfer() }))
      return files
    }, selected)
    await page.waitForFunction(() => window.savedGraphs.at(-1)?.nodes.some(node => node.data.uploadImages))
    const { nodes, reads } = await page.evaluate(() => ({ nodes: window.savedGraphs.at(-1).nodes, reads: window.reads }))
    assert.equal(reads, 1)
    assert.equal(nodes.length, selected ? 1 : 2)
    const gallery = nodes.find(node => node.data.uploadImages)
    assert.equal(gallery.id === 'src-node', selected)
    assert.deepEqual(gallery.data.uploadImages.map(item => item.path), paths)
  })
}

test('file paste leaves text fields alone and rejects unsupported files without inserting nodes', async t => {
  const page = await openCanvas(t, 'upload')
  const result = await page.evaluate(async () => {
    const { api } = await import('/src/api.ts')
    const { useWorkbench } = await import('/src/store.ts')
    let reads = 0
    api.canvasClipboardFiles = async () => { reads++; return ['C:/notes.txt'] }
    const field = document.body.appendChild(document.createElement('textarea'))
    field.focus()
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'v', ctrlKey: true, bubbles: true }))
    const allowed = field.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true }))
    field.remove()
    window.dispatchEvent(new ClipboardEvent('paste'))
    await new Promise(resolve => setTimeout(resolve, 50))
    return { reads, allowed, title: useWorkbench.getState().toasts.at(-1)?.title }
  })
  assert.deepEqual(result, { reads: 1, allowed: true, title: '没有可粘贴的图片' })
  assert.equal(await page.locator('.react-flow__node').count(), 1)
})

test('Alt drag of a running layer node leaves only the original cancellable after polling', { timeout: 30000 }, async t => {
  const page = await openCanvas(t, true)
  const cancel = page.getByRole('button', { name: '取消分层' })
  await cancel.waitFor()
  const header = await page.locator('.canvas-layer-node-heading').boundingBox()
  await page.mouse.move(header.x + 10, header.y + 10)
  await page.keyboard.down('Alt')
  await page.mouse.down()
  await page.mouse.move(header.x + 120, header.y + 140, { steps: 8 })
  await page.mouse.up()
  await page.keyboard.up('Alt')
  const start = page.getByRole('button', { name: '开始图层分解' })
  await start.waitFor()
  await page.waitForTimeout(1250)
  assert.equal(await cancel.count(), 1)
  assert.equal(await start.isEnabled(), true)
  const saved = await page.evaluate(() => window.savedGraphs.at(-1))
  const copy = saved.nodes.find(node => node.id !== 'src-node')
  assert.equal(copy.data.layerSource.sourceNodeId, copy.id)
  assert.equal(copy.data.layerSettings.layerCount, 5)
  assert.equal(copy.data.layerJobId, undefined)
})

test('Ctrl+C writes the latest node snapshot to the clipboard before Ctrl+V', { timeout: 30000 }, async t => {
  const page = await openCanvas(t)
  await page.locator('.react-flow__node[data-id="src-node"]').click({ position: { x: 60, y: 40 } })
  await page.waitForTimeout(150)
  // Seed the system clipboard with a stale graph snapshot from an earlier copy.
  await page.evaluate(() => {
    const stale = JSON.stringify({
      nodes: [{
        id: 'stale', type: 'paintNode', position: { x: 0, y: 0 },
        data: {
          title: '绘画', providerId: 'preset-6789api', model: 'gpt-image-2',
          paintResolution: '2K', paintRatio: '2:3', quality: 'auto',
          size: '1360x2048', ratioLabel: '2:3', n: 1, extraPrompt: '旧提示词',
        },
      }],
      edges: [],
    })
    const seed = event => {
      event.preventDefault()
      event.clipboardData?.setData('application/x-xiaomei-canvas', stale)
    }
    window.addEventListener('copy', seed)
    document.execCommand('copy')
    window.removeEventListener('copy', seed)
  })
  await page.locator('.paint-model-trigger').click()
  await page.locator('.paint-model-column button', { hasText: 'Flow' }).click()
  await page.locator('.paint-model-column button', { hasText: 'Nano Banana 3' }).click()
  await page.waitForTimeout(200)
  await page.keyboard.press('Control+c')
  await page.waitForTimeout(150)
  await page.keyboard.press('Control+v')
  await page.waitForTimeout(800)
  const last = await page.evaluate(() => window.savedGraphs.at(-1))
  const copy = last.nodes.find(node => node.id !== 'src-node')
  assert.equal(copy?.data.providerId, 'flow')
  assert.equal(copy?.data.model, 'Nano Banana 3')
  assert.equal(copy?.data.extraPrompt, '旧提示词')
})
