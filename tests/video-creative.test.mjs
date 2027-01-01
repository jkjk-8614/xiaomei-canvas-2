import { splitRanges, suggestCuts, validatePlan, frameWindow } from '../src/views/canvas/video/remixPlan.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import { attachTimeline } from '../src/views/canvas/video/mediaInputs.ts'
import { dramaAssets } from '../src/views/canvas/video/dramaPlan.ts'
import { canvasFrames } from '../src/views/canvas/video/remixPlan.ts'
import { canvasPorts, canvasPortMatches } from '../src/views/canvas/graph/canvasNodePorts.ts'
import { build } from 'vite'
import { chromium } from 'playwright-core'
import { creativeDefaults, creativeInput, inferencePrompt } from '../src/views/canvas/video/videoCreative.ts'

test('视频创作的专用输入按素材类型匹配，并保留通用输入', () => {
  const inputs = creativeKind => canvasPorts({ type: 'chatNode', data: { creativeKind } }).inputs
  assert.deepEqual(inputs('video_inference'), ['video', 'chat-input'])
  assert.deepEqual(inputs('video_remix'), ['video', 'image', 'chat-input'])
  assert.ok(inputs('precise_remix').includes('video:frames'))
  assert.ok(canvasPorts({ type: 'specialistNode', data: { kind: 'drama_sell' } }).inputs.includes('image'))
  assert.ok(canvasPortMatches('video', 'video:frames'))
  assert.ok(!canvasPortMatches('image', 'video:frames'))
  assert.ok(!canvasPortMatches('video', 'image'))
  assert.ok(!canvasPortMatches('image', 'video'))
})

test('素材角色、关键帧时间和合片回传在重新展开后保持独立', () => {
  const assets = dramaAssets([], [], {}, { 'image:person': ['a'], 'image:product': ['b'], 'image:fixed': ['c'] })
  assert.deepEqual(assets.map(a => a.role), ['人物', '商品', '固定素材'])
  assert.deepEqual(canvasFrames(['a','b','c'], 12).map(f => f.at), [2,6,10])
  assert.throws(() => canvasFrames(Array(7).fill('a'), 12), /6/)
  assert.throws(() => canvasFrames(['a'], 0), /原片/)
  const expansion = id => ({ nodes: [{ id, data: { kind: 'video_timeline' } }], edges: [] })
  const old = attachTimeline([{ id: 'keep', source: 'planner', target: 'next' }], 'planner', expansion('first'))
  const next = attachTimeline(old, 'planner', expansion('second'))
  assert.deepEqual(next.map(e => e.source), ['planner','second'])
  assert.equal(next[1].targetHandle, 'video:result')
  assert.ok(!canvasPortMatches('audio', 'visual'))
  assert.ok(canvasPortMatches('image', 'visual') && canvasPortMatches('video', 'visual'))
})

test('创作参数边界及条件输入', () => {
  assert.equal(inferencePrompt('镜头分析【成片提示词】生成稿'), '生成稿')
  const s = creativeDefaults
  assert.throws(() => creativeInput('video_inference', s, [], 0), /参考视频/)
  assert.throws(() => creativeInput('product_video', s, [], 10), /参考图/)
  assert.throws(() => creativeInput('product_video', s, [], 0), /商品图/)
  assert.throws(() => creativeInput('video_remix', s, ['a'], 31), /参考图/)
  assert.doesNotMatch(creativeInput('product_video', { ...s, style: '不进行口播' }, [], 1).prompt, /语速/)
  assert.equal(creativeInput('video_remix', { ...s, strategy: '音频卡点' }, ['a'], 0).direct, true)
})

test('分段完整覆盖裁切范围，限制时长、段数、跨段帧与短尾', () => {
  for (const length of [5, 30, 30.01, 32, 59.999, 540, 599.999, 600]) {
    const cuts = suggestCuts(8, 8 + length, [12.5, 35, 37, 67, 89, 115, 120, 456])
    const ranges = validatePlan({ source: 'test', cuts, start: 8, end: 8 + length, marks: [] }, 8 + length)
    assert.ok(ranges.length >= Math.ceil(length / 30) && ranges.length <= 20)
    assert.ok(Math.abs(ranges.reduce((sum, r) => sum + r.duration, 0) - length) < .0001)
  }
  assert.throws(() => suggestCuts(0, 600.01))
  const plan = { source: 'test', cuts: [10], start: 0, end: 20, marks: [10], precise: true }
  assert.deepEqual(splitRanges(plan).map(r => r.marks), [[], [10]])
  assert.throws(() => validatePlan(plan, 20), /第 1 段/)
  assert.throws(() => validatePlan({ ...plan, cuts: [4], precise: false },20), /时长/)
  assert.throws(() => frameWindow(20,20))
  assert.deepEqual(frameWindow(10,20), [10,20])
})

