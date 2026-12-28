import assert from 'node:assert/strict'
import test from 'node:test'
import { managedShots, planManagedShots, selectShotTargets } from '../src/views/canvas/graph/shotManagerModel.ts'

const script = {
  columns: ['镜号', '画面内容', '角色参考图', '时长'],
  rows: [['01', '男主走进实验室', '男主', '3'], ['02', '外星人出现', '外星人', '4'], ['03', '', '', '']],
  scriptSpecs: { ratio: '9:16' },
}
test('为有效镜头建草稿，合并同名角色资产，风格图共享且去重', () => {
  const { drafts, missing } = planManagedShots(script,
    ['男主头像.png', '男主三视图.png', '外星人.png', '色调.png', '色调.png'],
    { '色调.png': { name: '电影', role: '风格' } })
  assert.equal(drafts.length, 2)
  assert.deepEqual(drafts[0].referencePaths, ['男主头像.png', '男主三视图.png', '色调.png'])
  assert.deepEqual(drafts[1].referencePaths, ['外星人.png', '色调.png'])
  assert.match(drafts[0].prompt, /图3：风格 · 电影/)
  assert.equal(drafts[1].ratio, '9:16')
  assert.deepEqual(missing, [])
})
test('手动分配优先，缺少图片时提示，不猜测陌生角色', () => {
  const { drafts, missing } = planManagedShots(script, ['男主.png', 'abc.png'], {
    '男主.png': { name: '男主', role: '人物', rows: [1] },
  })
  assert.deepEqual(drafts[0].referencePaths, [])
  assert.deepEqual(drafts[1].referencePaths, ['男主.png'])
  assert.equal(missing.length, 2)
  assert.deepEqual(planManagedShots({ columns: [], rows: [] }, []).drafts, [])
})
test('排除已删除、未勾选及执行中节点，复制的管理节点不接管原批次', () => {
  const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g']
  const manager = { id: 'm', data: { shotBatch: { owner: 'm', ids } } }
  const nodes = new Map(ids.slice(0, 6).map(id => [id, { type: 'paintNode', data: { lastTaskId: id === 'a' ? undefined : id } }]))
  const tasks = new Map([['b', { status: 'succeeded' }], ['c', { status: 'failed' }], ['d', { status: 'queued' }], ['e', { status: 'running' }]])
  const children = managedShots(manager, nodes, tasks)
  assert.deepEqual(managedShots({ ...manager, id: 'copy' }, nodes, tasks), [])
  assert.deepEqual(selectShotTargets(children, [], 'pending').map(c => c.id), ['a', 'c'])
  assert.deepEqual(selectShotTargets(children, ['a'], 'all').map(c => c.id), ['b', 'c', 'f'])
  assert.deepEqual(selectShotTargets(children, [], 'failed').map(c => c.id), ['c'])
})

test('全部脚本与图库可同时连接，图库转发全部图片', async () => {
  const { canvasPorts, linkedGalleryPaths } = await import('../src/views/canvas/graph/canvasNodePorts.ts')
  const manager = { type: 'specialistNode', data: { kind: 'shot_manager' } }
  assert.deepEqual(canvasPorts(manager).inputs, ['prompt', 'image'])
  const uploadImages = ['脸.png', '三视图.jpg', '资料.pdf'].map(path => ({ path, label: path }))
  assert.deepEqual(linkedGalleryPaths({ type: 'uploadNode', data: { uploadImages } }, manager), ['脸.png', '三视图.jpg'])
})
