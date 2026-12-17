import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { createServer } from 'vite'

test('Ctrl+C writes the latest node snapshot to the clipboard before Ctrl+V', { timeout: 30000 }, async t => {
  const server = await createServer({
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
  await page.evaluate(async () => {
    const { react, dom } = await import('/fixture.js')
    const { api } = await import('/src/api.ts')
    const { useWorkbench } = await import('/src/store.ts')
    const { CanvasView } = await import('/src/views/CanvasView.tsx')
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
  })
  await page.waitForSelector('.react-flow__node[data-id="src-node"]')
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