async function mountCreative(t) {
  const bundle = await build({ configFile: false, logLevel: 'error', define: { 'process.env.NODE_ENV': '"production"' },
    build: { write: false, lib: { entry: 'tests/video-creative-fixture.js', name: 'creativeFixture', formats: ['iife'] } } })
  const browser = await chromium.launch({ executablePath: chromium.executablePath() })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1500, height: 900 } })
  page.setDefaultTimeout(4000)
  page.on('pageerror', e => console.error(e.message))
  await page.route('https://test.invalid/**', r => r.fulfill({ contentType: 'text/html', body: '<!doctype html><div class="canvas-stage-full"><div id="root" style="display:flex;gap:20px;align-items:start"></div></div>' }))
  await page.goto('https://test.invalid/')
  for (const item of [bundle].flat()[0].output) {
    if (item.type === 'chunk') await page.addScriptTag({ content: item.code })
    else if (item.fileName.endsWith('.css')) await page.addStyleTag({ content: item.source })
  }
  await page.locator('.vc-input-port').first().waitFor()
  return page
}

test('带货脚本缺少成功记录或生成失败后仍可删除，运行时保持只读', async t => {
  const page = await mountCreative(t)
  const card = page.locator('.video-creative').filter({ hasText: '带货脚本' })
  const script = card.getByLabel('编辑分析结果')
  for (const status of [undefined, 'failed', 'cancelled', 'succeeded']) {
    await page.evaluate(status => {
      window.patchNodeData('product_video', { outputText: '脚本内容', chatRun: status && { status } })
    }, status)
    await page.waitForFunction(el => el.value === '脚本内容', await script.elementHandle())
    assert.ok(await script.isEditable())
    await script.press('End')
    await script.press('Backspace')
    assert.equal(await script.inputValue(), '脚本内')
    await script.press('Control+a')
    await script.press('Delete')
    assert.equal(await page.evaluate(() => window.reloadGraph().nodes.find(n => n.id === 'product_video').data.outputText), '')
    await script.fill('改稿')
  }
  await page.evaluate(() => window.patchNodeData('product_video', { running: true }))
  await page.waitForFunction(el => el.readOnly, await script.elementHandle())
})

test('手动生图与下游视频同时启动时只提交一次，并把新图传给视频', async t => {
  const page = await mountCreative(t)
  const result = await page.evaluate(async () => {
    const { nodes, edges } = window.graph
    nodes.push({ id: 'paint', type: 'paintNode', data: { extraPrompt: '商品图', providerId: 'own', model: 'image-test' } },
      { id: 'video', type: 'specialistNode', data: { kind: 'video' } })
    edges.push({ id: 'link', source: 'paint', sourceHandle: 'image', target: 'video', targetHandle: 'video-input' })
    nodes.push({ id: 'second', type: 'specialistNode', data: { kind: 'video' } })
    edges.push({ ...edges.at(-1), id: 'link2', target: 'second' })
    const started = Promise.withResolvers()
    const release = Promise.withResolvers()
    const tasks = []
    window.paintApi.createTask = async input => {
      const task = { ...input, id: 'job' + tasks.length, status: 'queued', attempts: 0, resultPaths: [] }
      tasks.push(task)
      started.resolve()
      await release.promise
      return task
    }
    window.paintApi.listTasks = async () => tasks.map(task => ({ ...task, status: 'succeeded', resultPaths: ['new.png'] }))
    const manual = window.paint('paint')
    await started.promise
    const video = window.prepare('video')
    const second = window.prepare('second')
    release.resolve()
    await manual
    const inputs = await video
    return { count: tasks.length, images: inputs.connected.image, second: (await second).connected.image }
  })
  assert.deepEqual(result, { count: 1, images: ['new.png'], second: ['new.png'] })
})

