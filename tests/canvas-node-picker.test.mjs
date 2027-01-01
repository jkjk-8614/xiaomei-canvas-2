import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { createServer } from 'vite'

async function setup(t, viewport = { width: 1400, height: 900 }, graph = { nodes: [], edges: [] }) {
  const server = await createServer({
    cacheDir: 'node_modules/.vite-tests/canvas-node-picker',
    plugins: [{
      name: 'canvas-node-picker-fixture',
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
    ? { executablePath: chromium.executablePath() }
    : { channel: 'msedge' })
  t.after(() => browser.close())

  const page = await browser.newPage({ viewport })
  page.setDefaultTimeout(8000)
  await page.route('**/fixture.html', (route) => route.fulfill({
    contentType: 'text/html',
    body: '<html data-theme="pink" data-accent="pink"><body><main style="width:100vw;height:100vh"></main></body></html>',
  }))
  await page.goto(server.resolvedUrls.local[0] + 'fixture.html')
  await page.evaluate(async graph => {
    await import('/src/theme.css')
    await import('/src/App.css')
    await import('/src/index.css')
    const { react, dom } = await import('/fixture.js')
    const { api } = await import('/src/api.ts')
    const { useWorkbench } = await import('/src/store.ts')
    const { CanvasView } = await import('/src/views/canvas/CanvasView.tsx')
    const canvas = {
      id: 'canvas-picker-test',
      title: 'Picker Test',
      folderId: 'folder-1',
      deletedAt: null,
      graphJson: JSON.stringify(graph),
      createdAt: 1,
      updatedAt: 1,
    }
    api.getCanvasWorkspace = async () => ({
      folders: [{ id: 'folder-1', title: '默认项目', deletedAt: null }],
      canvases: [canvas],
    })
    api.updateCanvasGraph = async (_id, graphJson) => ({ ...canvas, graphJson })
    api.listTasks = async () => []
    api.readCanvasImagePreview = async () => { throw new Error('no preview') }
    api.readImageDataUrl = async () => { throw new Error('no image') }
    api.canvasImageSize = async () => [0, 0]
    useWorkbench.setState({
      tab: 'canvas',
      providers: [
        {
          id: 'preset-6789api',
          name: '6789API',
          transport: 'http',
          baseUrl: 'https://example.test',
          hasKey: true,
          models: ['gpt-image-2'],
          modelKinds: { 'gpt-image-2': 'image' },
        },
      ],
      tasks: [],
      tasksById: {},
      prompts: [],
    })
    localStorage.setItem('xiaomei-open-canvas', 'canvas-picker-test')
    dom.createRoot(document.querySelector('main')).render(react.createElement(CanvasView))
  }, graph)
  await page.locator('.react-flow__pane').waitFor()
  return page
}

test('智能对话经分镜表向视频传递全部和单镜脚本及参考图', async t => {
  const page = await setup(t, undefined, { nodes: [
    { id: 'chat', type: 'chatNode', position: { x: -1800, y: 0 },
      data: { title: '智能对话', downstreamMode: 'text_and_image', referencePaths: ['a.png', 'b.jpg'] } },
    { id: 'table', type: 'specialistNode', position: { x: -1300, y: 0 },
      data: { kind: 'multi_table', title: '分镜表', table: { shotRows: true,
        columns: ['镜号', '画面内容', '时长'], rows: [['1', '晨光', '5'], ['2', '夜色', '5']] } } },
    ...['all', 'one'].map((id, i) => ({ id, type: 'specialistNode', position: { x: i * 450, y: 0 },
      data: { kind: 'video', title: '视频', imageModel: { providerId: 'preset-6789api', model: 'Happywan' } } })),
  ], edges: [
    { id: 'input', source: 'chat', sourceHandle: 'mixed', target: 'table', targetHandle: 'table' },
    { id: 'out', source: 'table', sourceHandle: 'prompt', target: 'all', targetHandle: 'video-input' },
    { id: 'shot', source: 'table', sourceHandle: 'prompt:shot:1', target: 'one', targetHandle: 'video-input' },
  ] })
  page.setDefaultTimeout(5000)
  await page.evaluate(async () => {
    const { useWorkbench } = await import('/src/store.ts')
    useWorkbench.setState({ providers: [{ ...useWorkbench.getState().providers[0],
      models: ['Happywan'], modelKinds: { Happywan: 'video' } }] })
  })
  for (const id of ['all', 'one']) {
    await page.locator(`.react-flow__node[data-id="${id}"]`).click({ position: { x: 30, y: 15 } })
    const refs = page.locator('.canvas-video-reference.is-linked .canvas-video-reference-name')
    await refs.first().waitFor()
    assert.deepEqual(await refs.allTextContents(), ['a.png', 'b.jpg'])
    const dock = await page.locator('.paint-upstream pre').textContent()
    assert.match(dock, /夜色/)
    assert.equal(dock.includes('晨光'), id === 'all')
  }
  await page.getByRole('button', { name: 'T 仅文本' }).click()
  await page.locator('.react-flow__node[data-id="all"]').click({ position: { x: 30, y: 15 } })
  await page.locator('.canvas-video-dock-head').waitFor()
  assert.equal(await page.locator('.canvas-video-reference').count(), 0)
  assert.match(await page.locator('.paint-upstream pre').textContent(), /晨光/)
})

test('分镜表滚动后输出按钮跟随固定表头和可见行', async t => {
  const page = await setup(t, undefined, { nodes: [{
    id: 'table', type: 'specialistNode', position: { x: 0, y: 0 },
    data: { kind: 'multi_table', title: '分镜表', table: {
      shotRows: true, columns: ['镜号', '画面内容', '时长'],
      rows: Array.from({ length: 60 }, (_, i) => [String(i + 1), '窗外的风景', '5']),
    } },
  }], edges: [] })
  const card = page.locator('.canvas-kind-multi_table')
  const slots = card.locator('.canvas-mt-rail-slot')
  await slots.last().waitFor({ state: 'attached' })
  for (const fraction of [1, 0.5, 0]) {
    await card.locator('.canvas-mt-scroll').evaluate((el, fraction) => {
      el.scrollTop = (el.scrollHeight - el.clientHeight) * fraction
    }, fraction)
    await card.locator('.canvas-mt-rail-slot.is-clipped').first().waitFor({ state: 'attached' })
    await page.waitForFunction(fraction => {
      const slots = document.querySelectorAll('.canvas-mt-rail-slot')
      const hidden = i => slots[i].classList.contains('is-clipped')
      return hidden(0) === (fraction > 0) && hidden(slots.length - 1) === (fraction < 1)
    }, fraction)
    const aligned = await card.evaluate(el => {
      const rect = selector => el.querySelector(selector).getBoundingClientRect()
      const center = box => box.top + box.height / 2
      const head = rect('thead th')
      const bottom = rect('.canvas-mt-scroll').bottom
      const visible = [...el.querySelectorAll('.canvas-mt-rail-slot:not(.is-clipped)')]
      return Math.abs(center(rect('.canvas-mt-rail-all')) - center(head)) < 3 &&
        visible.length > 0 && visible.every(slot => {
          const y = center(slot.getBoundingClientRect())
          return y >= head.bottom && y <= bottom
        })
    })
    assert.ok(aligned)
  }
})

test('节点分类覆盖全部目录且不重复不遗漏', async t => {
  const page = await setup(t)
  const summary = await page.evaluate(async () => {
    const { NODE_CATALOG, groupNodeCatalog } = await import('/src/views/canvas/graph/nodeCatalog.tsx')
    const grouped = groupNodeCatalog(NODE_CATALOG)
    return {
      total: NODE_CATALOG.length,
      direct: grouped.directItems.map((item) => item.kind),
      groups: grouped.groups.map((g) => ({
        id: g.category.id,
        title: g.category.title,
        kinds: g.items.map((item) => item.kind),
      })),
    }
  })

  const flattened = [...summary.direct, ...summary.groups.flatMap((g) => g.kinds)]
  assert.equal(flattened.length, summary.total)
  assert.equal(new Set(flattened).size, summary.total)

  const imageGroup = summary.groups.find((g) => g.id === 'image')
  const videoGroup = summary.groups.find((g) => g.id === 'video')
  assert.ok(imageGroup && imageGroup.title === '图片节点')
  assert.ok(videoGroup && videoGroup.title === '视频节点')
  assert.ok(imageGroup.kinds.includes('paint'))
  assert.ok(imageGroup.kinds.includes('product_retouch'))
  assert.ok(imageGroup.kinds.includes('ai_render'))
  assert.ok(videoGroup.kinds.includes('smart_storyboard'))
  assert.ok(!imageGroup.kinds.includes('smart_storyboard'))
  assert.ok(!flattened.includes('shot_manager'))
  assert.ok(videoGroup.kinds.includes('video'))
  assert.ok(videoGroup.kinds.includes('video_inference'))
  assert.ok(videoGroup.kinds.includes('video_timeline'))
  assert.ok(videoGroup.kinds.includes('long_remix'))
})

test('全部节点与一级分类拥有唯一无重复的 SVG 图标和双主题配色', async t => {
  const page = await setup(t)
  const report = await page.evaluate(async () => {
    const { react, dom } = await import('/fixture.js')
    const {
      NODE_CATALOG,
      NODE_CATALOG_CATEGORIES,
      renderCatalogIcon,
      renderCategoryIcon,
    } = await import('/src/views/canvas/graph/nodeCatalog.tsx')

    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = dom.createRoot(host)
    const renderSvgMarkup = async (element) => {
      root.render(element)
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      return host.innerHTML.replace(/\s+/g, ' ').trim()
    }

    const nodeIcons = []
    for (const entry of NODE_CATALOG) {
      nodeIcons.push({
        kind: entry.kind,
        title: entry.title,
        accent: entry.accent ?? '',
        svg: await renderSvgMarkup(react.createElement('span', null, renderCatalogIcon(entry.kind))),
      })
    }
    const categoryIcons = []
    for (const category of NODE_CATALOG_CATEGORIES) {
      categoryIcons.push({
        id: category.id,
        title: category.title,
        accent: category.accent ?? '',
        svg: await renderSvgMarkup(react.createElement('span', null, renderCategoryIcon(category.id))),
      })
    }
    root.unmount()
    host.remove()
    return { nodeIcons, categoryIcons }
  })

  // 全部节点都必须渲染有效的装饰性 SVG 图标与双主题着色
  const seenNodeSvg = new Map()
  for (const item of report.nodeIcons) {
    assert.match(item.svg, /^<span><svg\b.*aria-hidden="true".*<\/svg><\/span>$/, `${item.kind} 应输出 aria-hidden SVG`)
    assert.match(item.accent, /^light-dark\(/, `${item.kind} 应配置 light-dark() 语义配色`)
    assert.ok(
      !seenNodeSvg.has(item.svg),
      `节点 ${item.kind}（${item.title}）与 ${seenNodeSvg.get(item.svg)} 图标重复`,
    )
    seenNodeSvg.set(item.svg, `${item.kind}（${item.title}）`)
  }

  // 一级分类之间也必须全部唯一，且配置 light-dark() 配色
  const seenCatSvg = new Map()
  for (const cat of report.categoryIcons) {
    assert.match(cat.svg, /^<span><svg\b.*aria-hidden="true".*<\/svg><\/span>$/, `分类 ${cat.id} 应输出 aria-hidden SVG`)
    assert.match(cat.accent, /^light-dark\(/, `分类 ${cat.id} 应配置 light-dark() 语义配色`)
    assert.ok(!seenCatSvg.has(cat.svg), `分类 ${cat.id} 与 ${seenCatSvg.get(cat.svg)} 图标重复`)
    seenCatSvg.set(cat.svg, cat.id)
  }
})

test('紧凑单列分级菜单展开图片/视频二级菜单并驱动滑动高亮动效', async t => {
  const page = await setup(t)
  await page.locator('.react-flow__pane').dblclick({ position: { x: 260, y: 260 } })

  const panel = page.locator('.node-picker-panel')
  await panel.waitFor()
  const panelBox = await panel.boundingBox()
  assert.ok(panelBox && panelBox.width <= 230, `一级菜单应为紧凑单列，实际宽 ${panelBox?.width}`)

  const categories = panel.locator('.node-picker-category')
  assert.deepEqual(
    await categories.locator('.node-picker-item-label').allTextContents(),
    ['图片节点', '资产节点', '视频节点', '文本节点', '控制节点'],
  )

  const list = panel.locator('.node-picker-menu-list')
  await categories.last().hover()
  assert.equal(await list.evaluate(el => getComputedStyle(el).scrollbarWidth), 'none')
  assert.ok(await list.evaluate(el => {
    el.style.maxHeight = '100px'
    el.scrollTop = el.scrollHeight
    const scrolled = el.scrollTop > 0
    el.style.removeProperty('max-height')
    el.scrollTop = 0
    return scrolled
  }), '空间不足时分类列表仍可滚动')

  // 悬停一级菜单「图片节点」展开图片相关二级菜单
  const imageCat = categories.filter({ hasText: '图片节点' })
  await imageCat.hover()
  const submenu = page.locator('.node-picker-submenu.is-ready')
  await submenu.waitFor()
  assert.equal(await submenu.locator('.node-picker-submenu-title').textContent(), '图片节点')
  const imageLabels = await submenu.locator('.node-picker-subitem .node-picker-item-label').allTextContents()
  assert.ok(imageLabels.includes('绘画') && imageLabels.includes('产品精修') && imageLabels.includes('AI 渲染'))

  // 切换到「视频节点」，验证一级高亮滑动动效（is-animated）与视频二级菜单内容
  const videoCat = categories.filter({ hasText: '视频节点' })
  await videoCat.hover()
  await page.waitForFunction(() => (
    document.querySelector('.node-picker-submenu-title')?.textContent === '视频节点'
  ))
  const primaryHighlight = panel.locator('.node-picker-highlight')
  assert.match(await primaryHighlight.getAttribute('class') ?? '', /is-visible/)
  assert.match(await primaryHighlight.getAttribute('class') ?? '', /is-animated/)
  const videoLabels = await submenu.locator('.node-picker-subitem .node-picker-item-label').allTextContents()
  assert.ok(videoLabels.includes('视频') && videoLabels.includes('长视频复刻') && videoLabels.includes('视频时间线'))
  assert.ok(!imageLabels.includes('人物三视图与特写'))
  assert.ok(!videoLabels.includes('人物三视图与特写'))

  // 在视频二级菜单项之间移动，验证二级滑动高亮与底部说明联动
  const firstSub = submenu.locator('.node-picker-subitem').nth(0)
  const remixSub = submenu.locator('[data-node-kind="video_remix"]')
  await firstSub.hover()
  const subHighlight = submenu.locator('.node-picker-highlight')
  const y1 = await subHighlight.evaluate((el) => el.style.transform)
  await remixSub.hover()
  const y2 = await subHighlight.evaluate((el) => el.style.transform)
  assert.notEqual(y1, y2)
  assert.match(await subHighlight.getAttribute('class') ?? '', /is-animated/)
  assert.match(await submenu.locator('.node-picker-footnote').textContent() ?? '', /视频复刻/)

  // 点击已展开的一级分类项仍保持二级菜单开启，不会误收起
  await videoCat.click()
  assert.equal(await submenu.locator('.node-picker-submenu-title').textContent(), '视频节点')

  // 点击二级菜单项创建节点并关闭选择器
  await submenu.locator('.node-picker-subitem').filter({ hasText: /^视频$/ }).click()
  await panel.waitFor({ state: 'detached' })
  await page.locator('.canvas-kind-video').waitFor()
})

test('图片二级菜单从首帧起就在主菜单右侧展开', async t => {
  const page = await setup(t)
  await page.locator('.react-flow__pane').dblclick({ position: { x: 680, y: 400 } })
  const panel = page.locator('.node-picker-panel')
  await panel.waitFor()
  await page.evaluate(() => {
    window.firstSubmenuFrame = new Promise(resolve => {
      function sample() {
        const menu = document.querySelector('.node-picker-submenu.is-ready')
        if (!menu) return requestAnimationFrame(sample)
        const panel = document.querySelector('.node-picker-panel')
        resolve(menu.getBoundingClientRect().left - panel.getBoundingClientRect().right)
      }
      requestAnimationFrame(sample)
    })
  })
  await panel.locator('.node-picker-category').filter({ hasText: '图片节点' }).hover()
  await page.locator('.node-picker-submenu.is-ready').waitFor()
  const gap = await page.evaluate(() => window.firstSubmenuFrame)
  assert.ok(gap >= -8, `首帧仅允许 8px 入场偏移，实际间距 ${gap}px`)
})

test('窄视口下展开二级菜单不遮挡触发项且不溢出屏幕', async t => {
  const page = await setup(t, { width: 375, height: 740 })
  await page.locator('.react-flow__pane').dblclick({ position: { x: 40, y: 180 } })
  const panel = page.locator('.node-picker-panel')
  await panel.waitFor()
  const textCat = panel.locator('.node-picker-category').filter({ hasText: '文本节点' })
  await textCat.click()
  const submenu = page.locator('.node-picker-submenu.is-ready')
  await submenu.waitFor()
  await page.waitForFunction(() => {
    const el = document.querySelector('.node-picker-submenu.is-ready')
    return Boolean(el) && el.getAnimations().every((anim) => anim.playState === 'finished')
  })
  const triggerBox = await textCat.boundingBox()
  const subBox = await submenu.boundingBox()
  assert.ok(triggerBox && subBox)
  assert.ok(subBox.x >= 0 && subBox.x + subBox.width <= 375, `窄屏二级菜单溢出: ${JSON.stringify(subBox)}`)
  assert.ok(subBox.y >= triggerBox.y + triggerBox.height, '窄屏二级菜单不应遮挡自身触发行')
})

test('贴近右侧与底边缘打开时二级菜单仍展开在右侧且不超出视口', async t => {
  const page = await setup(t, { width: 1200, height: 760 })

  // 贴近右下区域打开：一级菜单自动预留右侧走廊，二级菜单稳稳出现在右侧且底部不裁切
  await page.locator('.react-flow__pane').dblclick({ position: { x: 1080, y: 540 } })
  const panel = page.locator('.node-picker-panel')
  await panel.waitFor()
  await panel.locator('.node-picker-category').filter({ hasText: '图片节点' }).hover()
  const submenu = page.locator('.node-picker-submenu.is-ready')
  await submenu.waitFor()
  await page.waitForFunction(() => {
    const el = document.querySelector('.node-picker-submenu.is-ready')
    return Boolean(el) && el.getAnimations().every((anim) => anim.playState === 'finished')
  })
  assert.match(await submenu.getAttribute('class') ?? '', /is-side-right/)
  const panelBox = await panel.boundingBox()
  const subBox = await submenu.boundingBox()
  assert.ok(panelBox && subBox)
  assert.ok(subBox.x >= panelBox.x + panelBox.width, '二级菜单应出现在一级菜单右侧')
  assert.ok(subBox.x + subBox.width <= 1200, `二级菜单不应溢出右边缘: ${JSON.stringify(subBox)}`)
  assert.ok(subBox.y >= 0 && subBox.y + subBox.height <= 760, `二级菜单不应溢出底边缘: ${JSON.stringify(subBox)}`)

  // 键盘导航：进入二级菜单 -> Esc 仅退回一级分类 -> 再按 Esc 关闭面板
  const imageCat = panel.locator('.node-picker-category').filter({ hasText: '图片节点' })
  await imageCat.focus()
  await page.keyboard.press('ArrowRight')
  await page.waitForFunction(() => Boolean(document.activeElement?.closest('.node-picker-submenu')))
  await page.keyboard.press('Escape')
  await submenu.waitFor({ state: 'detached' })
  assert.equal(
    await page.evaluate(() => document.activeElement?.getAttribute('data-category-id')),
    'image',
  )
  await page.keyboard.press('Escape')
  await panel.waitFor({ state: 'detached' })

  // 搜索过滤并回车快速创建节点
  await page.locator('.react-flow__pane').dblclick({ position: { x: 360, y: 260 } })
  await panel.waitFor()
  const search = panel.locator('input[type="search"]')
  await search.fill('产品精修')
  await panel.locator('[data-node-kind="product_retouch"]').waitFor()
  await search.press('Enter')
  await panel.waitFor({ state: 'detached' })
  await page.locator('.canvas-kind-product_retouch').waitFor()
})

test('资产节点提供人物和道具，生成道具必须有参考图', async t => {
  const page = await setup(t)
  await page.evaluate(async () => {
    const { api } = await import('/src/api.ts')
    api.updateCanvasGraph = async (_, json) => { window.propGraph = JSON.parse(json) }
  })
  await page.locator('.react-flow__pane').dblclick({ position: { x: 260, y: 260 } })
  await page.locator('[data-category-id="asset"]').hover()
  await page.locator('[data-node-kind="prop_asset"]').waitFor()
  assert.deepEqual(await page.locator('.node-picker-subitem .node-picker-item-label').allTextContents(),
    ['人物三视图与特写', '道具资产', '角色三视图', '角色设定图', '角色脸部三视图', '多机位九宫格', '剧情推演四宫格',
      '场景设定图', '产品设定图', '电影级光影校正', '25宫格连贯分镜', '画面推演-3秒后', '画面推演-5秒前', '720度全景图'])
  await page.locator('[data-node-kind="prop_asset"]').click()
  await page.waitForFunction(() => window.propGraph?.nodes.some(n => n.data.propAsset))
  const result = await page.evaluate(async () => {
    const { buildPaintRequest } = await import('/src/views/canvas/paint/paintRequest.ts')
    const { useWorkbench } = await import('/src/store.ts')
    const data = window.propGraph.nodes.find(n => n.data.propAsset).data
    const build = images => buildPaintRequest(data, useWorkbench.getState().providers, [], images)
    let error
    try { build([]) } catch (e) { error = e.message }
    return { error, input: build(['prop.png']) }
  })
  assert.match(result.error, /道具参考图/)
  assert.equal(result.input.kind, 'image2image')
  assert.deepEqual(result.input.referencePaths, ['prop.png'])
  assert.match(result.input.prompt, /正面、侧面、背面/)
})

test('资产预设均按参考图提交，分镜切分、时间方向与全景比例一致', async t => {
  const page = await setup(t)
  const results = await page.evaluate(async () => {
    const { assetPresets, assetPaintDefaults, assetGridSize } = await import('/src/views/canvas/paint/assetPresets.ts')
    const { buildPaintRequest } = await import('/src/views/canvas/paint/paintRequest.ts')
    const { useWorkbench } = await import('/src/store.ts')
    const providers = useWorkbench.getState().providers
    return Object.fromEntries(assetPresets.map(({ kind }) => {
      const data = { ...assetPaintDefaults(kind, providers[0]), n: 1 }
      const build = (paths, fields = data) => buildPaintRequest(fields, providers, ['蓝色调'], paths, { width: 1080, height: 1440 })
      let error
      try { build([]) } catch (e) { error = e.message }
      const linked = build(['linked.png'])
      const local = build([], { ...data, referencePaths: ['local.png'] })
      return [kind, { error, linked, local, grid: assetGridSize(data.assetKind) }]
    }))
  })
  assert.equal(Object.keys(results).length, 12)
  for (const { error, linked, local } of Object.values(results)) {
    assert.match(error, /参考图/)
    assert.equal(linked.kind, 'image2image')
    assert.deepEqual(linked.referencePaths, ['linked.png'])
    assert.deepEqual(local.referencePaths, ['local.png'])
    assert.match(linked.prompt, /^蓝色调/)
    assert.equal(linked.params.n, 1)
  }
  assert.equal(results.multi_angle_grid.grid, 3)
  assert.match(results.multi_angle_grid.linked.prompt, /3行3列/)
  assert.equal(results.multi_angle_grid.linked.params.size, '2480x3312')
  assert.equal(results.plot_quad.grid, 2)
  assert.equal(results.storyboard_25.grid, 5)
  assert.match(results.frame_after_3.linked.prompt, /3秒后/)
  assert.match(results.frame_before_5.linked.prompt, /5秒前/)
  const [w, h] = results.panorama_720.linked.params.size.split('x').map(Number)
  assert.equal(w, h * 2)
})

test('九宫格随首图变化，保留手选比例，尺寸不可读时阻止自动提交', async t => {
  const page = await setup(t)
  const result = await page.evaluate(async () => {
    const { api } = await import('/src/api.ts')
    const { useWorkbench } = await import('/src/store.ts')
    const { assetPaintDefaults } = await import('/src/views/canvas/paint/assetPresets.ts')
    const { paintRequest, buildPaintRequest } = await import('/src/views/canvas/paint/paintRequest.ts')
    const providers = useWorkbench.getState().providers
    const data = assetPaintDefaults('multi_angle_grid', providers[0])
    api.canvasImageSize = async path => ({ wide: [1920, 1080], square: [800, 800] })[path] ?? [0, 0]
    const run = async (...paths) => (await paintRequest(data, providers, [], paths)).params.size
    const wide = await run('wide', 'square')
    const square = await run('square', 'wide')
    const manual = buildPaintRequest({ ...data, paintRatio: '16:9', size: wide }, providers, [], ['square'], { width: 800, height: 800 })
    const error = await run('missing').catch(e => e.message)
    return { wide, square, manual: manual.params.size, error }
  })
  assert.equal(result.wide, '3824x2144')
  assert.equal(result.square, '4096x4096')
  assert.equal(result.manual, result.wide)
  assert.match(result.error, /无法读取参考图尺寸/)
})

test('多机位九宫格保存预设，连图生成单张并直接拆出九张', async t => {
  const picker = await setup(t)
  await picker.evaluate(async () => {
    const { api } = await import('/src/api.ts')
    api.updateCanvasGraph = async (_, json) => { window.savedGrid = JSON.parse(json) }
  })
  await picker.locator('.react-flow__pane').dblclick({ position: { x: 260, y: 260 } })
  await picker.locator('[data-category-id="asset"]').hover()
  await picker.locator('[data-node-kind="multi_angle_grid"]').click()
  await picker.waitForFunction(() => window.savedGrid?.nodes.some(n => n.data.assetKind === 'multi_angle_grid'))
  const grid = await picker.evaluate(() => window.savedGrid.nodes.find(n => n.data.assetKind === 'multi_angle_grid'))
  assert.equal(grid.data.extraPrompt, '')
  assert.equal(grid.data.paintRatio, 'match_input')
  assert.match(grid.data.renderBasePrompt, /九个机位/)
  const page = await setup(t, undefined, {
    nodes: [
      { id: 'ref', type: 'uploadNode', position: { x: 50, y: 120 }, data: { path: 'room.png' } },
      { ...grid, position: { x: 520, y: 120 }, data: { ...grid.data, renderBasePrompt: '保持参考图的角色身份，特写手势', extraPrompt: '移除人物和文字' } },
    ],
    edges: [{ id: 'link', source: 'ref', target: grid.id, sourceHandle: 'image', targetHandle: 'paint-input' }],
  })
  await page.evaluate(async () => {
    const { api } = await import('/src/api.ts')
    api.updateCanvasGraph = async (_, json) => { window.savedGrid = JSON.parse(json) }
    api.canvasImageSize = async () => [1080, 1440]
    api.createTask = async input => {
      window.submitted = input
      return window.job = { ...input, id: 'grid-task', status: 'succeeded', resultPaths: ['grid.png'] }
    }
    api.listTasks = async () => window.job ? [window.job] : []
    api.splitCanvasGrid = async (...args) => {
      const retry = Boolean(window.splitArgs)
      window.splitArgs = args
      if (!retry) return ['partial.png']
      return Array.from({ length: 9 }, (_, i) => i + '.png')
    }
  })
  const card = page.locator('.paint-node-card')
  await card.click()
  await page.getByRole('button', { name: '运行（Ctrl/Cmd + Enter）' }).click()
  await page.waitForFunction(() => window.submitted)
  const input = await page.evaluate(() => window.submitted)
  assert.deepEqual(input.referencePaths, ['room.png'])
  assert.equal(input.params.size, '2480x3312')
  assert.match(input.prompt, /每格均为竖幅/)
  assert.equal(input.params.n, 1)
  assert.match(input.prompt, /^移除人物和文字.*九个机位.*每一格.*3行3列/s)
  assert.doesNotMatch(input.prompt, /角色身份|手势|保持主体外观/)
  await card.getByText('grid.png', { exact: true }).first().click()
  const split = page.getByRole('button', { name: '拆分为九张' })
  await split.click()
  await page.getByText(/未能切出九张图片/).first().waitFor({ timeout: 5000 })
  assert.equal(await page.locator('.react-flow__node-uploadNode').count(), 1)
  await split.click()
  await page.waitForFunction(() => window.savedGrid?.nodes.length === 11)
  assert.deepEqual(await page.evaluate(() => window.splitArgs), ['grid.png', [1/3, 2/3], [1/3, 2/3], 0])
  const saved = await page.evaluate(() => window.savedGrid.nodes)
  const slices = saved.filter(n => n.type === 'uploadNode' && n.id !== 'ref')
  assert.deepEqual(slices.map(n => n.data.path), Array.from({ length: 9 }, (_, i) => i + '.png'))
  assert.ok(slices.every(n => !n.parentId && !n.data.uploadImages))
  assert.ok(saved.every(n => !n.data.gridSlices))
  const xs = [...new Set(slices.map(n => n.position.x))]
  const ys = [...new Set(slices.map(n => n.position.y))]
  assert.equal(xs.length, 3)
  assert.equal(ys.length, 3)
  slices.forEach((n, i) => assert.deepEqual(n.position, { x: xs[i % 3], y: ys[Math.floor(i / 3)] }))
})

test('旧画布的宫格裁片仍可拖出卡片创建单张独立图片', async t => {
  const gridSlices = Array.from({ length: 9 }, (_, i) => i + '.png')
  const page = await setup(t, undefined, {
    nodes: [{ id: 'slices', type: 'paintNode', position: { x: 360, y: 160 },
      data: { renderResult: true, resultDisplayWidth: 406, gridSlices, referencePaths: gridSlices } }],
    edges: [],
  })
  await page.evaluate(async () => {
    const { api } = await import('/src/api.ts')
    api.updateCanvasGraph = async (_, json) => { window.savedGrid = JSON.parse(json) }
  })
  const tiles = page.locator('.canvas-grid-slices > button')
  await tiles.nth(4).click()
  await tiles.nth(4).dragTo(tiles.nth(5))
  assert.equal(await page.locator('.react-flow__node').count(), 1)
  await tiles.nth(4).dragTo(page.locator('.react-flow__pane'), { targetPosition: { x: 1100, y: 420 } })
  await page.waitForFunction(() => window.savedGrid?.nodes.some(n => n.type === 'uploadNode'))
  const nodes = await page.evaluate(() => window.savedGrid.nodes)
  assert.equal(nodes.length, 2)
  assert.equal(nodes.find(n => n.type === 'uploadNode').data.path, '4.png')
  assert.deepEqual(nodes.find(n => n.id === 'slices').data.gridSlices, gridSlices)
})

test('人物节点的输入口与参考图和描述标题对齐', async t => {
  const page = await setup(t)
  await page.locator('.react-flow__pane').dblclick({ position: { x: 260, y: 260 } })
  await page.locator('.node-picker-category').filter({ hasText: '资产节点' }).hover()
  await page.locator('.node-picker-subitem').filter({ hasText: '人物三视图与特写' }).click()
  const card = page.locator('.canvas-kind-character_views')
  await card.waitFor()
  const resolution = card.getByRole('group', { name: '分辨率' })
  assert.equal(await resolution.locator('[aria-pressed="true"]').textContent(), '4K')
  await resolution.getByRole('button', { name: '2K' }).click()
  assert.equal(await resolution.locator('[aria-pressed="true"]').textContent(), '2K')
  const check = async () => {
    const bounds = await card.boundingBox()
    assert.equal(await card.locator('.react-flow__handle-left').count(), 2)
    for (const [id, selector] of [['image', '.canvas-image-slot strong'], ['prompt', '.character-description-label']]) {
      const label = await card.locator(selector).boundingBox()
      const port = await card.locator('[data-handleid="' + id + '"]').boundingBox()
      assert.ok(Math.abs(port.y + port.height / 2 - label.y - label.height / 2) < 1, id + ' height')
      assert.ok(Math.abs(port.x + port.width / 2 - bounds.x) < 1, id + ' left')
    }
  }
  await check()
  await page.evaluate(async () => {
    const { api } = await import('/src/api.ts')
    api.pickImageFiles = async () => ['sample.png']
  })
  await card.getByText('添加图片', { exact: true }).click()
  await card.locator('.canvas-tool-thumbs').waitFor()
  await check()
})

test('人物特写先在右侧出图，三视图随后在下方独立连线', async t => {
  const page = await setup(t, { width: 1800, height: 1200 })
  await page.locator('.react-flow__pane').dblclick({ position: { x: 340, y: 460 } })
  await page.locator('.node-picker-category').filter({ hasText: '资产节点' }).hover()
  await page.locator('[data-node-kind="character_views"]').click()
  const card = page.locator('.canvas-kind-character_views')
  await card.locator('textarea').fill('白衣侦探')
  await page.evaluate(async () => {
    const { api } = await import('/src/api.ts')
    api.readCanvasImagePreview = async path => {
      const [width, height] = path === 'portrait.png' ? [90, 160] : [160, 90]
      const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height + '"><rect width="100%" height="100%" fill="blue"/></svg>'
      return { dataUrl: 'data:image/svg+xml;base64,' + btoa(svg), width, height, fileSize: svg.length }
    }
    api.createTask = async input => {
      const portrait = input.kind === 'text2image'
      if (!portrait) await new Promise(resolve => { window.finishViews = resolve })
      const id = portrait ? 'portrait' : 'views'
      return { ...input, id, status: 'succeeded', resultPaths: [id + '.png'] }
    }
    api.updateCanvasGraph = async (id, graphJson) => {
      window.savedResult = JSON.parse(graphJson)
      return { id, graphJson }
    }
  })
  await card.locator('button.primary').click()
  const outputs = page.locator('.canvas-uploaded-image')
  await outputs.first().waitFor()
  assert.equal(await outputs.count(), 1)
  assert.equal(await card.locator('.character-outputs img, .character-outputs button').count(), 0)
  await page.waitForFunction(() => {
    const image = document.querySelector('.canvas-uploaded-image img')
    return image?.naturalHeight > 0 && window.savedResult?.edges.length === 1 && !!window.finishViews
  })
  assert.equal(await outputs.count(), 1)
  const before = await outputs.first().boundingBox()
  await page.mouse.move(before.x + 60, before.y + 80)
  await page.mouse.down()
  await page.mouse.move(before.x + 60, before.y + 120, { steps: 8 })
  await page.mouse.up()
  await page.waitForFunction(y => document.querySelector('.canvas-uploaded-image').getBoundingClientRect().y > y + 10, before.y)
  await page.evaluate(() => window.finishViews())
  await outputs.nth(1).waitFor()
  const source = await card.boundingBox()
  const portraitNode = outputs.filter({ has: page.locator('img[alt="正面特写"]') })
  const viewsNode = outputs.filter({ has: page.locator('img[alt="全身三视图"]') })
  const upper = await portraitNode.boundingBox()
  const lower = await viewsNode.boundingBox()
  assert.ok(before.x > source.x + source.width && lower.x === before.x, JSON.stringify({ before, source, upper, lower }))
  assert.ok(upper.y + upper.height < lower.y)
  assert.ok(upper.height > upper.width && lower.width > lower.height)
  await page.waitForFunction(() => window.savedResult?.edges.length === 2)
  const graph = await page.evaluate(() => window.savedResult)
  assert.deepEqual(graph.edges.map(e => [e.sourceHandle, graph.nodes.find(n => n.id === e.target).data.path]),
    [['image:portrait', 'portrait.png'], ['image:views', 'views.png']])
})

test('有参考图时并发生成，三视图先显示在下口，特写后显示在上口', async t => {
  const page = await setup(t, { width: 1800, height: 1200 })
  await page.locator('.react-flow__pane').dblclick({ position: { x: 340, y: 460 } })
  await page.locator('.node-picker-category').filter({ hasText: '资产节点' }).hover()
  await page.locator('[data-node-kind="character_views"]').click()
  const card = page.locator('.canvas-kind-character_views')
  await page.evaluate(async () => {
    const { api } = await import('/src/api.ts')
    api.pickImageFiles = async () => ['ref.png']
    api.readCanvasImagePreview = async path => {
      const [width, height] = path === 'views.png' ? [160, 90] : [90, 160]
      const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height + '"><rect width="100%" height="100%" fill="green"/></svg>'
      return { dataUrl: 'data:image/svg+xml;base64,' + btoa(svg), width, height, fileSize: svg.length }
    }
    window.requests = []
    api.createTask = async input => {
      window.requests.push(input)
      const portrait = input.params.size === '2304x4096'
      if (portrait) await new Promise(resolve => { window.finishPortrait = resolve })
      const id = portrait ? 'portrait' : 'views'
      return { ...input, id, status: 'succeeded', resultPaths: [id + '.png'] }
    }
    api.updateCanvasGraph = async (id, graphJson) => {
      window.savedResult = JSON.parse(graphJson)
      return { id, graphJson }
    }
  })
  await card.getByText('添加图片', { exact: true }).click()
  await card.locator('.canvas-tool-thumbs').waitFor()
  const toggle = card.getByRole('switch', { name: '三视图人脸抹除' })
  assert.equal(await toggle.isChecked(), false)
  await toggle.check()
  await card.locator('button.primary').click()
  const views = page.locator('.canvas-uploaded-image').filter({ has: page.locator('img[alt="全身三视图"]') })
  await views.waitFor()
  await page.waitForFunction(() => window.savedResult?.edges.length === 1)
  assert.equal(await page.evaluate(() => window.savedResult.edges[0].sourceHandle), 'image:views')
  assert.equal(await page.locator('.canvas-uploaded-image').count(), 1)
  const requests = await page.evaluate(() => window.requests)
  assert.deepEqual(requests.map(input => input.referencePaths), [['ref.png'], ['ref.png']])
  assert.ok(requests.every(input => input.params.concurrentBatch))
  assert.equal(await toggle.isDisabled(), true)
  assert.doesNotMatch(requests[0].prompt, /人脸抹除/)
  assert.match(requests[1].prompt, /人脸抹除/)
  assert.equal(await page.evaluate(() => window.savedResult.nodes.find(n => n.data.kind === 'character_views').data.eraseViewsFace), true)
  await page.evaluate(() => window.finishPortrait())
  const face = page.locator('.canvas-uploaded-image').filter({ has: page.locator('img[alt="正面特写"]') })
  await face.waitFor()
  await page.waitForFunction(() => window.savedResult?.edges.length === 2)
  const graph = await page.evaluate(() => window.savedResult)
  assert.deepEqual(graph.edges.map(e => [e.sourceHandle, graph.nodes.find(n => n.id === e.target).data.path]),
    [['image:views', 'views.png'], ['image:portrait', 'portrait.png']])
  const upper = await face.boundingBox()
  assert.ok(upper.y + upper.height < (await views.boundingBox()).y)
})

test('人物三视图节点在选中与取消选中后，左右连线两端均紧贴端口与图片边缘', async t => {
  const page = await setup(t, { width: 1800, height: 1200 })
  await page.evaluate(async () => {
    const { api } = await import('/src/api.ts')
    api.readCanvasImagePreview = async path => {
      const [width, height] = path === 'views.png' ? [160, 90] : [90, 160]
      const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height + '"><rect width="100%" height="100%" fill="#ffffff"/><rect x="8" y="8" width="' + (width - 16) + '" height="' + (height - 16) + '" fill="#1f2937"/></svg>'
      return { dataUrl: 'data:image/svg+xml;base64,' + btoa(svg), width, height, fileSize: svg.length }
    }
    api.createTask = async input => {
      const id = input.params.size === '2304x4096' ? 'portrait' : 'views'
      return { ...input, id, status: 'succeeded', resultPaths: [id + '.png'] }
    }
    api.updateCanvasGraph = async (id, graphJson) => {
      window.savedResult = JSON.parse(graphJson)
      return { id, graphJson }
    }
    const { useWorkbench } = await import('/src/store.ts')
    const canvas = {
      id: 'canvas-picker-test',
      title: 'Picker Test',
      folderId: 'folder-1',
      deletedAt: null,
      graphJson: JSON.stringify({
        nodes: [
          { id: 'ref-img', type: 'uploadNode', position: { x: 80, y: 260 }, data: { path: 'ref.png', label: '参考图' } },
          { id: 'char-1', type: 'specialistNode', position: { x: 480, y: 260 }, selected: true, data: { kind: 'character_views', title: '人物三视图与特写' } },
        ],
        edges: [
          { id: 'ref-wire', type: 'removable', source: 'ref-img', sourceHandle: 'image', target: 'char-1', targetHandle: 'image' },
        ],
      }),
      createdAt: 1,
      updatedAt: 1,
    }
    api.getCanvasWorkspace = async () => ({
      folders: [{ id: 'folder-1', title: '默认项目', deletedAt: null }],
      canvases: [canvas],
    })
    const { react, dom } = await import('/fixture.js')
    const { CanvasView } = await import('/src/views/canvas/CanvasView.tsx')
    const main = document.querySelector('main')
    main.innerHTML = ''
    useWorkbench.setState({ tab: 'canvas' })
    dom.createRoot(main).render(react.createElement(CanvasView))
  })
  const card = page.locator('.canvas-kind-character_views')
  await card.waitFor()
  await page.locator('[data-id="ref-img"] img').waitFor()
  await card.locator('button.primary').click()
  await page.locator('.canvas-uploaded-image img[alt="正面特写"]').waitFor()
  await page.locator('.canvas-uploaded-image img[alt="全身三视图"]').waitFor()
  await page.waitForFunction(() => window.savedResult?.edges.length === 3)

  async function assertWiresFlush(expectSelected) {
    const report = await page.evaluate(() => {
      const graph = window.savedResult
      const cardEl = document.querySelector('.canvas-kind-character_views')
      const cardRect = cardEl.getBoundingClientRect()
      const refCard = document.querySelector('[data-id="ref-img"] .canvas-uploaded-image').getBoundingClientRect()
      const refPort = cardEl.querySelector('[data-handleid="image"].target').getBoundingClientRect()
      const outPorts = Object.fromEntries(['image:portrait', 'image:views'].map(id => {
        const el = cardEl.querySelector(`[data-handleid="${id}"].source`)
        const rect = el.getBoundingClientRect()
        const style = getComputedStyle(el)
        const add = el.querySelector('.canvas-output-add')?.getBoundingClientRect() ?? null
        return [id, { rect: rect.toJSON(), borderColor: style.borderColor, add: add ? add.toJSON() : null }]
      }))
      const wires = graph.edges.map(edge => {
        const path = document.querySelector(`.react-flow__edge[data-id="${edge.id}"] .react-flow__edge-path`)
        const ctm = path.getScreenCTM()
        const start = path.getPointAtLength(0).matrixTransform(ctm)
        const end = path.getPointAtLength(path.getTotalLength()).matrixTransform(ctm)
        const targetCard = document.querySelector(`.react-flow__node[data-id="${edge.target}"] .canvas-uploaded-image`)?.getBoundingClientRect() ?? null
        return {
          id: edge.id, source: edge.source, sourceHandle: edge.sourceHandle, target: edge.target,
          start: { x: start.x, y: start.y }, end: { x: end.x, y: end.y },
          targetLeft: targetCard ? targetCard.left : null,
          targetMidY: targetCard ? targetCard.top + targetCard.height / 2 : null,
        }
      })
      return { cardRect: cardRect.toJSON(), refCard: refCard.toJSON(), refPort: refPort.toJSON(), outPorts, wires }
    })
    for (const id of ['image:portrait', 'image:views']) {
      const port = report.outPorts[id]
      assert.ok(Math.abs(port.rect.left + port.rect.width / 2 - report.cardRect.right) < 2, `${id} port stays on card edge`)
      assert.notEqual(port.borderColor, 'rgba(0, 0, 0, 0)', `${id} port dot stays visible`)
      if (expectSelected) {
        assert.ok(port.add, `${id} shows add button while selected`)
        assert.ok(port.add.left > port.rect.right, `${id} add button sits to the right of the port`)
      } else {
        assert.equal(port.add, null, `${id} hides add button when deselected`)
      }
      const wire = report.wires.find(w => w.sourceHandle === id)
      assert.ok(wire, `wire exists for ${id}`)
      assert.ok(Math.abs(wire.start.x - port.rect.right) < 2, `${id} wire startX gap: ${wire.start.x - port.rect.right}`)
      assert.ok(Math.abs(wire.start.y - (port.rect.top + port.rect.height / 2)) < 2, `${id} wire startY gap`)
      assert.ok(Math.abs(wire.end.x - wire.targetLeft) < 2, `${id} wire endX gap: ${wire.end.x - wire.targetLeft}`)
      assert.ok(Math.abs(wire.end.y - wire.targetMidY) < 2, `${id} wire endY gap`)
    }
    const refWire = report.wires.find(w => w.source === 'ref-img')
    assert.ok(Math.abs(refWire.start.x - report.refCard.right) < 2, `ref wire startX gap: ${refWire.start.x - report.refCard.right}`)
    assert.ok(Math.abs(refWire.end.x - report.refPort.left) < 2, `ref wire endX gap: ${refWire.end.x - report.refPort.left}`)
  }

  await assertWiresFlush(true)
  // Click blank canvas pane to deselect the character card (reproduces the reported disconnected state).
  const cardBox = await card.boundingBox()
  await page.mouse.click(cardBox.x + cardBox.width / 2, Math.max(80, cardBox.y - 40))
  await page.locator('.canvas-kind-character_views .canvas-output-add').first().waitFor({ state: 'detached' })
  await assertWiresFlush(false)
})

test('智能分镜工坊按镜头串联生图与视频，展开和时间线不重复', async t => {
  const page = await setup(t, undefined, { nodes: [
    { id: 'studio', type: 'specialistNode', position: { x: 10, y: 10 }, data: {
      kind: 'smart_storyboard', title: '智能分镜', story: { mode: 'film', executionMode: 'fast',
        modes: { film: { items: [1,2,3].map(n => ({ id: 'shot'+n, prompt: '分镜'+n, videoPrompt: '运镜'+n })) } } },
    } },
  ], edges: [] })
  page.on('pageerror', error => t.diagnostic(error.stack))
  await page.evaluate(async () => {
    const { api } = await import('/src/api.ts')
    const { useWorkbench } = await import('/src/store.ts')
    useWorkbench.setState({ providers: [...useWorkbench.getState().providers, {
      id:'local', name:'测试视频', transport:'doubao_cli', models:['video-test'], modelKinds:{ 'video-test':'video' },
    }] })
    window.submissions = []
    api.getMediaStorage = async () => null
    api.getAppPreferences = async () => ({})
    api.createTask = async input => {
      window.submissions.push(input)
      const n = input.prompt.match(/[123]/g).at(-1)
      const number = input.prompt.match(/分镜([123])/)?.[1] ?? n
      return { ...input, id: input.kind + number, status:'succeeded', resultPaths: [number+'.png'] }
    }
    api.getTask = async id => id === 'video2' && window.submissions.length <= 6
      ? { id, status:'failed', error:'模拟单镜失败', resultPaths:[] }
      : { id, status:'succeeded', resultPaths:[id+'.mp4'] }
    api.updateCanvasGraph = async (_, json) => { window.saved = JSON.parse(json); return { graphJson:json } }
  })
  const click = name => page.getByRole('button',{ name, exact:true }).first().click()
  await click('打开分镜表')
  await click('一键画图并做视频')
  assert.equal(await page.evaluate(() => window.submissions.length),0)
  await click('确认生成')
  try {
    await page.waitForFunction(() => window.submissions.filter(x => x.kind === 'video').length === 3, null, {timeout:4500})
  } catch (e) {
    t.diagnostic(await page.locator('.sb-root').innerText())
    throw e
  }
  await page.locator('.sw-panel').getByText('模拟单镜失败',{ exact:true }).waitFor()
  await click('重试失败视频')
  await click('确认生成')
  await page.getByRole('button',{ name:'重做视频', exact:true }).nth(2).waitFor()
  const tasks = await page.evaluate(() => window.submissions)
  assert.equal(tasks.length,7)
  assert.equal(tasks.at(-1).prompt,'运镜2')
  for (const task of tasks.filter(t => t.kind === 'video')) assert.deepEqual(task.referencePaths,[task.prompt.at(-1)+'.png'])
  await page.waitForFunction(() => window.saved?.nodes.length === 7)
  assert.equal(await page.locator('.react-flow__node-paintNode').count(),3)
  await click('拼成完整视频')
  await page.waitForFunction(() => window.saved?.nodes.length === 8)
  const graph = await page.evaluate(() => window.saved)
  assert.equal(graph.edges.length,10)
  const paints = graph.nodes.filter(n => n.type === 'paintNode')
  assert.equal(paints.length,3)
  for (const [index,paint] of paints.entries()) {
    const video = graph.nodes.find(n => n.data.kind === 'video' && n.data.workshopRow === paint.data.workshopRow)
    assert.ok(paint.position.x > 10 && video.position.x > paint.position.x)
    assert.equal(paint.position.y,video.position.y)
    assert.ok(!index || paints[index-1].position.y < paint.position.y)
    assert.ok(paint.data.workshopPrompt.startsWith('分镜'+(index+1)))
    assert.equal(video.data.workshopPrompt,'运镜'+(index+1))
    assert.ok(graph.edges.some(e => e.source === paint.id && e.target === video.id && e.sourceHandle === 'image'))
    assert.ok(graph.edges.some(e => e.source === 'studio' && e.target === paint.id && e.sourceHandle === 'mixed'))
    assert.ok(graph.edges.some(e => e.source === 'studio' && e.target === video.id && e.sourceHandle === 'mixed'))
  }
  assert.equal(graph.nodes.filter(n => n.data.kind === 'video').length,3)
  assert.ok(graph.edges.some(e => e.source === 'studio' && e.sourceHandle === 'mixed' && e.targetHandle === 'media'))
})

test('旧分镜管理节点保留连线与素材绑定，旧智能分镜保留镜头', async t => {
  const page = await setup(t)
  const graph = await page.evaluate(async () => {
    const { readCanvasGraph } = await import('/src/views/canvas/graph/serialization.ts')
    return readCanvasGraph(JSON.stringify({nodes:[
    {id:'a',type:'specialistNode',position:{x:0,y:0},data:{kind:'smart_storyboard',title:'智能分镜',story:{mode:'film',modes:{film:{items:[{},{},{}]}}}}},
    {id:'b',type:'specialistNode',position:{x:1,y:1},data:{kind:'shot_manager',title:'分镜出图管理',shotRatio:'9:16',shotBindings:{p:{rows:[1]}}}},
  ],edges:[{id:'e',source:'a',target:'b',sourceHandle:'image',targetHandle:'image'}]}))
  })
  assert.ok(graph.nodes.every(n => n.data.title === '智能分镜工坊' && n.data.kind === 'smart_storyboard'))
  assert.equal(graph.nodes[0].data.story.modes.film.items.length,3)
  assert.equal(graph.nodes[1].data.story.ratio,'9:16')
  assert.deepEqual(graph.nodes[1].data.shotBindings.p.rows,[1])
  assert.equal(graph.edges.length,1)
  assert.equal(graph.edges[0].sourceHandle,'mixed')
})

test('工坊导入全部分镜表，只勾选当前镜头引用的素材', async t => {
  const page = await setup(t, undefined, { nodes: [
    { id:'studio',type:'specialistNode',position:{x:0,y:0},data:{kind:'shot_manager',title:'分镜出图管理'} },
    { id:'table',type:'specialistNode',position:{x:-900,y:0},data:{kind:'multi_table',title:'分镜表',
      table:{columns:['镜号','人物参考图','生图提示词','视频提示词','时长'],rows:[
        ['1','人物甲','面向窗户','缓慢推进','5'],['2','人物乙','抬头','平移','6'],
      ]}} },
    { id:'gallery',type:'uploadNode',position:{x:-420,y:720},data:{path:'人物甲.png',
      uploadImages:['人物甲','人物乙','未使用'].map(label=>({label,path:label+'.png'}))} },
  ],edges:[
    {id:'e1',source:'table',target:'studio',sourceHandle:'prompt',targetHandle:'prompt'},
    {id:'e2',source:'gallery',target:'studio',sourceHandle:'image',targetHandle:'image'},
  ] })
  await page.getByText('已连 2 个镜头',{exact:true}).waitFor()
  assert.equal(await page.locator('.sb-modes,.sb-inputs,.sb-start-wrap').count(),0)
  await page.locator('.sw-summary .sw-summary-item').nth(1).waitFor()
  await page.evaluate(async () => {
    const { api } = await import('/src/api.ts')
    window.shotCalls = []
    api.createTask = async input => {
      window.shotCalls.push(input)
      return { id:input.prompt, status:'succeeded', resultPaths:['test.png'] }
    }
  })
  await page.getByRole('button',{name:'打开分镜表',exact:true}).click()
  await page.locator('.sw-refs').nth(1).waitFor()
  const shots = await page.locator('.sw-row:not(.sw-head)').evaluateAll(rows => rows.map(row => ({
    refs:[...row.querySelectorAll('.sw-refs input:checked')].map(box => box.parentElement.querySelector('.sw-ref-name')?.textContent),
    prompts:[...row.querySelectorAll('.sw-text-preview')].map(el => el.textContent),
  })))
  assert.deepEqual(shots,[
    {refs:['人物甲'],prompts:['面向窗户','缓慢推进']},
    {refs:['人物乙'],prompts:['抬头','平移']},
  ])
  const click = name => page.getByRole('button',{name,exact:true}).click()
  await click('只画分镜图（2）')
  await click('返回修改')
  assert.equal(await page.evaluate(() => window.shotCalls.length),0)
  await click('只画分镜图（2）')
  await click('确认生成')
  await page.waitForFunction(() => window.shotCalls.length === 2, null, {timeout:4000})
  const inputs = await page.evaluate(() => window.shotCalls)
  assert.deepEqual(inputs.find(job => job.prompt.startsWith('面向窗户')).referencePaths, ['人物甲.png'])
  assert.deepEqual(inputs.find(job => job.prompt.startsWith('抬头')).referencePaths, ['人物乙.png'])
})

test('工坊参考图直出视频只连接每镜的角色和场景，不生成图片也不引用旧成图', async t => {
  const names = ['男主','外星人','实验室','卧室']
  const page = await setup(t, undefined, { nodes:[
    { id:'studio',type:'specialistNode',position:{x:0,y:0},data:{kind:'smart_storyboard',title:'智能分镜工坊',
      story:{mode:'film',subjects:names.map((name,i)=>({id:name,name:(i<2?'人物':'场景')+' · '+name,imagePaths:[name+'.png']})),
        modes:{film:{items:[0,1].map(i=>({ id:'shot'+i,title:'镜头'+i,prompt:'静态'+i,videoPrompt:i ? '外星人走进卧室' : '男主在实验室里看着外星人',
          subjectIds:i ? [names[1],names[3]] : names.slice(0,3),imageHistory:[{path:'旧分镜.png'}] }))}}} }},
    {id:'gallery',type:'uploadNode',position:{x:-450,y:0},data:{path:'男主.png',
      uploadImages:names.map(label=>({label,path:label+'.png'}))}},
  ],edges:[{id:'in',source:'gallery',target:'studio',sourceHandle:'image',targetHandle:'image'}] })
  await page.evaluate(async () => {
    const { api } = await import('/src/api.ts')
    const { useWorkbench } = await import('/src/store.ts')
    useWorkbench.setState({providers:[
      {id:'single',name:'单图视频',transport:'doubao_cli',models:['seedance'],modelKinds:{seedance:'video'},baseUrl:''},
      {id:'flow',name:'测试视频',transport:'flow',models:[],baseUrl:''}
    ]})
    window.calls=[]
    api.getMediaStorage = async () => null
    api.getAppPreferences = async () => ({})
    api.createTask = async input => {
      window.calls.push(input)
      return {...input,id:input.prompt,status:'queued',resultPaths:[]}
    }
    api.getTask = async id => ({id,status:'succeeded',resultPaths:[id+'.mp4']})
    api.updateCanvasGraph = async (_,json) => { window.saved=JSON.parse(json); return {graphJson:json} }
  })
  const click = name => page.getByRole('button',{name,exact:true}).click()
  await click('打开分镜表')
  await click('直接用图做视频')
  const preview = page.getByRole('button',{name:'镜头0 视频提示词',exact:true})
  assert.equal(await preview.textContent(),'男主@图片1在实验室@图片3里看着外星人@图片2')
  await preview.click()
  const prompt = page.locator('textarea[aria-label="镜头0 视频提示词"]')
  assert.equal(await prompt.inputValue(),'男主在实验室里看着外星人')
  await prompt.blur()
  assert.equal(await page.getByText('一键画图并做视频',{exact:true}).count(),0)
  await click('生成 2 段视频')
  assert.equal(await page.getByRole('button',{name:'确认生成',exact:true}).isDisabled(),true)
  assert.match(await page.locator('.sw-review').innerText(),/最多支持 1 张/)
  await click('返回修改')
  await page.locator('.sw-core-bar select').first().selectOption('flow')
  await click('生成 2 段视频')
  assert.equal(await page.evaluate(()=>window.calls.length),0)
  await click('确认生成')
  await page.waitForFunction(()=>window.saved?.nodes.filter(n=>n.data.kind==='video' && n.data.resultPath).length===2)
  const {calls,saved} = await page.evaluate(()=>({calls:window.calls,saved:window.saved}))
  assert.equal(calls.length,2)
  assert.equal(saved.nodes.length,4)
  assert.equal(saved.nodes.filter(n=>n.type==='paintNode').length,0)
  for (const [i,name] of names.slice(0,2).entries()) {
    const job=calls.find(task=>task.referencePaths[0]===name+'.png')
    assert.equal(job.prompt,i ? '外星人@图片1走进卧室@图片2' : '男主@图片1在实验室@图片3里看着外星人@图片2')
    assert.equal(job.kind,'video')
    assert.deepEqual(job.referencePaths,i ? [name+'.png',names[i+2]+'.png'] : names.slice(0,3).map(n=>n+'.png'))
    const video=saved.nodes.find(n=>n.data.workshopRow==='shot'+i)
    const wires=saved.edges.filter(edge=>edge.target===video.id)
    assert.equal(wires.filter(edge=>edge.source==='studio' && edge.sourceHandle==='mixed').length,1)
    assert.deepEqual(wires.filter(edge=>edge.source==='gallery').map(e=>e.screenInputPath),job.referencePaths)
    assert.equal(video.data.workshopPrompt,job.prompt)
  }
  const first = saved.nodes.find(n=>n.data.workshopRow==='shot0')
  const node = page.getByTestId('rf__node-'+first.id)
  await node.click({position:{x:14,y:14}})
  await page.locator('[aria-label="前移 外星人.png"]').evaluate(button=>button.click())
  await page.getByRole('button',{name:'运行（Ctrl/Cmd + Enter）',exact:true}).first().click()
  await page.waitForFunction(()=>window.calls.length===3)
  const moved = await page.evaluate(()=>window.calls[2])
  assert.deepEqual(moved.referencePaths,['外星人.png','男主.png','实验室.png'])
  assert.equal(moved.prompt,'男主@图片2在实验室@图片3里看着外星人@图片1')
})

test('工坊严格保持商品原貌只识别商品，确认后仅提交场景成图首帧', async t => {
  const page = await setup(t, undefined, { nodes:[
    { id:'studio',type:'specialistNode',position:{x:0,y:0},data:{kind:'smart_storyboard',title:'智能分镜工坊',
      story:{mode:'film',subjects:['商品','场景'].map(id=>({id,name:id+' ·',imagePaths:[id+'.png']})),
        modes:{film:{items:[{id:'shot',title:'镜头1',prompt:'商品旋转',videoPrompt:'添加字幕',
          subjectIds:['商品','场景'],imageHistory:[{path:'确认图.png',confirmed:true}]}]}}} }},
  ],edges:[] })
  await page.evaluate(async () => {
    const { api } = await import('/src/api.ts')
    const { useWorkbench } = await import('/src/store.ts')
    useWorkbench.setState({providers:[
      {id:'chat',name:'测试识图',transport:'http',models:['gpt-4o'],modelKinds:{'gpt-4o':'chat'},baseUrl:'https://example.test',hasKey:true},
      {id:'flow',name:'测试视频',transport:'flow',models:[],baseUrl:''}
    ]})
    window.calls=[]
    window.scans=[]
    api.getMediaStorage = async () => null
    api.getAppPreferences = async () => ({})
    api.runCanvasChatStream = async input => { window.scans.push(input.imagePaths); return {reply:'底部蓝色格纹'} }
    api.createTask = async input => {
      window.calls.push(input)
      return {...input,id:'clip',status:'queued',resultPaths:[]}
    }
    api.getTask = async id => ({id,status:'succeeded',resultPaths:['output.mp4']})
  })
  const click = name => page.getByRole('button',{name,exact:true}).click()
  await click('打开分镜表')
  await click('严格保持商品原貌')
  await click('用已有图做视频（1）')
  await page.getByText(/请先核对并确认首帧/).waitFor()
  assert.ok(await page.getByRole('button',{name:'确认生成',exact:true}).isDisabled())
  await click('返回修改')
  await page.getByLabel('确认用此图作首帧').check()
  await click('用已有图做视频（1）')
  assert.deepEqual(await page.evaluate(()=>window.scans),[])
  await click('确认生成')
  await page.waitForFunction(()=>window.calls.length || document.querySelector('.sw-cell-error'))
  const {calls,scans} = await page.evaluate(()=>({calls:window.calls,scans:window.scans}))
  assert.deepEqual(scans,[['商品.png']])
  assert.equal(calls.length,1)
  assert.deepEqual(calls[0].referencePaths,['确认图.png'])
  assert.equal(calls[0].params.video.mode,'frames')
  assert.match(calls[0].prompt,/底部蓝色格纹/)
  assert.doesNotMatch(calls[0].prompt,/添加字幕|商品旋转/)
})


test('绘画忽略旧素材用途，保留普通 @ 文本和参考图顺序', async t => {
  const page = await setup(t, undefined, { nodes: [
    { id: 'role-paint', type: 'paintNode', position: { x: 300, y: 90 },
      data: { referencePaths: ['product.png', 'scene.png'], referenceRoles: { 'product.png': '商品正面' }, extraPrompt: '使用@商品正面', n: 1, size: '1024x1024' } },
  ], edges: [] })
  await page.evaluate(async () => {
    const { api } = await import('/src/api.ts')
    api.updateCanvasGraph = async (_, json) => { window.saved = JSON.parse(json) }
  })
  await page.locator('[data-id="role-paint"]').first().click()
  await page.getByLabel('绘画提示词', { exact: true }).waitFor()
  assert.equal(await page.locator('.xm-role-line').count(), 0)
  const input = page.getByLabel('绘画提示词', { exact: true })
  await input.fill('使用@商品正面和@场景')
  await page.waitForFunction(() => window.saved?.nodes[0]?.data.extraPrompt === '使用@商品正面和@场景')
  const task = await page.evaluate(async () => {
    const { useWorkbench } = await import('/src/store.ts')
    const { buildPaintRequest } = await import('/src/views/canvas/paint/paintRequest.ts')
    return buildPaintRequest({ ...window.saved.nodes[0].data, imageOrder: ['scene.png', 'product.png'] },
      useWorkbench.getState().providers, [], [])
  })
  assert.deepEqual(task.referencePaths, ['scene.png', 'product.png'])
  assert.equal(task.prompt, '使用@商品正面和@场景')
})

test('电商分批按用途预检全部提示词，缺图不会提前创建任务', async t => {
  const page = await setup(t)
  await page.evaluate(async () => {
    const { react, dom } = await import('/fixture.js')
    const { api } = await import('/src/api.ts')
    const { useWorkbench } = await import('/src/store.ts')
    const { EcommerceWorkbenchView } = await import('/src/views/ecommerce/EcommerceWorkbenchView.tsx')
    window.jobs = []
    api.createTask = async input => { window.jobs.push(input); return { id: 'test' } }
    useWorkbench.setState({ pickImageFiles: async () => ['front.png', 'room.png'], refreshTasks: async () => {} })
    document.querySelector('main').style.display = 'none'
    const host = document.body.appendChild(document.createElement('div'))
    host.style.height = '100vh'
    dom.createRoot(host).render(react.createElement(EcommerceWorkbenchView))
  })
  await page.locator('.ec-nav-btn').filter({ hasText: '自定分批' }).click()
  await page.locator('.ec-add-tile').first().click()
  await page.getByRole('button', { name: /素材用途/ }).click()
  await page.getByLabel('图 1 的素材用途').selectOption('商品正面')
  await page.locator('.ec-form-scroll textarea').first().fill('使用@商品正面\n参考@场景')
  await page.locator('.ec-submit-btn').click()
  await page.locator('.ec-form-footer [role=alert]').filter({ hasText: '@场景' }).waitFor()
  assert.equal(await page.evaluate(() => window.jobs.length), 0)
  await page.getByLabel('图 2 的素材用途').selectOption('场景')
  await page.locator('.ec-submit-btn').click()
  await page.waitForFunction(() => window.jobs.length === 2)
  assert.match(await page.evaluate(() => window.jobs[1].prompt), /场景（图2）/)
})
