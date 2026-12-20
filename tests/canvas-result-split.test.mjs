import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { createServer } from 'vite'

async function setup(t, graph, tasks, viewport) {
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
  await page.evaluate(async ({ graph, tasks, viewport }) => {
    const { react, dom } = await import('/fixture.js')
    const { api } = await import('/src/api.ts')
    const { useWorkbench, tasksStatePatch } = await import('/src/store.ts')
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
      ...tasksStatePatch(tasks), prompts: [],
    })
    localStorage.setItem('xiaomei-open-canvas', 'canvas-1')
    if (viewport) localStorage.setItem('xiaomei-canvas-viewport:canvas-1', JSON.stringify(viewport))
    dom.createRoot(document.querySelector('main')).render(react.createElement(CanvasView))
  }, { graph, tasks, viewport })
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

test('five sequential jobs produce one editable upload gallery and rerun in place', async t => {
  const graph = paintGraph({ n: 1 })
  graph.nodes[0].selected = false
  const uploadImages = [1, 2, 3, 4, 5].map(i => ({ path: i + '.png', label: String(i) }))
  graph.nodes.push(
    { id: 'photos', type: 'uploadNode', position: { x: -900, y: 100 }, data: { uploadImages } },
    { id: 'batch', type: 'specialistNode', position: { x: -400, y: 100 }, data: {
      kind: 'batch_gen', title: '批量生成', batchOrder: '按顺序生成',
      batchLoop: { active: true, swapImages: true, imageCount: 5, prompts: ['test'] },
    } },
  )
  graph.edges = [['photos', 'batch'], ['batch', 'paint-1']].map(([source, target]) => ({
    id: source, source, target, sourceHandle: 'image', targetHandle: 'paint-input',
  }))
  const page = await setup(t, graph, [], { x: 720, y: 30, zoom: 0.65 })
  await page.evaluate(async () => {
    await import('/src/App.css')
    await import('/src/index.css')
    const { api } = await import('/src/api.ts')
    api.createTask = async input => {
      const id = String(window.currentTasks.length + 1)
      const task = { ...input, id, status: 'succeeded', resultPaths: ['out-' + id + '.png'] }
      window.currentTasks = [task, ...window.currentTasks]
      return task
    }
  })
  await page.locator('[data-id="batch"] button.primary').click()
  const output = page.locator('.react-flow__node-uploadNode[data-id="paint-1"]')
  const gallery = output.locator('[data-upload-tile-path]')
  await gallery.nth(4).waitFor()
  const batch = page.locator('.react-flow__node[data-id="batch"]')
  assert.equal(await batch.locator('.canvas-loop-results').count(), 0)
  assert.doesNotMatch(await batch.innerText(), /已生成/)
  assert.deepEqual(await gallery.evaluateAll(items => items.map(el => el.dataset.uploadTilePath)),
    uploadImages.map(item => 'out-' + item.path))
  assert.equal(await page.locator('.react-flow__node-paintNode').count(), 0)
  await gallery.first().locator('[data-canvas-image]').click()
  const toolbar = output.locator('[aria-label="多图操作"]')
  await toolbar.waitFor()
  for (const label of ['整理', '折叠', '产品精修', '批量去背景', '下载']) {
    assert.ok((await toolbar.innerText()).includes(label))
  }
  await page.locator('[data-id="batch"] button.primary').click()
  await output.locator('[data-upload-tile-path="out-10.png"]').waitFor()
  assert.equal(await gallery.count(), 5)
})

test('reopened batch converts successful results once and keeps manual removals', async t => {
  const ids = ['a', 'b', 'c', 'd', 'e']
  const graph = paintGraph({ activeTaskIds: ids, lastTaskId: 'e', taskIds: ids })
  const tasks = ids.map(id => ({
    id, kind: 'image2image', status: id === 'e' ? 'failed' : 'succeeded',
    referencePaths: [], resultPaths: id === 'e' ? [] : [id + '.png'], params: { n: 1 },
  }))
  const page = await setup(t, graph, tasks)
  const output = page.locator('.react-flow__node-uploadNode[data-id="paint-1"]')
  await output.getByRole('button', { name: '删除 b.png', exact: true }).click()
  await page.evaluate(async () => {
    const { useWorkbench } = await import('/src/store.ts')
    useWorkbench.setState({ tasks: [...window.currentTasks] })
  })
  const tiles = output.locator('[data-upload-tile-path]')
  assert.deepEqual(await tiles.evaluateAll(items => items.map(el => el.dataset.uploadTilePath)), ['a.png', 'c.png', 'd.png'])
})

test('zoomed out image wire follows the pointer and connects on the paint header or footer', async t => {
  const graph = paintGraph()
  graph.nodes[0].selected = false
  graph.nodes.push({ id: 'photo', type: 'uploadNode', position: { x: -800, y: 100 },
    data: { path: 'photo.png', label: 'photo' } })
  const page = await setup(t, graph, [], { x: 760, y: 290, zoom: 0.42 })
  await page.evaluate(async () => { await import('/src/App.css'); await import('/src/index.css') })
  const source = page.locator('[data-id="photo"] .canvas-image-output')
  const target = page.locator('.react-flow__node[data-id="paint-1"]')
  const edge = page.locator('.canvas-stage-full .react-flow__edge-path')
  await source.waitFor()
  for (const fraction of [0.05, 0.95]) {
    const a = await source.boundingBox()
    const b = await target.boundingBox()
    const x = b.x + b.width * 0.35
    const y = b.y + b.height * fraction
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2)
    await page.mouse.down()
    await page.mouse.move(x, y, { steps: 18 })
    const preview = page.locator('.canvas-connection-preview .is-snapped')
    const tip = await preview.evaluate(path => {
      const point = path.getPointAtLength(path.getTotalLength()).matrixTransform(path.getScreenCTM())
      return { x: point.x, y: point.y }
    })
    assert.ok(Math.hypot(tip.x - x, tip.y - y) < 3)
    await page.mouse.up()
    await edge.waitFor()
    await page.keyboard.press('Control+z')
    await edge.waitFor({ state: 'detached' })
  }
})

