import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { createServer } from 'vite'

async function setup(t, graph, tasks, viewport) {
  const server = await createServer({
    cacheDir: 'node_modules/.vite-tests/canvas-result-split',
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
    const { CanvasView } = await import('/src/views/canvas/CanvasView.tsx')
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
    api.readCanvasImagePreview = async path => {
      if (!graph.nodes.some(node => node.type === 'uploadNode' && node.data.path === path)) throw new Error('no preview')
      return { dataUrl: document.createElement('canvas').toDataURL(), width: 300, height: 150 }
    }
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
      if (id === '3') {
        window.finishThird = () => { window.currentTasks = [task, ...window.currentTasks.slice(1)] }
        const pending = { ...task, status: 'running', resultPaths: [] }
        window.currentTasks = [pending, ...window.currentTasks]
        return pending
      }
      window.currentTasks = [task, ...window.currentTasks]
      return task
    }
  })
  await page.locator('[data-id="batch"] button.canvas-loop-submit-btn').click()
  const output = page.locator('.react-flow__node-uploadNode[data-id="paint-1"]')
  const gallery = output.locator('[data-upload-tile-path]')
  await page.waitForFunction(() => window.currentTasks[0]?.status === 'running')
  await gallery.nth(1).waitFor()
  assert.deepEqual(await gallery.evaluateAll(items => items.map(el => el.dataset.uploadTilePath)), ['out-1.png', 'out-2.png'])
  await page.evaluate(() => window.finishThird())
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
  await page.locator('[data-id="batch"] button.canvas-loop-submit-btn').click()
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

test('a running two-image edit shows two side-by-side slots with one cancel button', async t => {
  const task = {
    id: 'pair', kind: 'image2image', status: 'running', providerId: 'flow', model: 'Nano Banana 3',
    prompt: 'edit', params: { n: 2 }, referencePaths: ['ref.jpg'], resultPaths: [],
    error: null, attempts: 1, createdAt: 1, updatedAt: 2, startedAt: 1,
  }
  const page = await setup(t, paintGraph({ lastTaskId: task.id }), [task])
  await page.evaluate(() => import('/src/index.css').then(() => true))
  const slots = page.locator('.paint-pending-images span')
  await slots.nth(1).waitFor()
  assert.deepEqual(await slots.allTextContents(), ['1', '2'])
  const [a, b] = await slots.evaluateAll(items => items.map(item => item.getBoundingClientRect().toJSON()))
  assert.ok(a.width > 80 && a.right < b.left && a.top === b.top)
  assert.equal(await page.locator('.canvas-paint-progress-cancel').count(), 1)
  await page.evaluate(async () => {
    const { useWorkbench, tasksStatePatch } = await import('/src/store.ts')
    window.currentTasks = [{ ...window.currentTasks[0], status: 'succeeded', resultPaths: ['only.jpg'] }]
    useWorkbench.setState(tasksStatePatch(window.currentTasks))
  })
  await page.locator('.paint-partial-result').getByText('已生成 1/2 张 · 部分完成', { exact: true }).waitFor()
  assert.equal(await page.locator('.paint-pending-images').count(), 0)
})

test('protect a live result, auto-save and keep showing it after task removal', async t => {
  const graph = paintGraph({ lastTaskId: 'live' })
  const page = await setup(t, graph, [])
  await page.locator('.react-flow__node').first().waitFor()
  await page.evaluate(async () => {
    const { api } = await import('/src/api.ts')
    const { useWorkbench, tasksStatePatch } = await import('/src/store.ts')
    api.updateCanvasGraph = async (id, json) => { window.saved = JSON.parse(json) }
    api.protectCanvasImages = async items => items.map(({ path }) => ({
      path: path.startsWith('vault/') ? path : 'vault/' + path,
    }))
    window.__TAURI_INTERNALS__ = {}
    useWorkbench.setState(tasksStatePatch([{
      id: 'live', kind: 'text2image', status: 'succeeded', prompt: 'full submitted prompt',
      providerId: 'flow', model: 'Nano Banana 3', params: { n: 1 }, referencePaths: [], resultPaths: ['out.png'],
      attempts: 1, createdAt: 1, updatedAt: 2, error: null,
    }]))
  })
  await page.locator('[data-paint-result="vault/out.png"]').waitFor()
  await page.waitForFunction(() => window.saved?.nodes[0].data.resultReplacements?.['out.png'] === 'vault/out.png')
  const snapshot = await page.evaluate(async () => {
    const { useWorkbench, tasksStatePatch } = await import('/src/store.ts')
    useWorkbench.setState(tasksStatePatch([]))
    return window.saved.nodes[0].data
  })
  assert.equal(snapshot.savedGeneration.prompt, 'full submitted prompt')
  assert.equal(snapshot.extraPrompt, 'test')
  await page.getByText('查看上次生成的完整提示词').click()
  await page.getByText('full submitted prompt').waitFor()
  await page.locator('[data-paint-result="vault/out.png"]').waitFor()
})

