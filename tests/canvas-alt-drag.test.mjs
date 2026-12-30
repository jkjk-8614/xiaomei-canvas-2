import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'

registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL?.endsWith('.ts') && ['../images/imageAdjustments', './relighting', './canvasNodePorts', './canvasNodeData', './canvasImageSizing', '../../../api'].includes(specifier)) {
      return next(`${specifier}.ts`, context)
    }
    return next(specifier, context)
  },
})

const { bindCanvasCopy, prepareAltDragNodes, readCanvasGraph, serializeCanvasCopy, serializeCanvasGraph } = await import('../src/views/canvas/graph/canvasGraph.ts')

test('restore only the connected loop output that still points at the last job', () => {
  const position = { x: 0, y: 0 }
  const ids = ['a', 'b', 'c', 'd', 'e']
  const nodes = [
    { id: 'batch', type: 'specialistNode', position, data: { kind: 'batch_gen', batchLoop: { active: true }, batchLoopTasks: ids.map(taskId => ({ taskId })) } },
    { id: 'paint', type: 'paintNode', position, data: { lastTaskId: 'e', taskIds: ['old', ...ids] } },
    { id: 'other', type: 'paintNode', position, data: { lastTaskId: 'manual' } },
  ]
  const edges = ['paint', 'other'].map(target => ({ id: target, source: 'batch', sourceHandle: 'image', target }))
  const restored = readCanvasGraph(serializeCanvasGraph(nodes, edges))
  assert.deepEqual(restored.nodes[1].data.activeTaskIds, ids)
  assert.equal(restored.nodes[2].data.activeTaskIds, undefined)
  assert.deepEqual(readCanvasGraph(serializeCanvasGraph(restored.nodes, [])).nodes[1].data.activeTaskIds, ids)
})

test('each layer paste and Alt drag polls its own history, even before the original receives a job ID', () => {
  const layerSource = { canvasId: 'canvas', sourceNodeId: 'photo', sourcePath: 'photo.png' }
  const layerSettings = { resolution: '2K', layerCount: 5 }
  for (const state of [{}, { layerJobId: 'busy', layerPaths: ['one.png'], layerUids: ['one'],
    resultPath: 'old.png', resultReplacements: { 'old.png': 'edited.png' } }]) {
    const node = { id: 'layers', type: 'layerOutputNode', position: { x: 1, y: 2 }, data: { layerSource, layerSettings, ...state } }
    const before = structuredClone(node)
    const clipboard = readCanvasGraph(serializeCanvasCopy([node], [])).nodes[0]
    const drag = prepareAltDragNodes([node], new Set([node.id]))[0]
    for (const [index, source] of [clipboard, clipboard, drag].entries()) {
      const id = 'copy-' + index
      const copy = bindCanvasCopy(source, id, 'destination')
      assert.deepEqual(copy.data, { layerSettings, layerSource: { ...layerSource, canvasId: 'destination', sourceNodeId: id } })
      assert.deepEqual(readCanvasGraph(serializeCanvasGraph([copy], [])).nodes[0], copy)
    }
    assert.deepEqual(node, before)
    assert.deepEqual(clipboard.data.layerSource, layerSource)
  }
})

