import assert from 'node:assert/strict'
import test from 'node:test'
import { buildCanvasWorkspaceIndex, indexSliceProjects, normalizeFsPath } from '../src/views/assets/assetWorkspaceIndex.ts'

const batch = 'F:/images/long-slices-12345678-1234-4321-8123-123456789abc'
const path = normalizeFsPath(batch + '/calendar_03.png')
const assets = [{ path }]

function workspace(...ids) {
  return buildCanvasWorkspaceIndex({
    folders: ids.map(id => ({ id, title: id, deletedAt: null })),
    canvases: ids.map((id, i) => ({
      id, folderId: id, deletedAt: null,
      graphJson: JSON.stringify({ nodes: [{ data: { path: batch + '/calendar_0' + (i + 1) + '.png' } }] }),
    })),
  })
}

test('same batch inherits project without adding a false canvas reference', () => {
  const original = workspace('年历相框')
  const result = indexSliceProjects(original, assets)
  assert.equal(result.inferred.get(path).title, '年历相框')
  assert.ok(result.projects[0].paths.has(path))
  assert.ok(result.allReferencedPaths.has(path))
  assert.ok(!result.projects[0].canvases[0].paths.has(path))
  assert.ok(!result.pathToCanvases.has(path))
  assert.ok(!original.projects[0].paths.has(path))
})

test('shared batches and unrelated directories remain unassigned', () => {
  assert.equal(indexSliceProjects(workspace('A', 'B'), assets).inferred.size, 0)
  assert.equal(indexSliceProjects(workspace('A'), [{ path: path.replace('f:', 'g:') }]).inferred.size, 0)
})

test('saved collection uses the project ID across renames and keeps actual canvas links', () => {
  const path = normalizeFsPath('D:/canvas-favorites/photo.png')
  const assigned = { path, collectionProjectId: 'B' }
  const index = workspace('A', 'B')
  index.projects[1].title = '改名后的项目'
  index.projects[0].paths.add(path)
  index.allReferencedPaths.add(path)
  const result = indexSliceProjects(index, [assigned])
  assert.ok(result.projects.every(p => p.paths.has(path)))
  assert.equal(result.inferred.get(path).title, '改名后的项目')
  assert.equal(indexSliceProjects(workspace('A'), [assigned]).allReferencedPaths.has(path), false)
})
