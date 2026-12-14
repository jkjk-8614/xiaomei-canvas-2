import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'

registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL?.endsWith('.ts') && ['./canvasNodePorts', './canvasNodeData', '../api'].includes(specifier)) {
      return next(`${specifier}.ts`, context)
    }
    return next(specifier, context)
  },
})

const { prepareAltDragNodes, readCanvasGraph, serializeCanvasCopy, serializeCanvasGraph } = await import('../src/views/canvasGraph.ts')
const paint = {
  id: 'paint', type: 'paintNode', position: { x: 20, y: 30 }, measured: { width: 199, height: 354 },
  data: { lastTaskId: 'task', extraPrompt: 'paint', model: 'model', referencePaths: ['input.png'], resultPath: 'first.png' },
}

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
