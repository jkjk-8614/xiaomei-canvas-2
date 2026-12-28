import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { after, test } from 'node:test'
import { chromium } from 'playwright-core'
import { createServer } from 'vite'

const server = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
})
after(() => server.close())

const {
  RETOUCH_FIXED_RATIOS,
  RETOUCH_RATIOS,
  buildRetouchTaskParams,
  computeRetouchTaskSize,
  formatRetouchSizeHint,
  resolveRetouchRatio,
  resolveRetouchResolution,
} = await server.ssrLoadModule('/src/views/canvas/graph/retouchSizing.ts')

const { handleCanvasRequest } = await server.ssrLoadModule('/src/views/canvas/assistant/canvasMcpTools.ts')

const GEMINI_CANDIDATES = [
  ['1:1', 1],
  ['2:3', 2 / 3],
  ['3:2', 3 / 2],
  ['3:4', 3 / 4],
  ['4:3', 4 / 3],
  ['4:5', 4 / 5],
  ['5:4', 5 / 4],
  ['9:16', 9 / 16],
  ['16:9', 16 / 9],
  ['21:9', 21 / 9],
]

test('产品精修默认跟随原图与 4K，并兼容旧画布已保存的尺寸', () => {
  assert.equal(resolveRetouchRatio({}), 'match_input')
  assert.equal(resolveRetouchResolution({}), '4K')

  assert.equal(resolveRetouchRatio({ size: '2048x2048' }), 'match_input')
  assert.equal(resolveRetouchResolution({ size: '2048x2048' }), '2K')

  assert.equal(resolveRetouchRatio({ size: '1024x1024' }), 'match_input')
  assert.equal(resolveRetouchResolution({ size: '1024x1024' }), '1K')

  assert.equal(resolveRetouchRatio({ size: '1536x2048' }), '3:4')
  assert.equal(resolveRetouchResolution({ size: '1536x2048' }), '2K')

  assert.equal(resolveRetouchRatio({ retouchRatio: '1:1', retouchResolution: '2K' }), '1:1')
  assert.equal(resolveRetouchResolution({ retouchRatio: '1:1', retouchResolution: '2K' }), '2K')
})

test('跟随原图与全部固定比例在不同清晰度下均映射到准确的比例与档位', () => {
  assert.equal(computeRetouchTaskSize('match_input', '4K', { width: 750, height: 1000 }), '3072x4096')
  assert.equal(computeRetouchTaskSize('match_input', '2K', { width: 1920, height: 1080 }), '2048x1152')
  assert.equal(computeRetouchTaskSize('match_input', '1K', { width: 800, height: 1000 }), '832x1024')
  assert.equal(computeRetouchTaskSize('match_input', '4K'), '4096x4096')

  for (const ratioKey of RETOUCH_FIXED_RATIOS) {
    for (const tier of ['1K', '2K', '4K']) {
      const size = computeRetouchTaskSize(ratioKey, tier)
      const [width, height] = size.split('x').map(Number)
      assert.ok(width > 0 && height > 0, `${ratioKey} @ ${tier} 尺寸非法：${size}`)
      const longEdge = Math.max(width, height)
      const expectedTier = longEdge >= 3000 ? '4K' : longEdge >= 1600 ? '2K' : '1K'
      assert.equal(expectedTier, tier, `${ratioKey} @ ${tier} 长边档位偏移：${size}`)
      const actualRatio = width / height
      const closest = GEMINI_CANDIDATES.reduce((best, item) =>
        Math.abs(item[1] - actualRatio) < Math.abs(best[1] - actualRatio) ? item : best,
      )[0]
      assert.equal(closest, ratioKey, `${ratioKey} @ ${tier} (${size}) 映射到错误比例 ${closest}`)
    }
  }
})

test('尺寸辅助提示在未选图、单图、批量与固定比例模式下显示准确', () => {
  assert.equal(formatRetouchSizeHint('match_input', '4K', undefined, 0), '按原图比例')
  assert.equal(formatRetouchSizeHint('match_input', '4K', { width: 750, height: 1000 }, 1), '3072 × 4096')
  assert.equal(formatRetouchSizeHint('match_input', '4K', { width: 750, height: 1000 }, 3), '按各原图比例')
  assert.equal(formatRetouchSizeHint('9:16', '2K', { width: 800, height: 800 }, 1), '1152 × 2048')
})

test('任务参数仅在即梦画布模型支持对应分辨率时透传 dreaminaCanvasResolution', () => {
  const httpProvider = { id: 'api', name: '6789API', transport: 'http', baseUrl: '', hasKey: true, models: ['gemini-3-pro-image-preview'] }
  assert.deepEqual(
    buildRetouchTaskParams('3072x4096', '4K', httpProvider, 'gemini-3-pro-image-preview', { quality: 'high' }),
    { size: '3072x4096', n: 1, quality: 'high' },
  )

  const dreaminaProvider = { id: 'local', name: '即梦画布 CLI', transport: 'dreamina_canvas', baseUrl: '', hasKey: false, models: ['seedream_5.0_pro'] }
  assert.deepEqual(
    buildRetouchTaskParams('3072x4096', '4K', dreaminaProvider, 'seedream_5.0_pro'),
    { size: '3072x4096', n: 1, quality: undefined },
  )
})