test('specialist and storyboard copies detach running tasks without changing inputs or saved history', () => {
  for (const [type, inputs, run] of [
    ['specialistNode', { kind: 'ai_render', request: 'render' }, { renderResultTaskId: 'task' }],
    ['specialistNode', { kind: 'product_retouch', retouchInputs: ['photo.png'] }, { retouchRunId: 'run' }],
    ['specialistNode', { kind: 'comfy_flow', workflowId: 'flow' }, { comfyRun: { deadline: 1234 }, resultPaths: ['old.png'] }],
    ['specialistNode', { kind: 'batch_gen', screens: [{ prompt: 'a' }], skuItems: [{ prompt: 'b' }] },
      { screens: [{ prompt: 'a', taskId: 'a' }], skuItems: [{ prompt: 'b', taskId: 'b' }], batchLoopTasks: [{ taskId: 'c' }], resultPath: 'old.png' }],
    ['storyboardNode', { screens: [{ prompt: 'a' }] }, { screens: [{ prompt: 'a', taskId: 'a' }] }],
  ]) {
    const data = { ...inputs, ...run, lastTaskId: 'task', activeTaskIds: ['task'], taskIds: ['task'] }
    const node = { id: 'node', type, position: { x: 0, y: 0 }, data }
    const before = structuredClone(data)
    // Reading a legacy batch node adds the current detail-page labels.
    const labels = inputs.kind === 'batch_gen'
      ? { title: '一键套图', subtitle: '规划并生成商品详情页、主图和 SKU 图' } : {}
    const copy = serializeCanvasCopy([node], [])
    const saved = serializeCanvasGraph([node], [])
    assert.deepEqual(JSON.parse(copy).nodes[0].data, inputs)
    assert.deepEqual(JSON.parse(saved).nodes[0].data, before)
    assert.deepEqual(readCanvasGraph(copy).nodes[0].data, { ...inputs, ...labels })
    assert.deepEqual(prepareAltDragNodes([node], new Set([node.id]))[0].data, { ...inputs, ...labels })
    assert.deepEqual(readCanvasGraph(saved).nodes[0].data, { ...before, ...labels })
  }
})
const paint = {
  id: 'paint', type: 'paintNode', position: { x: 20, y: 30 }, measured: { width: 199, height: 354 },
  data: { lastTaskId: 'task', extraPrompt: 'paint', model: 'model', referencePaths: ['input.png'], resultPath: 'first.png' },
}

test('video copies keep inputs without sharing a task, error or previous clips', () => {
  const inputs = {
    kind: 'video', model: 'Omni 1.2 Flash', videoDuration: 8, videoRatio: '16:9',
    videoReferences: ['ref.png'], videoKeyframes: ['first.png'], request: '唱歌',
  }
  for (const videoStatus of ['RUNNING', 'FAILED', 'SUCCEEDED']) {
    const data = {
      ...inputs, videoStatus, videoTask: { providerId: 'provider', id: 'task', queued: true },
      videoRun: { startedAt: 100, model: inputs.model }, videoError: videoStatus === 'FAILED' ? 'error' : null,
      resultPath: 'last.mp4', flowVideos: ['last.mp4', 'second.mp4'],
    }
    const video = { id: 'video', type: 'specialistNode', position: { x: 0, y: 0 }, data }
    const original = structuredClone(data)
    assert.deepEqual(readCanvasGraph(serializeCanvasCopy([video], [])).nodes[0].data, inputs)
    assert.deepEqual(prepareAltDragNodes([video], new Set([video.id]))[0].data, inputs)
    assert.deepEqual(readCanvasGraph(serializeCanvasGraph([video], [])).nodes[0].data, original)
  }
})

test('Alt + right drag copies only the displayed result into a sized upload node', () => {
  const [copy] = prepareAltDragNodes([paint], new Set([paint.id]), () => ({
    path: 'D:\\images\\edited.png', width: 199, height: 329,
  }))
  assert.equal(copy.type, 'uploadNode')
  assert.deepEqual(copy.data, { path: 'D:\\images\\edited.png', label: 'edited.png' })
  assert.deepEqual({ width: copy.width, height: copy.height }, { width: 199, height: 329 })
  assert.equal(paint.type, 'paintNode')
  assert.equal(paint.data.lastTaskId, 'task')
})

test('Alt + left drag keeps paint inputs and starts with an empty result', () => {
  const [copy] = prepareAltDragNodes([paint], new Set([paint.id]))
  assert.equal(copy.type, paint.type)
  assert.deepEqual(copy.data, { extraPrompt: 'paint', model: 'model', referencePaths: ['input.png'] })
  assert.equal(paint.data.lastTaskId, 'task')
  assert.equal(paint.data.resultPath, 'first.png')
})

