import test from 'node:test'
import assert from 'node:assert/strict'
import { imageSources, protectNodes, savedTask, uniqueImageMatches } from '../src/views/canvas/graph/imageProtection.ts'

const task = {
  id: 't', status: 'succeeded', kind: 'image2image', prompt: '上游说明\n实际提交',
  resultPaths: ['one.jpg', 'two.jpg'], referencePaths: ['input.png'], params: { n: 2 },
  transferDetails: 'transient',
}
const tasks = new Map([['t', task]])
const copies = new Map(['input.png', 'one.jpg', 'two.jpg'].map(path =>
  [path, { source: { path }, copy: { path: 'vault/' + path } }]))
const paint = { type: 'paintNode', data: { lastTaskId: 't', extraPrompt: '修改中的草稿', imageOrder: ['input.png'] } }

test('a saved canvas keeps all outputs, submitted text and draft after history cleanup', () => {
  const graph = protectNodes([paint], tasks, copies)
  const [node] = JSON.parse(JSON.stringify(graph))
  const saved = savedTask(node.data)
  assert.equal(saved.prompt, task.prompt)
  assert.deepEqual(savedTask(node.data, task).referencePaths, ['vault/input.png'])
  assert.equal(node.data.extraPrompt, '修改中的草稿')
  assert.equal(saved.transferDetails, undefined)
  assert.deepEqual(saved.params, { n: 2 })
  assert.deepEqual(saved.resultPaths.map(path => node.data.resultReplacements[path]), ['vault/one.jpg', 'vault/two.jpg'])
  assert.equal(savedTask(node.data, { ...task, resultPaths: [] }), saved)
  assert.equal(savedTask({ ...node.data, lastTaskId: 'other' }), undefined)
  assert.equal(protectNodes(graph, tasks, copies), graph)
})

test('a partial migration preserves missing files, manual edits and gallery selection', () => {
  const upload = { type: 'uploadNode', data: { path: 'input.png', uploadSelection: ['input.png'],
    uploadImages: [{ path: 'input.png', label: '商品' }, { path: 'gone.png', label: '缺图' }] } }
  const edited = { ...paint, data: { ...paint.data, resultReplacements: { 'one.jpg': 'edited.jpg' },
    referencePaths: ['input.png'], referenceRoles: { 'input.png': '商品正面' } } }
  const paths = imageSources([upload, edited], tasks)
  assert.equal(paths.get('two.jpg').taskId, 't')
  assert.ok(!paths.has('one.jpg'))
  const [a, b] = protectNodes([upload, edited], tasks, copies)
  assert.equal(a.data.path, 'vault/input.png')
  assert.deepEqual(a.data.uploadSelection, ['vault/input.png'])
  assert.equal(a.data.uploadImages[1].path, 'gone.png')
  assert.equal(b.data.resultReplacements['one.jpg'], 'edited.jpg')
  assert.deepEqual(b.data.imageOrder, ['vault/input.png'])
  assert.deepEqual(b.data.referencePaths, ['vault/input.png'])
  assert.deepEqual(b.data.referenceRoles, { 'vault/input.png': '商品正面' })
  assert.equal(protectNodes([paint], tasks, new Map())[0].data.savedGeneration.prompt, task.prompt)
})

test('generated gallery prompts stay attached to their individual images', () => {
  const gallery = { type: 'uploadNode', data: { path: 'one.jpg', uploadImages: [
    { path: 'one.jpg', label: '1' }, { path: 'two.jpg', label: '2' },
  ] } }
  const owned = new Map([...imageSources([gallery], tasks)].map(([path, source]) => [path, { source, copy: copies.get(path).copy }]))
  const [stored] = protectNodes([gallery], tasks, owned)
  assert.deepEqual(stored.data.savedImagePrompts, { 'vault/one.jpg': task.prompt, 'vault/two.jpg': task.prompt })
  assert.equal(protectNodes([stored], new Map(), new Map())[0], stored)
})

test('relink only unambiguous names on both sides', () => {
  const found = uniqueImageMatches(['a/1.png', 'b/1.png', 'a/2.jpg', 'a/3.png'],
    ['z/1.png', 'z/2.JPG', 'z/3.png', 'w/3.png'])
  assert.deepEqual([...found], [['a/2.jpg', 'z/2.JPG']])
})