test('MCP 节点配置支持产品精修比例与清晰度，并保留旧清晰度设置', () => {
  const ctx = {
    id: 'test',
    title: '画布',
    catalog: [{ kind: 'product_retouch', title: '产品精修', subtitle: '', engineType: 'specialistNode' }],
    referenceCount: () => 0,
    images: () => ['商品.png'],
    status: () => undefined,
    place: () => ({ x: 0, y: 0 }),
    graph: {
      nodes: [
        { id: 'r1', type: 'specialistNode', position: { x: 0, y: 0 }, data: { kind: 'product_retouch', size: '2048x2048' } },
      ],
      edges: [],
    },
    providers: [
      { id: 'api', name: '6789API', transport: 'http', baseUrl: '', hasKey: true, models: ['gemini-3-pro-image-preview', 'gpt-image-2'] },
    ],
    commit(graph) { ctx.graph = graph },
    confirm() { throw Error('不应执行生成') },
  }

  const update = args => handleCanvasRequest({
    requestId: 'req',
    expires: Date.now() + 5000,
    name: 'update_node',
    args: { canvasId: 'test', nodeId: 'r1', ...args },
  }, ctx)

  update({ aspectRatio: '3:4' })
  assert.equal(ctx.graph.nodes[0].data.retouchRatio, '3:4')
  assert.equal(ctx.graph.nodes[0].data.retouchResolution, '2K')
  assert.equal(ctx.graph.nodes[0].data.size, undefined)

  update({ resolution: '超清', aspectRatio: '跟随原图' })
  assert.equal(ctx.graph.nodes[0].data.retouchRatio, 'match_input')
  assert.equal(ctx.graph.nodes[0].data.retouchResolution, '4K')

  const described = handleCanvasRequest({
    requestId: 'req2',
    expires: Date.now() + 5000,
    name: 'get_canvas',
    args: { canvasId: 'test' },
  }, ctx)
  assert.equal(described.nodes[0].settings.aspectRatio, 'match_input')
  assert.equal(described.nodes[0].settings.resolution, '4K')

  assert.throws(() => update({ aspectRatio: '19:1' }), /不支持指定比例/)
  assert.ok(RETOUCH_RATIOS.includes('match_input') && RETOUCH_RATIOS.includes('3:4') && RETOUCH_RATIOS.includes('16:9'))
})