test('copying an active workflow keeps the chat output and wiring without sharing generation history', () => {
  const upload = { id: 'ref', type: 'uploadNode', position: { x: 0, y: 0 }, data: { path: 'input.png' } }
  const chatInputs = { userPrompt: 'describe', outputText: 'description', chatRunSignature: 'inputs', downstreamMode: 'text_and_image' }
  const chat = { id: 'chat', type: 'chatNode', position: { x: 300, y: 0 }, data: {
    ...chatInputs, chatRun: { status: 'succeeded', seconds: 64 }, reasoningText: 'reasoning',
  } }
  const inputs = { extraPrompt: 'paint', model: 'model', referencePaths: ['input.png'], n: 2, size: '1024x1024' }
  const active = { ...paint, data: {
    ...inputs, running: true, lastTaskId: 'pending', taskIds: ['previous', 'pending'],
    resultReplacements: { 'old.png': 'edited.png' }, resultDisplayWidth: 199,
  } }
  const nodes = [upload, chat, active]
  const edges = [
    { id: 'a', source: 'ref', sourceHandle: 'image', target: 'chat', targetHandle: 'chat-input' },
    { id: 'b', source: 'chat', sourceHandle: 'mixed', target: 'paint', targetHandle: 'paint-input' },
  ]
  const pasted = readCanvasGraph(serializeCanvasCopy(nodes, edges))
  assert.deepEqual(pasted.edges, edges)
  for (const copies of [pasted.nodes, prepareAltDragNodes(nodes, new Set(nodes.map(node => node.id)))]) {
    assert.deepEqual(copies.map(node => node.data), [upload.data, chatInputs, inputs])
  }
  assert.equal(active.data.running, true)
  const saved = readCanvasGraph(serializeCanvasGraph(nodes, edges))
  assert.equal(saved.nodes[2].data.lastTaskId, 'pending')
  assert.deepEqual(saved.nodes[2].data.taskIds, ['previous', 'pending'])
  assert.equal(saved.nodes[1].data.chatRun.seconds, 64)
})

test('copying a failed generator drops the error and stale preview but keeps dedicated result cards intact', () => {
  const failed = { ...paint, type: 'generatorNode', data: {
    ...paint.data, paintSubmissionError: 'timeout', importedMedia: [{ path: 'old.png', previewPath: 'old.png' }],
  } }
  const result = { ...paint, id: 'result', data: { ...paint.data, renderResult: true } }
  const [copy, card] = readCanvasGraph(serializeCanvasCopy([failed, result], [])).nodes
  assert.deepEqual(copy.data, { extraPrompt: 'paint', model: 'model', referencePaths: ['input.png'] })
  assert.deepEqual(card.data, result.data)
})

test('a completed retouch upload stays independent of its original task on either drag', () => {
  const upload = {
    ...paint, type: 'uploadNode',
    data: { path: 'done.png', label: 'Done', retouchTask: {}, retouchRunId: 'run', lastTaskId: 'task' },
  }
  for (const getResult of [undefined, () => assert.fail('an upload is already a result')]) {
    const [copy] = prepareAltDragNodes([upload], new Set([upload.id]), getResult)
    assert.deepEqual(copy.data, { path: 'done.png', label: 'Done' })
  }
})

test('copying a Flow paint node keeps its model, thinking level and generation parameters', () => {
  const flow = {
    ...paint,
    data: {
      providerId: 'flow', model: 'Nano Banana 3',
      flowImage: { resolution: '2K', thinking: 'high' },
      paintResolution: '2K', paintRatio: '2:3', quality: 'auto', size: '1360x2048',
      n: 2, extraPrompt: 'paint', referencePaths: ['input.png'], lastTaskId: 'task', resultPath: 'first.png',
    },
  }
  for (const copy of [
    readCanvasGraph(serializeCanvasCopy([flow], [])).nodes[0],
    prepareAltDragNodes([flow], new Set([flow.id]))[0],
  ]) {
    assert.equal(copy.data.providerId, 'flow')
    assert.equal(copy.data.model, 'Nano Banana 3')
    assert.deepEqual(copy.data.flowImage, { resolution: '2K', thinking: 'high' })
    assert.equal(copy.data.paintResolution, '2K')
    assert.equal(copy.data.paintRatio, '2:3')
    assert.equal(copy.data.n, 2)
    assert.equal(copy.data.lastTaskId, undefined)
    assert.equal(copy.data.resultPath, undefined)
  }
})

