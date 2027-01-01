import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createServer } from 'vite'

const server = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
})
after(() => server.close())
const { createNodeSelector, createBatchSelector } =
  await server.ssrLoadModule('/src/views/canvas/stage/nodeSelectors.ts')
const { orderedCodexImages, codexSelectionImages } = await server.ssrLoadModule('/src/views/canvas/assistant/codexImageOrder.ts')

const { canvasResultPosition } = await server.ssrLoadModule('/src/views/canvas/graph/resultLayout.ts')
const { selectedImageSources } = await server.ssrLoadModule('/src/views/canvas/graph/selectionGeometry.ts')

test('dragging either image output includes the selected group once and skips its children', () => {
  const image = { id: 'photo', type: 'uploadNode', selected: true, position: { x: 0, y: 300 }, data: { path: 'sample.png' } }
  const group = { id: 'group', type: 'group', selected: true, position: { x: 0, y: 0 }, data: {} }
  const nodes = [image, group, { ...image, id: 'child', parentId: group.id },
    { ...image, id: 'hidden', hidden: true }, { ...image, id: 'other', selected: false }]
  const source = nodeId => ({ nodeId, handleId: 'image', type: 'source' })
  const expected = [source(group.id), source(image.id)]
  for (const start of expected) assert.deepEqual(selectedImageSources(nodes, start), expected)
  assert.deepEqual(selectedImageSources(nodes, source('other')), [])
  assert.deepEqual(selectedImageSources(nodes, { ...source(image.id), type: 'target' }), [])
  assert.deepEqual(selectedImageSources([group], source(group.id)), [])
})

test('Codex uses visible paint inputs only when the node has no output', () => {
  const node = { type: 'paintNode', data: {
    referencePaths: ['a.png'], imageOrder: ['b.png', 'a.png'], excludedLinkedPaths: ['hidden.png'],
  } }
  const linked = ['a.png', 'hidden.png', 'b.png', 'c.png', 'd.png', 'e.png', 'text.txt']
  const empty = { paths: [] }
  assert.deepEqual(codexSelectionImages(node, empty, linked).paths, ['b.png', 'a.png', 'c.png', 'd.png', 'e.png'])
  const result = { paths: ['out.png'] }
  assert.equal(codexSelectionImages(node, result, linked), result)
  assert.deepEqual(codexSelectionImages({ ...node, data: {} }, empty), empty)
  assert.equal(codexSelectionImages({ ...node, type: 'chatNode' }, empty, linked), empty)
})

test('ComfyUI repeats stay on their own row even with pending results and adjacent workflows', () => {
  const source = { id: 'flow', data: { kind: 'comfy_flow' }, position: { x: 10, y: 20 } }
  const result = (id, x, y) => ({ id, position: { x, y }, data: { comfyOutcome: {} } })
  const nodes = [source, result('lower', 1064, 540), result('hidden', 520, 20)]
  nodes[2].hidden = true
  const next = () => canvasResultPosition(source, nodes, 430, 80, 520)
  assert.deepEqual(next(), { x: 520, y: 20 })
  nodes.push(result('first', 520, 20))
  assert.deepEqual(next(), { x: 1064, y: 20 })
  nodes.unshift({ ...result('second', 1064, 20), measured: { width: 600, height: 800 } })
  const before = structuredClone(nodes)
  assert.deepEqual(next(), { x: 1688, y: 20 })
  assert.deepEqual(nodes, before)
})

test('ordinary render results still stack vertically', () => {
  const source = { id: 'render', data: {}, position: { x: 0, y: 0 } }
  const prior = { id: 'prior', data: {}, position: { x: 516, y: 0 } }
  assert.deepEqual(canvasResultPosition(source, [source, prior], 430), { x: 516, y: 464 })
})

test('Codex attachments follow canvas rows even after dragging and with grouped children', () => {
  const parent = { id: 'parent', position: { x: 300, y: 100 } }
  const right = { id: 'bed', position: { x: 600, y: 100 } }
  const left = { id: 'poster', position: { x: 10, y: 101 } }
  const middle = { id: 'photos', parentId: parent.id, position: { x: 0, y: 3 } }
  const bottom = { id: 'bottom', position: { x: 0, y: 500 } }
  const selected = [right, bottom, left, middle]
  const order = () => orderedCodexImages(selected, [parent, ...selected], node =>
    node === middle ? { paths: ['b', 'a'], picked: ['a'] } : { paths: [node.id] })
  assert.deepEqual(order().flatMap(group => group.paths), ['poster', 'b', 'a', 'bed', 'bottom'])
  assert.deepEqual(order()[1], { nodeId: 'photos', paths: ['b', 'a'], picked: ['a'] })
  right.position.x = 0
  assert.deepEqual(order().map(group => group.nodeId), ['bed', 'poster', 'photos', 'bottom'])
  assert.deepEqual(selected, [right, bottom, left, middle])
})