async function openRetouchCanvas(t, initialNodes) {
  const devServer = await createServer({
    cacheDir: 'node_modules/.vite-tests/canvas-retouch-ratio',
    plugins: [{
      name: 'canvas-retouch-ratio-fixture',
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
  await devServer.listen()
  t.after(() => devServer.close())

  const browser = await chromium.launch(existsSync(chromium.executablePath())
    ? { executablePath: chromium.executablePath() }
    : { channel: 'msedge' })
  t.after(() => browser.close())

  const page = await browser.newPage({ viewport: { width: 1440, height: 920 } })
  page.setDefaultTimeout(10000)
  await page.route('**/fixture.html', (route) => route.fulfill({
    contentType: 'text/html',
    body: '<html data-theme="dark"><body><main style="width:100vw;height:100vh"></main></body></html>',
  }))
  await page.goto(devServer.resolvedUrls.local[0] + 'fixture.html')
  await page.evaluate(async (nodes) => {
    await import('/src/theme.css')
    await import('/src/App.css')
    await import('/src/index.css')
    const { react, dom } = await import('/fixture.js')
    const { api } = await import('/src/api.ts')
    const { useWorkbench } = await import('/src/store.ts')
    const { CanvasView } = await import('/src/views/canvas/CanvasView.tsx')

    const sizeByPath = {
      'C:/mock/vertical-3x4.png': [750, 1000],
      'C:/mock/wide-16x9.png': [1920, 1080],
    }
    const createdInputs = []
    const createdTasks = []
    window.__createdRetouchInputs = createdInputs

    const svgDataUrl = (w, h, fill) =>
      `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="${fill}"/></svg>`)}`

    const canvas = {
      id: 'canvas-retouch-test',
      title: 'Retouch Ratio Test',
      folderId: 'folder-1',
      deletedAt: null,
      graphJson: JSON.stringify({ nodes, edges: [] }),
      createdAt: 1,
      updatedAt: 1,
    }
    api.getCanvasWorkspace = async () => ({
      folders: [{ id: 'folder-1', title: '默认项目', deletedAt: null }],
      canvases: [canvas],
    })
    api.updateCanvasGraph = async (_id, graphJson) => ({ ...canvas, graphJson })
    api.listTasks = async () => [...createdTasks]
    api.canvasImageSize = async (path) => sizeByPath[path] ?? [1000, 1000]
    api.readCanvasImagePreview = async (path) => {
      const [width, height] = sizeByPath[path] ?? [1000, 1000]
      return {
        dataUrl: svgDataUrl(width, height, path.includes('wide') ? '#2c4a6b' : '#4a3558'),
        width,
        height,
        fileSize: 1024,
      }
    }
    api.readImageDataUrl = async (path) => {
      const [width, height] = sizeByPath[path] ?? [1000, 1000]
      return svgDataUrl(width, height, '#4a3558')
    }
    api.createTask = async (input) => {
      createdInputs.push(input)
      const task = {
        id: `task-${createdInputs.length}`,
        kind: input.kind,
        providerId: input.providerId,
        model: input.model,
        prompt: input.prompt,
        referencePaths: input.referencePaths ?? [],
        params: input.params ?? {},
        status: 'succeeded',
        resultPaths: ['C:/mock/vertical-3x4.png'],
        createdAt: Date.now(),
        updatedAt: Date.now(),
      }
      createdTasks.push(task)
      return task
    }

    useWorkbench.setState({
      tab: 'canvas',
      providers: [
        {
          id: 'preset-6789api',
          name: '6789API',
          transport: 'http',
          baseUrl: 'https://example.test',
          hasKey: true,
          models: ['gemini-3-pro-image-preview'],
          modelKinds: { 'gemini-3-pro-image-preview': 'image' },
        },
      ],
      tasks: [],
      tasksById: {},
      prompts: [],
    })
    localStorage.setItem('xiaomei-open-canvas', 'canvas-retouch-test')
    dom.createRoot(document.querySelector('main')).render(react.createElement(CanvasView))
  }, initialNodes)

  await page.locator('.canvas-kind-product_retouch').waitFor()
  return page
}

test('产品精修节点 UI 默认跟随原图比例，支持手动切换比例并在单图与批量提交时传递对应尺寸', async t => {
  const page = await openRetouchCanvas(t, [
    {
      id: 'retouch-1',
      type: 'specialistNode',
      position: { x: 420, y: 60 },
      data: {
        kind: 'product_retouch',
        title: '产品精修',
        subtitle: '光影材质提质 · 保留结构与文字',
        slotPaths: { image: ['C:/mock/vertical-3x4.png'] },
      },
    },
  ])

  const card = page.locator('.canvas-kind-product_retouch')
  const ratioSelect = card.getByLabel('输出比例')
  await ratioSelect.waitFor()
  assert.equal(await ratioSelect.inputValue(), 'match_input')

  // 原图加载后提示自动显示 3:4 @ 4K 对应的像素 3072 × 4096
  await page.waitForFunction(() =>
    document.querySelector('.canvas-retouch-size-hint')?.textContent === '3072 × 4096',
  )

  // 点击开始精修：应提交 3072x4096 而非 4096x4096
  await card.getByRole('button', { name: '开始精修' }).click()
  await page.waitForFunction(() => window.__createdRetouchInputs.length === 1)
  assert.equal(
    await page.evaluate(() => window.__createdRetouchInputs[0].params.size),
    '3072x4096',
  )

  // 切换清晰度到 2K 与比例到 16:9，提示应更新为 2048 × 1152，再次精修提交 2048x1152
  await card.getByRole('button', { name: '2K' }).click()
  await ratioSelect.selectOption('16:9')
  await page.waitForFunction(() =>
    document.querySelector('.canvas-retouch-size-hint')?.textContent === '2048 × 1152',
  )
  await card.getByRole('button', { name: '开始精修' }).click()
  await page.waitForFunction(() => window.__createdRetouchInputs.length === 2)
  assert.equal(
    await page.evaluate(() => window.__createdRetouchInputs[1].params.size),
    '2048x1152',
  )
})

test('批量产品精修选择跟随原图时按每张商品原图各自比例提交任务', async t => {
  const page = await openRetouchCanvas(t, [
    {
      id: 'retouch-batch',
      type: 'specialistNode',
      position: { x: 180, y: 120 },
      data: {
        kind: 'product_retouch',
        title: '产品精修',
        subtitle: '光影材质提质 · 保留结构与文字',
        retouchResolution: '2K',
        slotPaths: { image: ['C:/mock/vertical-3x4.png', 'C:/mock/wide-16x9.png'] },
      },
    },
  ])

  const card = page.locator('.canvas-kind-product_retouch')
  assert.equal(await card.locator('.canvas-retouch-size-hint').textContent(), '按各原图比例')
  await card.getByRole('button', { name: '批量精修 2 张' }).click()
  await page.waitForFunction(() => window.__createdRetouchInputs.length === 2)
  const sizes = await page.evaluate(() => window.__createdRetouchInputs.map(item => item.params.size))
  assert.deepEqual(sizes, ['1536x2048', '2048x1152'])
})