test('Alt + right drag keeps other nodes and never uses a reference or a video as the result', () => {
  const empty = { ...paint, data: { referencePaths: ['input.png'] } }
  const video = { ...paint, id: 'video', type: 'generatorNode', data: {} }
  const text = { ...paint, id: 'text', type: 'promptNode', data: { text: 'prompt' } }
  const nodes = [empty, video, text]
  const copies = prepareAltDragNodes(nodes, new Set(nodes.map(node => node.id)), node => (
    node.id === 'video' ? { path: 'clip.mp4' } : node.id === 'text' ? { path: 'input.png' } : undefined
  ))
  assert.deepEqual(copies.map(node => node.type), ['paintNode', 'generatorNode', 'promptNode'])
})

test('copying a group uses each member’s displayed image and preserves relative positions', () => {
  const group = { id: 'group', type: 'group', position: { x: 60, y: 80 }, data: {} }
  const child = { ...paint, parentId: group.id, extent: 'parent' }
  const other = { ...child, id: 'other', type: 'generatorNode', position: { x: 220, y: 30 } }
  const nodes = [group, child, other]
  const getResult = node => ({ path: `${node.id}.webp` })
  const [, first, second] = prepareAltDragNodes(nodes, new Set(nodes.map(node => node.id)), getResult)
  assert.deepEqual([first.data.path, second.data.path], ['paint.webp', 'other.webp'])
  assert.equal(second.parentId, group.id)
  assert.deepEqual(second.position, other.position)
  const [detached] = prepareAltDragNodes(nodes, new Set([child.id]), getResult)
  assert.equal(detached.parentId, undefined)
  assert.deepEqual(detached.position, { x: 80, y: 110 })
})

test('旧主图标签下的详情方案归回详情页，复制节点时保留方案但移除任务', () => {
  const screen = { headline: '详情', detail: { reference: 'a.jpg' }, taskId: 'done' }
  const node = { id: 'batch', type: 'specialistNode', position: { x: 0, y: 0 },
    data: { kind: 'batch_gen', title: '一键详情', generationType: '主图', screens: [screen], detailStudies: [{path:'a.jpg'}] } }
  const { nodes } = readCanvasGraph(JSON.stringify({ nodes:[node], edges:[] }))
  assert.equal(nodes[0].data.title, '一键套图')
  assert.equal(nodes[0].data.generationType, '详情页')
  assert.deepEqual(nodes[0].data.screens, [screen])
  assert.deepEqual(nodes[0].data.detailStudies, node.data.detailStudies)
  const copy = readCanvasGraph(serializeCanvasCopy(nodes, [])).nodes[0].data
  assert.equal(copy.screens[0].headline, '详情')
  assert.equal(copy.screens[0].taskId, undefined)
  assert.equal(nodes[0].data.screens[0].taskId, 'done')
})

test('旧主图节点优先保留当前方案，空方案恢复原详情分屏，保留自定义名称', () => {
  const load = screens => readCanvasGraph(JSON.stringify({ nodes: [{
    id: 'batch', type: 'specialistNode', position: { x: 0, y: 0 },
    data: { kind: 'batch_gen', title: '春联套图', generationType: '主图', screens,
      otherPlan: { screens: [{ headline: '详情' }], studies: [{ path: 'ref.jpg' }], open: true } },
  }], edges: [] })).nodes[0].data
  const active = load([{ headline: '封面' }])
  assert.equal(active.title, '春联套图')
  assert.equal(active.screens[0].headline, '封面')
  assert.equal(active.otherPlan.screens[0].headline, '详情')
  const restored = load([])
  assert.equal(restored.generationType, '详情页')
  assert.equal(restored.screens[0].headline, '详情')
  assert.equal(restored.detailStudies[0].path, 'ref.jpg')
  assert.equal(restored.batchOverviewOpen, true)
})
