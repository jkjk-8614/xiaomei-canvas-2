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
const { orderedCodexImages } = await server.ssrLoadModule('/src/views/canvas/assistant/codexImageOrder.ts')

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