test('reopen a protected paint node without history and with an edited prompt', async t => {
  const savedGeneration = {
    id: 'saved', kind: 'text2image', status: 'succeeded', prompt: '完整提示词和上游内容',
    providerId: 'flow', model: 'Nano Banana 3', params: { n: 1 }, referencePaths: [], resultPaths: ['old.png'],
  }
  const graph = paintGraph({ lastTaskId: 'saved', savedGeneration, resultReplacements: { 'old.png': 'protected.png' } })
  const page = await setup(t, graph, [])
  await page.locator('[data-paint-result="protected.png"]').waitFor()
  await page.getByText('查看上次生成的完整提示词').click()
  await page.getByText(savedGeneration.prompt).waitFor()
  assert.equal(await page.locator('.react-flow__node').count(), 1)
})

test('reopening a two-result task shows both images on the original card', async t => {
  const task = {
    id: 'task-2', kind: 'image2image', status: 'succeeded', providerId: 'flow', model: 'Nano Banana 3',
    prompt: 'test', params: { n: 2, size: '1152x2048' }, referencePaths: [], resultPaths: ['a.jpg', 'b.jpg'],
    error: null, attempts: 1, createdAt: 1, updatedAt: 2, startedAt: 1,
  }
  const page = await setup(t, paintGraph({ lastTaskId: task.id }), [task])
  await page.locator('[data-paint-result="a.jpg"]').waitFor()
  await page.evaluate(async () => {
    const { useWorkbench } = await import('/src/store.ts')
    const url = 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="12" height="16"/>'
    useWorkbench.setState({ imageCache: { 'a.jpg': url, 'b.jpg': url } })
  })
  await page.locator('.paint-result-pages img').nth(1).waitFor()
  assert.equal(await page.locator('.react-flow__node').count(), 1)
  await page.getByRole('button', { name: '选择绘画结果 2' }).click()
  await page.locator('[data-paint-result="b.jpg"]').waitFor()
  assert.equal(await page.locator('.react-flow__node').count(), 1)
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

test('cancelling a multi-image run and retrying keeps the same card and one progress indicator', async t => {
  const page = await setup(t, paintGraph({ n: 8, model: 'gpt-image-2', providerId: 'preset-6789api', resultDisplayWidth: 128 }),
    [], { x: 380, y: 30, zoom: 0.8 })
  await page.evaluate(async () => {
    await import('/src/App.css')
    await import('/src/index.css')
    const { api } = await import('/src/api.ts')
    const create = api.createTask
    api.createTask = async input => {
      const task = await create(input)
      task.id = 'run-' + window.currentTasks.length
      return task
    }
    api.cancelTask = async id => {
      const task = { ...window.currentTasks.find(item => item.id === id), status: 'cancelled' }
      window.currentTasks = window.currentTasks.map(item => item.id === id ? task : item)
      return task
    }
  })
  const card = page.locator('.react-flow__node[data-id="paint-1"]')
  await card.locator('.composer-go-btn').click()
  await card.locator('[data-paint-progress-phase="queued"]').waitFor()
  assert.equal(await page.locator('[data-paint-progress-phase]').count(), 1)
  await card.getByRole('button', { name: '取消生图' }).click()
  await card.getByRole('button', { name: '重新生成' }).click()
  await card.locator('[data-paint-progress-phase="queued"]').waitFor()
  assert.equal(await page.locator('.react-flow__node').count(), 1)
  assert.deepEqual(await page.evaluate(() => window.currentTasks.map(task => [task.status, task.params.n])),
    [['cancelled', 8], ['queued', 8]])
  await page.evaluate(async () => {
    const { useWorkbench } = await import('/src/store.ts')
    const { api } = await import('/src/api.ts')
    api.taskActivity = async () => []
    window.currentTasks = window.currentTasks.map(task => task.id === 'run-2' ? {
      ...task, status: 'succeeded', resultPaths: Array.from({ length: 8 }, (_, i) => (i + 1) + '.png'),
    } : task)
    await useWorkbench.getState().pollActiveTasks()
  })
  await card.getByRole('button', { name: '选择绘画结果 8' }).click()
  await card.locator('[data-paint-result="8.png"]').waitFor()
  assert.equal(await card.locator('.paint-result-pages button').count(), 8)
  assert.equal(await card.locator('.paint-result-pages').evaluate(el => el.scrollWidth <= el.clientWidth), true)
  assert.equal(await page.locator('.react-flow__node').count(), 1)
})

test('canvas remains interactive with two linked references and two pending paint requests', { timeout: 30000 }, async t => {
  const graph = paintGraph({ paintResolution: '4K', paintRatio: '3:4', ratioLabel: '3:4', size: '3072x4096',
    providerId: 'preset-6789api', model: 'gpt-image-2', extraPrompt: '保留第一张图里的产品构图和完整背景，参考图二调整材质。'.repeat(12) })
  const paint = graph.nodes[0]
  paint.position = { x: 900, y: 910 }
  graph.nodes.push({ ...paint, id: 'paint-0', position: { x: 900, y: 260 }, selected: false,
    data: { ...paint.data, lastTaskId: 'earlier', taskIds: ['earlier'] } })
  for (const [id, y] of [['a', 0], ['b', 570]]) {
    graph.nodes.push({ id, type: 'uploadNode', position: { x: 0, y }, data: { path: id + '.png', label: id } })
    for (const target of ['paint-0', 'paint-1']) graph.edges.push({
      id: id + target, source: id, target, sourceHandle: 'image', targetHandle: 'paint-input', type: 'removable',
    })
  }
  const now = Math.floor(Date.now() / 1000)
  const task = { id: 'earlier', kind: 'image2image', status: 'running', providerId: 'preset-6789api', model: 'gpt-image-2',
    prompt: 'test', params: { n: 2, size: '3072x4096' }, referencePaths: ['a.png', 'b.png'], resultPaths: [],
    error: null, attempts: 1, createdAt: now - 25, updatedAt: now - 25, startedAt: now - 25 }
  const page = await setup(t, graph, [task], { x: 220, y: 40, zoom: 0.38 })
  const errors = []
  page.on('pageerror', err => errors.push(err.message))
  await page.evaluate(async () => {
    await import('/src/App.css')
    await import('/src/index.css')
    const { api } = await import('/src/api.ts')
    const { useWorkbench } = await import('/src/store.ts')
    const preview = { url: 'data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=', width: 3000, height: 4000, maxEdge: 4096 }
    api.readCanvasImagePreview = async () => preview
    useWorkbench.setState({ canvasPreviewCache: { 'a.png': preview, 'b.png': preview } })
    const history = Promise.withResolvers()
    api.listTasks = async () => {
      await history.promise
      return window.currentTasks
    }
    window.releaseHistory = () => history.resolve()
  })
  const card = page.locator('.react-flow__node[data-id="paint-1"]')
  const earlier = page.locator('.react-flow__node[data-id="paint-0"]')
  const panel = page.locator('.paint-composer')
  const progress = card.locator('[data-paint-progress-phase]')
  const paintCards = page.locator('.react-flow__node-paintNode')
  await page.locator('.composer-go-btn').click()
  await card.locator('[data-paint-progress-phase="queued"]').waitFor()
  await panel.waitFor({ state: 'hidden' })
  assert.match(await progress.innerText(), /2 张/)
  assert.equal(await paintCards.count(), 2)
  assert.equal(await page.evaluate(() => window.currentTasks.length), 2)
  assert.deepEqual(await page.evaluate(() => window.currentTasks[1].referencePaths), ['a.png', 'b.png'])
  assert.equal(await page.evaluate(() => window.currentTasks[1].params.n), 2)
  assert.equal(await page.locator('.react-flow__edge').count(), 4)

  // The history read is still pending. A click, drag or pan must not wait on it.
  await earlier.click({ position: { x: 10, y: 40 } })
  await earlier.locator('.paint-composer').waitFor()
  const clickBlank = async () => {
    const point = { x: 1080, y: 340 }
    assert.ok(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y).classList.contains('react-flow__pane'), point))
    await page.mouse.click(point.x, point.y)
  }
  await clickBlank()
  await panel.waitFor({ state: 'hidden' })
  const location = await card.boundingBox()
  await page.mouse.move(location.x + 10, location.y + 40)
  await page.mouse.down()
  await page.mouse.move(location.x + 115, location.y + 40, { steps: 10 })
  await page.mouse.up()
  assert.ok((await card.boundingBox()).x > location.x + 80)
  await card.locator('.paint-composer').waitFor()
  assert.equal(await card.locator('.composer-go-btn').isDisabled(), true)
  await clickBlank()
  await panel.waitFor({ state: 'hidden' })
  const beforePan = await card.boundingBox()
  await page.mouse.move(1090, 320)
  await page.mouse.down()
  await page.mouse.move(1170, 320, { steps: 8 })
  await page.mouse.up()
  assert.ok((await card.boundingBox()).x > beforePan.x + 60)

  await page.evaluate(() => {
    window.currentTasks[1] = { ...window.currentTasks[1], status: 'running', startedAt: Math.floor(Date.now() / 1000) }
    window.releaseHistory()
  })
  await card.locator('[data-paint-progress-phase="running"]').waitFor()
  await page.evaluate(async () => {
    window.currentTasks = window.currentTasks.map(task => task.id === 'new-task' ? {
      ...task, status: 'succeeded', resultPaths: ['c.jpg', 'd.jpg'],
    } : task)
    const { useWorkbench } = await import('/src/store.ts')
    await useWorkbench.getState().refreshTasks()
  })
  await card.locator('[data-paint-result="c.jpg"]').waitFor()
  await card.getByRole('button', { name: '选择绘画结果 2' }).click()
  await card.locator('[data-paint-result="d.jpg"]').waitFor()
  assert.equal(await paintCards.count(), 2)
  assert.equal(await page.locator('.react-flow__edge').count(), 4)
  await card.locator('[data-paint-result]').click()
  await panel.waitFor()
  await clickBlank()
  await panel.waitFor({ state: 'hidden' })
  assert.deepEqual(errors, [])
})