test('node caches are per editor and invalidate only the affected card during drag', () => {
  const select = createNodeSelector()
  const nodes = ['a', 'b'].map(id => ({ id, type: 'group', data: {} }))
  const specs = new Map(nodes.map(n => [n.id, { className: 'card', data: n.data, hidden: false }]))
  const initial = select(nodes, specs, null, null)
  const otherEditor = createNodeSelector()(nodes, specs, null, null)
  assert.notEqual(otherEditor[0], initial[0])
  const hovered = select(nodes, specs, 'a', null)
  assert.equal(hovered[0].data.dropTarget, true)
  assert.equal(hovered[1], initial[1])
  assert.deepEqual(nodes[0].data, {})
  const released = select(nodes, specs, null, null)
  assert.deepEqual(released, initial)
  assert.equal(released[1], initial[1])
})

test('batch input order stays stable while dragging and updates on release', () => {
  const select = createBatchSelector()
  const upload = (id, x) => ({ id, type: 'uploadNode', position: { x, y: 0 }, data: { path: id + '.png' } })
  const batch = { id: 'loop', data: { kind: 'batch_loop' } }
  const nodes = [upload('a', 10), upload('b', 20), batch]
  const edges = ['a', 'b'].map(source => ({ source, target: batch.id, sourceHandle: 'image' }))
  const paths = new Map([['a', ['a.png']], ['b', ['b.png']]])
  const initial = select(nodes, nodes, edges, paths, false)
  assert.deepEqual(initial.get('loop'), ['a.png', 'b.png'])
  const moved = [upload('a', 30), nodes[1], batch]
  assert.equal(select(nodes, moved, edges, paths, true), initial)
  assert.deepEqual(select(nodes, moved, edges, paths, false).get('loop'), ['b.png', 'a.png'])
  assert.equal(select([], [], [], paths, false).size, 0)
})

test('downstream execution reuses video analysis, submits the displayed fallback and respects pending reviews', async t => {
  const { createElement } = await import('react')
  const { renderToString } = await import('react-dom/server')
  const { useNodeExecution } = await server.ssrLoadModule('/src/views/canvas/stage/useNodeExecution.ts')
  const { api } = await server.ssrLoadModule('/src/api.ts')
  const calls = []
  t.mock.method(api, 'canvasVideoProbe', async () => null)
  for (const method of ['runCanvasVideoBreakdownStream', 'runMultimodalChat']) {
    t.mock.method(api, method, async input => {
      calls.push(input.model)
      return { reply: 'shot one' }
    })
  }
  const data = {
    kind: 'video_breakdown', breakdownSegmented: false, breakdownProtocol: 'compatible',
    slotPaths: { video: ['demo.mp4'] },
  }
  const nodes = [{ type: 'specialistNode', id: 'source', data }, { type: 'paintNode', id: 'target', data: {} }]
  const map = () => ({ current: new Map() })
  const options = {
    providers: [{ id: 'p', name: 'test', baseUrl: 'https://example.invalid', transport: 'http', models: ['gpt-4o', 'gemini-2.5-pro'] }],
    graphRef: { current: { nodes, edges: [{ source: 'source', target: 'target' }] } },
    activeCodexRun: { current: null }, runningNodes: { current: new Set() },
    activeChatRunIdsRef: map(), chatStreamBuffersRef: map(), runningNodePromises: map(),
    taskByIdRef: map(), imagePathsByNodeRef: map(),
    pushToast() {},
    patchNodeData(id, patch) { Object.assign(nodes.find(n => n.id === id).data, patch) },
    collectUpstreamFrom() { return { promptParts: [], connected: {}, imagePaths: [] } },
  }
  let hook
  function Stage() {
    hook = useNodeExecution(options)
    return null
  }
  renderToString(createElement(Stage))
  const next = () => hook.ensureUpstreamExecuted('target')
  await next()
  await next()
  assert.deepEqual(calls, ['gemini-2.5-pro'])
  data.textModel = { providerId: 'p', model: 'removed' }
  await next()
  await next()
  assert.deepEqual(calls, ['gemini-2.5-pro', 'gpt-4o'])

  nodes[0].data = {
    kind: 'expert_team', request: 'task',
    experts: [{ id: 'a', name: 'A', instructions: 'A', review: true, model: { providerId: 'p', model: 'gemini-2.5-pro' } }],
  }
  await assert.rejects(next(), /审阅/)
  await assert.rejects(next(), /审阅/)
  assert.deepEqual(calls, ['gemini-2.5-pro', 'gpt-4o', 'gemini-2.5-pro'])
  assert.equal(nodes[0].data.expertReview.next, 1)
})