test('视频等待上游生图期间断开连线，不能降级为纯文字提交', async t => {
  const page = await mountCreative(t)
  const message = await page.evaluate(async () => {
    const { nodes, edges } = window.graph
    nodes.push({ id: 'paint', type: 'paintNode', data: { extraPrompt: '商品图', providerId: 'own', model: 'image-test' } },
      { id: 'video', type: 'specialistNode', data: { kind: 'video', request: '推近' } })
    edges.push({ id: 'link', source: 'paint', sourceHandle: 'image', target: 'video', targetHandle: 'video-input' })
    window.paintApi.createTask = async input => {
      edges.pop()
      return { ...input, id: 'job', status: 'succeeded', resultPaths: ['new.png'] }
    }
    window.paintApi.listTasks = async () => []
    return window.prepare('video').then(() => 'unexpected success', error => error.message)
  })
  assert.match(message, /连线/)
})

test('读取参考图尺寸期间删除生图节点，不再提交任务', async t => {
  const page = await mountCreative(t)
  const count = await page.evaluate(async () => {
    const { nodes } = window.graph
    nodes.push({ id: 'paint', type: 'paintNode', data: { extraPrompt: '产品图', providerId: 'own',
      model: 'image-test', paintRatio: 'match_input', referencePaths: ['original.png'] } })
    const reading = Promise.withResolvers()
    const size = Promise.withResolvers()
    let submitted = 0
    window.paintApi.canvasImageSize = () => { reading.resolve(); return size.promise }
    window.paintApi.createTask = async () => { submitted++; throw Error('unexpected submit') }
    const run = window.paint('paint')
    await reading.promise
    nodes.pop()
    size.resolve([800, 800])
    await run
    return submitted
  })
  assert.equal(count, 0)
})

