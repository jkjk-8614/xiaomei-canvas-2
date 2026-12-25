import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'

registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL?.endsWith('.ts') && specifier.startsWith('.') && !specifier.endsWith('.ts')) {
      return next(specifier + '.ts', context)
    }
    return next(specifier, context)
  },
})

const { importCanvasWorkflow, parseCanvasWorkflow } = await import('../src/views/canvas/workflow/canvasWorkflowImport.ts')
const { readCanvasGraph } = await import('../src/views/canvas/graph/canvasGraph.ts')
const { api } = await import('../src/api.ts')
const prompt = { id: 0, type: 'smart-prompt', x: -350, y: 10, text: '暖光' }
const paint = { id: 1, type: 'smart-paint', x: 80, y: 10, promptDraftText: '桌布', running: true,
  runSettings: { ratio: 'wide', resolution: '2k', count: 3, provider_id: 'old', token: 'discard-me' } }
const workflow = { nodes: [prompt, paint], connections: [{ from: 0, to: 1, kind: 'input' }] }
const parse = value => parseCanvasWorkflow(JSON.stringify(value))

test('1.0 workflow preserves coordinates, drafts, options and connected ports after roundtrip', async () => {
  const { graph, title, notice } = await parse({ name: '样例', workflow })
  assert.equal(title, '样例')
  assert.equal(notice, '')
  const saved = JSON.stringify(graph)
  assert.doesNotMatch(saved, /discard-me|running|provider_id/)
  const { nodes, edges } = readCanvasGraph(saved)
  assert.deepEqual(nodes[0].position, { x: -350, y: 10 })
  assert.equal(nodes[0].data.text, '暖光')
  assert.equal(nodes[1].data.extraPrompt, '桌布')
  assert.equal(nodes[1].data.paintRatio, '16:9')
  assert.equal(nodes[1].data.paintResolution, '2K')
  assert.equal(nodes[1].data.n, 3)
  assert.deepEqual(edges[0], { id: 'import-0', source: '0', target: '1', sourceHandle: 'prompt', targetHandle: 'paint-input' })
  assert.deepEqual((await parse(graph)).graph, graph)
})

test('ZIP reuses the same packaged image for a gallery and manual references', async t => {
  const gallery = { id: 'a', type: 'smart-group', x: 0, y: 0, images: [{ url: '/api/storage-files/upload/a.png' }, { url: 'b.jpg' }] }
  const json = JSON.stringify({ nodes: [gallery, { ...paint, manualInputRefs: ['a.png'] }], connections: [{ from: 'a', to: 1 }] })
  const zip = t.mock.method(api, 'readCanvasWorkflowZip', async () => ({
    json, images: { 'assets/a.png': 'data:image/png;base64,YQ==', 'assets/b.jpg': 'data:image/jpeg;base64,Yg==' },
  }))
  const save = t.mock.method(api, 'saveCanvasClipboardImage', async data => data.includes('png') ? 'D:/a.png' : 'D:/b.jpg')
  const { graph, notice } = await importCanvasWorkflow(new File(['PK'], '共享.ZIP'))
  assert.equal(zip.mock.callCount(), 1)
  assert.equal(save.mock.callCount(), 2)
  assert.equal(notice, '')
  assert.deepEqual(graph.nodes[0].data.uploadImages.map(i => i.path), ['D:/a.png', 'D:/b.jpg'])
  assert.deepEqual(graph.nodes[1].data.referencePaths, ['D:/a.png'])
  assert.equal(graph.edges[0].sourceHandle, 'image')
})

test('missing media, null coordinates and unknown cards preserve the graph with warnings', async () => {
  const { graph, notice } = await parse({
    nodes: [{ id: 0, type: 'smart-upload', x: 1, y: 2, images: [{ url: 'missing.png' }] },
      { id: 1, type: 'smart-agent', x: null, y: null, userPrompt: '分析' },
      { id: 2, type: 'smart-unknown', x: 10, y: 0, text: '说明' }],
    connections: [{ from: 0, to: 1 }, { from: 1, to: 2 }],
  })
  assert.match(notice, /素材/)
  assert.match(notice, /仅供查看/)
  assert.ok(graph.nodes[1].position.x > 10)
  assert.equal(graph.nodes[2].data.note, '说明')
  assert.equal(graph.edges[0].targetHandle, 'chat-input')
  assert.equal(graph.edges[1].sourceHandle, 'archive')
})

test('invalid files fail before persisting any images', async t => {
  const save = t.mock.method(api, 'saveCanvasClipboardImage')
  await assert.rejects(parseCanvasWorkflow('bad'), /无法解析/)
  await assert.rejects(parse({ nodes: [] }), /没有/)
  await assert.rejects(parse({ nodes: [prompt, prompt] }), /重复/)
  await assert.rejects(parse({ ...workflow, nodes: [{ ...prompt, images: ['data:image/png;base64,YQ=='] }] }), /连线/)
  assert.equal(save.mock.callCount(), 0)
})

test('direct workflow import resolves old local media in one batch for uploads and manual references', async t => {
  const ref = '/api/storage-files/upload/sample.png'
  const lookup = t.mock.method(api, 'resolveWorkflowMedia', async refs => {
    assert.deepEqual(refs, [ref])
    return { [ref]: 'D:/images/sample.png' }
  })
  const { graph, missing } = await parse({
    nodes: [
      { id: 0, type: 'smart-upload', x: 0, y: 0, images: [{ url: 'http://127.0.0.1:6789' + ref }] },
      { ...paint, manualInputRefs: [{ url: ref }] },
    ],
    connections: workflow.connections,
  })
  assert.equal(lookup.mock.callCount(), 1)
  assert.equal(missing, 0)
  assert.equal(graph.nodes[0].data.path, 'D:/images/sample.png')
  assert.deepEqual(graph.nodes[1].data.referencePaths, ['D:/images/sample.png'])
  assert.equal(graph.edges[0].sourceHandle, 'image')
})

test('project mode supports empty canvases and uses only resolved local media', async () => {
  const project = nodes => parseCanvasWorkflow(JSON.stringify({ nodes, connections: [] }), {}, true)
  assert.deepEqual((await project([])).graph, { nodes: [], edges: [] })
  const { graph, notice } = await project([{ id: 1, type: 'smart-upload', x: 1, y: 2, images: [
    { name: '原图', path: 'D:/image.png' }, { name: '缺失', path: null, url: 'https://example.invalid' },
  ] }])
  assert.equal(graph.nodes[0].data.path, 'D:/image.png')
  assert.equal(graph.nodes[0].data.importedMedia[1].missing, true)
  assert.match(notice, /1 个素材/)
})

test('project mode resolves media before choosing video ports and lists missing references', async () => {
  const { graph, missing, missingNames } = await parseCanvasWorkflow(JSON.stringify({
    nodes: [
      { id: 1, type: 'smart-upload', x: 0, y: 0, images: [{ name: '视频', path: 'D:/clip.mp4' }] },
      { id: 2, type: 'smart-timeline', x: 400, y: 0 },
      { id: 3, type: 'smart-prompt', x: 0, y: 400, manualInputRefs: [{ name: '参考图.png', path: null }] },
    ],
    connections: [{ from: 1, to: 2 }],
  }), {}, true)
  assert.equal(graph.edges[0].sourceHandle, 'video')
  assert.equal(missing, 1)
  assert.deepEqual(missingNames, ['参考图.png'])
})