test('一键套图和批量执行可独立创建，卡片不再切换模式', async t => {
  const page = await setup(t, { nodes: [], edges: [] }, [], { x: 0, y: 0, zoom: 0.6 })
  await page.evaluate(async () => {
    await import('/src/App.css')
    await import('/src/index.css')
  })
  for (const [category, title, kind, x] of [
    ['图片节点', '一键套图', 'batch_gen', 200],
    ['控制节点', '批量执行', 'batch_loop', 990],
  ]) {
    await page.locator('.react-flow__pane').dblclick({ position: { x, y: 300 } })
    const categoryBtn = page.locator('.node-picker-category').filter({ hasText: category })
    await categoryBtn.waitFor()
    await categoryBtn.hover()
    const submenu = page.locator('.node-picker-submenu')
    await submenu.waitFor()
    const catalog = submenu.locator('.catalog-card strong')
    await catalog.first().waitFor()
    assert.equal(await catalog.getByText('批量生成', { exact: true }).count(), 0)
    await catalog.getByText(title, { exact: true }).click()
    const card = page.locator('.canvas-kind-' + kind)
    await card.getByText(title, { exact: true }).waitFor()
    assert.doesNotMatch(await card.innerText(), /简洁模式|^循环$/m)
  }
  assert.equal(await page.locator('.canvas-kind-batch_gen').count(), 1)
  assert.equal(await page.locator('.canvas-kind-batch_loop .canvas-batch-loop').count(), 1)
})