test('connect selected sources to a card, disconnect a curve and undo', async t => {
  const graph = paintGraph()
  const paint = graph.nodes[0]
  paint.selected = false
  paint.position = { x: 480, y: 180 }
  for (const [id, y] of [['a', 0], ['b', 340]]) {
    graph.nodes.push({ id, type: 'promptNode', position: { x: 0, y }, selected: true, data: { text: id } })
  }
  const page = await setup(t, graph, [])
  await page.evaluate(async () => { await import('/src/App.css'); await import('/src/index.css') })
  const edges = page.locator('.canvas-stage-full .react-flow__edge-path')
  const drag = async (selector, target, gap = 0) => {
    const start = page.locator(selector).first()
    await start.waitFor()
    await page.waitForTimeout(400)
    const a = await start.boundingBox()
    const b = await page.locator(target).boundingBox()
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2)
    await page.mouse.down()
    await page.mouse.move(b.x + b.width / 2, gap ? b.y - gap : b.y + b.height / 2, { steps: 15 })
    if (gap) {
      await page.locator(target + '.is-multi-connect-target').waitFor()
      await page.locator('.canvas-multi-connect-path.is-snapped, .canvas-connection-preview .is-snapped').first().waitFor()
    }
    await page.mouse.up()
  }
  const card = '.react-flow__node[data-id="paint-1"]'
  await drag('.canvas-selection-add', card, 55)
  await edges.nth(1).waitFor()
  const clickLine = async () => {
    const p = await edges.first().evaluate(path => {
      const point = path.getPointAtLength(path.getTotalLength() * 0.3).matrixTransform(path.getScreenCTM())
      return { x: point.x, y: point.y }
    })
    await page.mouse.click(p.x, p.y)
  }
  await clickLine()
  await edges.nth(1).waitFor({ state: 'detached' })
  assert.equal(await edges.count(), 1)
  await page.keyboard.press('Control+z')
  await edges.nth(1).waitFor()
  await page.keyboard.press('Control+z')
  await edges.first().waitFor({ state: 'detached' })
  await page.mouse.click(100, 700)
  await drag('.react-flow__node[data-id="a"] .react-flow__handle.source', card, 55)
  await edges.first().waitFor()
  await drag(card + ' .react-flow__handle.target', '.react-flow__node[data-id="a"]')
  assert.equal(await edges.count(), 1)
  // Both prompts are within reach. Only the closer one should receive the line.
  await drag(card + ' .react-flow__handle.target', '.react-flow__node[data-id="b"]', 46)
  await edges.nth(1).waitFor()
  assert.equal(await edges.count(), 2)
  const start = await page.locator('.react-flow__node[data-id="a"] .react-flow__handle.source').first().boundingBox()
  const end = await page.locator(card).boundingBox()
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2)
  await page.mouse.down()
  await page.mouse.move(end.x + end.width / 2, end.y - 90, { steps: 15 })
  await page.mouse.up()
  await page.locator('.canvas-picker-layer').waitFor()
  assert.equal(await edges.count(), 2)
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

test('reopened split results resize as one group without changing the selected outputs', async t => {
  const task = { id: 'pair', kind: 'image2image', status: 'succeeded', params: { n: 2 },
    referencePaths: [], resultPaths: ['a.jpg', 'b.jpg'] }
  const group = { id: 'group', type: 'group', selected: true, position: { x: 200, y: 180 },
    style: { width: 272, height: 168 }, data: { groupImageEdge: 120 } }
  const results = task.resultPaths.map((_, index) => ({
    id: index ? 'split-pair-1' : 'paint-1', type: 'paintNode', parentId: group.id,
    position: { x: 12 + index * 128, y: 36 }, data: { lastTaskId: task.id, resultSplitTaskId: task.id,
      ...(index && { resultSplitFrom: 'paint-1', resultTaskIndex: index, renderResult: true }) },
  }))
  const page = await setup(t, { nodes: [group, ...results], edges: [] }, [task], { x: 0, y: 0, zoom: 1 })
  const grip = page.getByRole('button', { name: '调整分组大小' })
  const tiles = page.locator('.paint-node-card.is-in-group')
  const widths = () => tiles.evaluateAll(nodes => nodes.map(node => node.offsetWidth))
  await grip.waitFor()
  assert.deepEqual(await page.locator('.react-flow__node-group').evaluate(node => {
    const { e, f } = new DOMMatrix(getComputedStyle(node).transform)
    return { x: e, y: f }
  }), group.position)
  assert.deepEqual(await widths(), [120, 120])
  await grip.press('ArrowDown')
  assert.deepEqual(await widths(), [136, 136])
  await grip.press('ArrowUp')
  assert.deepEqual(await widths(), [120, 120])
  assert.deepEqual(await page.locator('[data-paint-result]').evaluateAll(nodes => nodes.map(n => n.dataset.paintResult)),
    task.resultPaths)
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
