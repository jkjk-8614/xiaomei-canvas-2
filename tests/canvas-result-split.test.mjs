import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { createServer } from 'vite'

async function setup(t, graph, tasks) {
  const server = await createServer({
    plugins: [{
      name: 'canvas-result-split-fixture',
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
  await page.route('**/fixture.html', route => route.fulfill({
    contentType: 'text/html', body: '<main style="width:100vw;height:100vh"></main>',
  }))
  await page.goto(server.resolvedUrls.local[0] + 'fixture.html')
  await page.evaluate(async ({ graph, tasks }) => {
    const { react, dom } = await import('/fixture.js')
    const { api } = await import('/src/api.ts')
    const { useWorkbench } = await import('/src/store.ts')
    const { CanvasView } = await import('/src/views/CanvasView.tsx')
    const canvas = {
      id: 'canvas-1', title: 'Test', folderId: 'folder-1', deletedAt: null,
      graphJson: JSON.stringify(graph), createdAt: 1, updatedAt: 1,
    }
    window.currentTasks = tasks
    api.getCanvasWorkspace = async () => ({
      folders: [{ id: 'folder-1', title: '默认项目', deletedAt: null }], canvases: [canvas],
    })
    api.updateCanvasGraph = async (id, graphJson) => ({ ...canvas, graphJson })
    api.listTasks = async () => window.currentTasks
    api.createTask = async input => {
      const task = {
        id: 'new-task', kind: input.kind, status: 'queued', providerId: input.providerId, model: input.model,
        prompt: input.prompt, params: input.params, referencePaths: input.referencePaths ?? [],
        resultPaths: [], error: null, attempts: 1, createdAt: 1, updatedAt: 1,
      }
      window.currentTasks = [...window.currentTasks, task]
      return task
    }
    api.readCanvasImagePreview = async () => { throw new Error('no preview') }
    api.readImageDataUrl = async () => { throw new Error('no image') }
    api.canvasImageSize = async () => [0, 0]
    useWorkbench.setState({
      tab: 'canvas',
      providers: [
        {
          id: 'preset-6789api', name: '6789API', transport: 'http', baseUrl: 'https://example.test', hasKey: true,
          models: ['gpt-image-2'], modelKinds: { 'gpt-image-2': 'image' },
        },
        {
          id: 'flow', name: 'Google Flow', transport: 'flow', baseUrl: '', hasKey: false,
          models: ['Nano Banana 3'], modelKinds: {},
        },
      ],
      tasks, prompts: [],
    })
    localStorage.setItem('xiaomei-open-canvas', 'canvas-1')
    dom.createRoot(document.querySelector('main')).render(react.createElement(CanvasView))
  }, { graph, tasks })
  return page
}

const paintGraph = (patch = {}) => ({
  nodes: [{
    id: 'paint-1', type: 'paintNode', position: { x: 100, y: 100 }, selected: true,
    data: {
      title: '绘画', subtitle: '使用模型生成或编辑图片', providerId: 'flow', model: 'Nano Banana 3',
      paintResolution: '2K', paintRatio: '9:16', quality: 'auto', size: '1152x2048', ratioLabel: '9:16',
      n: 2, extraPrompt: 'test', resultDisplayWidth: 249,
      paintRatioW: 1, paintRatioH: 1, paintCustomWidth: 1024, paintCustomHeight: 1024,
      ...patch,
    },
  }],
  edges: [],
})

test('an existing two-result paint task splits into two canvas cards', { timeout: 30000 }, async t => {
  const task = {
    id: 'task-2', kind: 'image2image', status: 'succeeded', providerId: 'flow', model: 'Nano Banana 3',
    prompt: 'test', params: { n: 2, size: '1152x2048' }, referencePaths: [], resultPaths: ['a.jpg', 'b.jpg'],
    error: null, attempts: 1, createdAt: 1, updatedAt: 2, startedAt: 1,
  }
  const page = await setup(t, paintGraph({ lastTaskId: 'task-2' }), [task])
  await page.waitForFunction(() => document.querySelectorAll('.react-flow__node').length === 2)
  const result = await page.evaluate(() => [...document.querySelectorAll('.react-flow__node')].map(node => ({
    id: node.getAttribute('data-id'),
    result: node.querySelector('[data-paint-result]')?.getAttribute('data-paint-result'),
    pager: node.querySelectorAll('.paint-result-pages button').length,
  })))
  assert.deepEqual(result.map(item => item.result).sort(), ['a.jpg', 'b.jpg'])
  const source = result.find(item => item.id === 'paint-1')
  const child = result.find(item => item.id === 'split-task-2-1')
  assert.equal(source.result, 'a.jpg')
  assert.equal(child.result, 'b.jpg')
  assert.equal(source.pager, 0)
})

test('submitting count 2 creates a second waiting card immediately and fills each result', { timeout: 30000 }, async t => {
  const page = await setup(t, paintGraph(), [])
  await page.waitForSelector('.composer-go-btn')
  await page.locator('.composer-go-btn').click()
  await page.waitForFunction(() => document.querySelectorAll('.react-flow__node').length === 2)
  assert.equal(await page.locator('.react-flow__node[data-id="split-new-task-1"]').count(), 1)
  assert.equal(await page.locator('.react-flow__node [data-paint-progress-phase]').count() >= 2, true)
  await page.evaluate(() => {
    window.currentTasks = window.currentTasks.map(task => task.id === 'new-task' ? {
      ...task, status: 'succeeded', updatedAt: 2, startedAt: 1, resultPaths: ['c.jpg', 'd.jpg'],
    } : task)
    return import('/src/store.ts').then(({ useWorkbench }) => useWorkbench.getState().refreshTasks())
  })
  await page.waitForFunction(() => {
    const values = [...document.querySelectorAll('.react-flow__node [data-paint-result]')]
      .map(element => element.getAttribute('data-paint-result'))
    return values.includes('c.jpg') && values.includes('d.jpg')
  })
  const result = await page.evaluate(() => [...document.querySelectorAll('.react-flow__node')].map(node => ({
    id: node.getAttribute('data-id'),
    result: node.querySelector('[data-paint-result]')?.getAttribute('data-paint-result'),
  })))
  assert.equal(result.find(item => item.id === 'paint-1').result, 'c.jpg')
  assert.equal(result.find(item => item.id === 'split-new-task-1').result, 'd.jpg')
})