test('image group drops use the pointer cell even with an off-center grab at reduced zoom', async t => {
  const group = { id: 'group', type: 'group', position: { x: 200, y: 180 }, data: { groupImageEdge: 120 } }
  const images = Array.from({ length: 8 }, (_, i) => ({
    id: 'img-' + i, type: 'uploadNode', parentId: group.id,
    position: { x: 12 + i % 3 * 128, y: 36 + Math.floor(i / 3) * 128 },
    data: { path: i + '.jpg', label: i + '.jpg' },
  }))
  const graph = paintGraph({ providerId: 'preset-6789api', model: 'gpt-image-2', n: 1 })
  graph.nodes[0].position = { x: 800, y: 120 }
  graph.nodes.push(group, ...images)
  graph.edges.push({ id: 'refs', source: group.id, target: 'paint-1', sourceHandle: 'image', targetHandle: 'paint-input', type: 'removable' })
  const page = await setup(t, graph, [], { x: 50, y: 30, zoom: 0.75 })
  await page.evaluate(async () => { await import('/src/App.css'); await import('/src/index.css') })
  const tile = i => page.locator('.react-flow__node[data-id="img-' + i + '"]')
  await tile(4).locator('.upload-preview-img').waitFor()
  const drag = async (from, to) => {
    const a = await tile(from).boundingBox()
    const b = await tile(to).boundingBox()
    await page.mouse.move(a.x + a.width * 0.15, a.y + a.height * 0.5)
    await page.mouse.down()
    await page.mouse.move(b.x + b.width * 0.65, b.y + b.height * 0.6, { steps: 12 })
    await page.mouse.up()
    await page.waitForFunction(({ id, x, y }) => {
      const box = document.querySelector('[data-id="' + id + '"]').getBoundingClientRect()
      return Math.abs(box.x - x) < 1 && Math.abs(box.y - y) < 1
    }, { id: 'img-' + from, x: b.x, y: b.y })
  }
  await drag(4, 3)
  await drag(4, 7)
  await page.keyboard.press('Control+z')
  await page.waitForFunction(() => document.querySelector('[data-id="img-4"]').getBoundingClientRect().x <
    document.querySelector('[data-id="img-3"]').getBoundingClientRect().x)
  await page.locator('.react-flow__node-paintNode').click()
  await page.locator('.composer-go-btn').click()
  await page.waitForFunction(() => window.currentTasks.length > 0)
  assert.deepEqual(await page.evaluate(() => window.currentTasks[0].referencePaths),
    [0, 1, 2, 4, 3, 5, 6, 7].map(i => i + '.jpg'))
})