test('五个视频创作节点调用所选平台、改稿、重绘与分段合片连线', async t => {
  const page = await mountCreative(t)
  const ports = await page.locator('.video-creative').evaluateAll(cards => cards.slice(0, 5).map(card =>
    [...card.querySelectorAll('.vc-input-port')].map(port => {
      const box = port.getBoundingClientRect()
      const row = port.parentElement.getBoundingClientRect()
      if (Math.abs(box.x + box.width / 2 - card.getBoundingClientRect().x) > 2 ||
          Math.abs(box.y + box.height / 2 - row.y - row.height / 2) > 1) return 'misaligned'
      return port.dataset.handleid
    })))
  assert.deepEqual(ports, [['video'], ['image'], ['video', 'image'], ['video', 'image', 'video:frames', 'image:frames'], ['video', 'image']])
  const linked = await page.evaluate(() => {
    const { nodes, edges } = window.graph
    nodes.push({ id: 'source', type: 'uploadNode', data: { path: 'original.mp4' } })
    edges.push({ source: 'source', sourceHandle: 'video', target: 'precise_remix', targetHandle: 'video:frames' })
    const video = window.upstream('precise_remix').connected.video
    edges[0].id = 'frames'
    nodes.at(-1).position = { x: 0, y: 0 }
    nodes.push({ id: 'photo', type: 'uploadNode', data: { path: 'reference.png' }, position: { x: 0, y: 0 } })
    edges.push({ id: 'ref', source: 'photo', sourceHandle: 'image', target: 'video_remix', targetHandle: 'image' })
    edges.push({ id: 'legacy', source: 'source', sourceHandle: 'video', target: 'video_inference', targetHandle: 'chat-input' })
    const handles = window.reloadGraph().edges.map(edge => edge.targetHandle)
    edges.splice(-2)
    nodes.pop()
    edges.pop()
    nodes.pop()
    return { video, handles }
  })
  assert.deepEqual(linked, { video: ['original.mp4'], handles: ['video:frames', 'image', 'chat-input'] })
  for (const [i, run] of ['开始推理', '生成带货脚本', '分析复刻提示词'].entries()) {
    const card = page.locator('.video-creative').nth(i)
    await card.getByText(i === 1 ? '本地图片' : '选择视频').click()
    if (i === 2) await card.getByLabel('分析方式').selectOption('direct')
    await card.getByText(run).click()
    await page.waitForFunction(i => window.graph.nodes[i].data.chatRun?.status === 'succeeded', i)
    await card.getByLabel('编辑分析结果').fill('审定稿')
    await card.getByText('连接视频节点').click()
    const inputs = await page.evaluate(async () => {
      const target = window.graph.nodes.at(-1)
      await window.ensure(target.id)
      return window.upstream(target.id)
    })
    assert.deepEqual(inputs.promptParts, ['审定稿'])
    if (i === 1) assert.deepEqual(inputs.connected.image, ['product.png'])
    if (i === 2) assert.deepEqual(inputs.connected.video, ['demo.mp4'])
  }
  if (process.env.CREATIVE_PREVIEW) await page.screenshot({ path: process.env.CREATIVE_PREVIEW })
  const requests = await page.evaluate(() => window.requests)
  assert.equal(requests.length, 3)
  assert.ok(requests.every(r => r.providerId === 'own' && r.model === 'vision-test'))
  assert.deepEqual(requests[0].imagePaths, ['sheet.jpg'])
  assert.deepEqual(requests[1].imagePaths, ['product.png'])
  assert.equal(requests[2].videoPath, 'demo.mp4')
  await page.getByLabel('创作要求').nth(2).fill('换成户外场景')
  await page.evaluate(() => window.ensure(window.graph.nodes.at(-1).id))
  assert.equal(await page.evaluate(() => window.requests.length), 4)
  const precise = page.locator('.video-creative').nth(3)
  await precise.getByText('选择视频').click()
  await precise.getByText('添加当前帧').click()
  await precise.locator('summary').click()
  await precise.getByText('重绘本帧').click()
  await precise.getByText('使用重绘图').waitFor()
  assert.deepEqual(await page.evaluate(() => [window.editTask.providerId, window.editTask.model]), ['own', 'image-test'])
  await precise.getByLabel('视频参考方式').selectOption({label: '仅关键帧'})
  await precise.getByText('分析复刻提示词').click()
  await page.waitForFunction(() => window.graph.nodes[3].data.chatRun?.status === 'succeeded')
  await precise.getByText('连接视频节点').click()
  const result = await page.evaluate(() => window.upstream(window.graph.nodes.at(-1).id))
  assert.deepEqual(result.connected.image, ['edit.png'])
  assert.equal(result.connected.video, undefined)
  const long = page.locator('.video-creative').nth(4)
  await long.getByText('选择长视频').click()
  await long.getByLabel('复刻模式').selectOption('precise')
  await long.getByText('检测并分段').click()
  await long.getByText('展开 2 段并连接时间线').click()
  await long.getByRole('alert').getByText(/请选择/).waitFor()
  await long.getByText('空段补中间帧').click()
  await long.getByText('展开 2 段并连接时间线').click()
  await page.waitForFunction(() => window.graph.nodes.at(-1).data.kind === 'video_timeline')
  const parts = await page.evaluate(() => window.graph.nodes.slice(-5).map(n => n.data))
  assert.equal(parts[0].creative.frames[0].at, 10)
  assert.equal(parts[2].creative.frames[0].at, 12.5)
  assert.equal(parts[4].plannedClips.length, 2)
  assert.equal(await page.evaluate(() => window.requests.length), 5)
  const order = await page.evaluate(() => {
    const nodes = window.graph.nodes.slice(-5)
    nodes[3].data.resultPath = 'second.mp4'
    nodes[1].data.resultPath = 'first.mp4'
    return window.upstream(nodes[4].id).connected.visual
  })
  assert.deepEqual(order, ['first.mp4', 'second.mp4'])
  await precise.getByLabel('视频参考方式').selectOption({label: '深度视频'})
  await precise.getByLabel('采样帧率').selectOption('4')
  await precise.getByText('分析复刻提示词').click()
  await page.waitForFunction(() => window.graph.nodes[3].data.creative.depth && window.graph.nodes[3].data.chatRun.status === 'succeeded')
  assert.equal(await page.evaluate(() => window.media[0].fps), 4)
  await precise.getByText('连接视频节点').click()
  assert.deepEqual(await page.evaluate(() => window.upstream(window.graph.nodes.at(-1).id).connected.video), ['depthLocal.mp4'])
  const dub = page.locator('.video-creative').nth(5)
  await dub.getByText('选择原片').click()
  await dub.getByLabel('API 平台').first().selectOption('own')
  const voices = dub.getByLabel('配音模型', { exact: true })
  assert.deepEqual(await voices.locator('option').evaluateAll(os => os.map(o => o.value)), ['', 'gpt-4o-mini-tts', 'tts-1'])
  await voices.selectOption('gpt-4o-mini-tts')
  await dub.getByLabel('音色', { exact: true }).selectOption('coral')
  await voices.selectOption('tts-1')
  assert.equal(await dub.getByLabel('音色', { exact: true }).inputValue(), 'alloy')
  assert.equal(await dub.getByPlaceholder('可选语气指令').count(), 0)
  await dub.getByPlaceholder('输入台词', { exact: false }).fill('第一句')
  await dub.getByText('生成配音视频').click()
  await page.waitForFunction(() => window.graph.nodes[5].data.resultPath === 'speech.mp4')
  assert.equal(await page.evaluate(() => window.media[1].model), 'tts-1')
  const count = await page.evaluate(async () => {
    window.graph.nodes.push({ id: 'sink', type: 'specialistNode', data: { kind: 'video_timeline' } })
    window.graph.edges.push({ source: 'dub', target: 'sink', sourceHandle: 'video', targetHandle: 'media' })
    await window.ensure('sink')
    window.graph.nodes[5].data.dub.text = '新台词'
    await window.ensure('sink')
    return window.media.map(m => m.text || m.operation)
  })
  assert.deepEqual(count, ['depthLocal', '第一句', '新台词'])
  const routes = await page.evaluate(async () => {
    const { nodes, edges } = window.graph
    const add = (id, data, type = 'specialistNode') => nodes.push({ id, type, data, position: { x: 1, y: 1 } })
    const connect = (source, target, sourceHandle, targetHandle) =>
      edges.push({ id: crypto.randomUUID(), source, target, sourceHandle, targetHandle })
    const gallery = { uploadImages: ['a.png', 'b.png', 'x.wav', 'x.mp4'].map(path => ({ path, label: path })) }
    add('gallery', gallery, 'uploadNode')
    const audio = window.selectable(nodes.at(-1), 'audio')
    add('precision', { creativeKind: 'precise_remix', creative: { source: 'local.mp4' } }, 'chatNode')
    connect('gallery', 'precision', 'image', 'image:frames')
    connect('gallery', 'precision', 'video', 'video:depth')
    const precise = window.upstream('precision')
    connect('gallery', 'precision', 'video', 'video')
    const wired = window.upstream('precision').connected.video
    edges.pop()
    const restored = window.upstream('precision').connected.video
    add('drama', { kind: 'drama_sell' })
    connect('gallery', 'drama', 'image', 'image:product')
    const products = window.upstream('drama').connected['image:product']
    add('render', { kind: 'video', request: '镜头一' })
    add('edit', { kind: 'video_timeline' })
    add('output', { kind: 'video_dub' })
    connect('render', 'edit', 'video', 'visual')
    connect('gallery', 'edit', 'audio', 'audio')
    connect('edit', 'output', 'video', 'video')
    const runs = []
    for (const id of ['render', 'edit']) window.runners.set(id, async job => {
      runs.push(id)
      const node = job.read()
      const connected = window.upstream(id).connected
      await new Promise(resolve => setTimeout(resolve, 5))
      node.data = { ...node.data, resultPath: id + runs.length + '.mp4', mediaSignature: window.signature(node.data, '', connected) }
    })
    await Promise.all([window.ensure('output'), window.ensure('output')])
    await window.ensure('output')
    nodes.find(n => n.id === 'render').data.request = '镜头二'
    await window.ensure('output')
    const edited = window.upstream('output').connected.video
    window.runners.set('render', async () => { throw Error('mock failure') })
    nodes.find(n => n.id === 'render').data.request = '镜头三'
    let failed = false
    try { await window.ensure('output') } catch (e) { failed = e.message === 'mock failure' }
    const render = nodes.find(n => n.id === 'render')
    render.data.videoTask = { id: 'pending' }
    render.data.videoStatus = 'RUNNING'
    render.data.mediaSignature = window.signature(render.data, '', window.upstream('render').connected)
    const waiting = Promise.allSettled([window.ensure('output'), window.ensure('output')])
    setTimeout(() => {
      render.data.request = '镜头四'
      render.data.videoStatus = 'SUCCEEDED'
    }, 80)
    for (const result of await waiting) {
      if (result.status !== 'rejected' || !result.reason.message.includes('上游视频输入已变化')) {
        throw Error('未拦截等待期间变更的成片')
      }
    }
    return { audio, frames: precise.connected['image:frames'], refs: precise.imagePaths, depth: precise.connected['video:depth'],
      wired, restored, products, runs, edited, failed }
  })
  assert.deepEqual(routes, { audio: ['x.wav'], frames: ['a.png', 'b.png'], refs: [], depth: ['x.mp4'],
    wired: ['x.mp4'], restored: ['local.mp4'], products: ['a.png','b.png'],
    runs: ['render','edit','render','edit'], edited: ['edit4.mp4'], failed: true })
  if (process.env.CREATIVE_PREVIEW) {
    await page.evaluate(() => {
      for (const card of [...document.querySelectorAll('.video-creative')].slice(0, 3)) card.style.display = 'none'
    })
    await page.screenshot({ path: process.env.CREATIVE_PREVIEW, fullPage: true })
  }
})
