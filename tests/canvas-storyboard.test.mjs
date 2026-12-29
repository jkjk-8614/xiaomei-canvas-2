import assert from 'node:assert/strict'
import test from 'node:test'
import * as story from '../src/views/canvas/video/canvasStoryboardModel.ts'
import { canvasPorts, canvasPortMatches } from '../src/views/canvas/graph/canvasNodePorts.ts'

const reply = count => JSON.stringify({items: Array.from({length:count}, (_, i) => ({
  title: '镜头 ' + (i + 1), prompt: '动作 ' + (i + 1), duration: 3, panels: [{action:'转身',speaker:'甲',dialogue:'你好'}],
}))})
const version = (path, continuitySourcePath) => ({id:path, path, confirmed:true, createdAt:1, continuitySourcePath})

test('all five modes keep separate plans and produce readable scripts after reload', () => {
  const state = story.createDefaultStoryboardState()
  for (const {id} of story.STORYBOARD_MODES) {
    const draft = state.modes[id]
    const settings = draft.settings
    const count = settings.pageCount ?? settings.shotCount ?? settings.itemCount ?? 9
    draft.items = story.parseStoryboardPlanResponse(reply(count), id, draft, [])
    draft.items[0].prompt = '专属画面 ' + id
  }
  const saved = story.normalizeStoryboardState(JSON.parse(JSON.stringify(state)))
  assert.equal(story.getModeTotalDuration(saved.modes.film), 18)
  assert.match(story.formatStoryboardScriptMarkdown(saved, 'comic'), /甲：「你好」/)
  for (const {id} of story.STORYBOARD_MODES) {
    assert.ok(story.formatStoryboardScriptMarkdown(saved, id).includes('专属画面 ' + id))
  }
})

test('invalid or incomplete plans do not overwrite a draft, and locked frames survive replanning', () => {
  const draft = story.createDefaultStoryboardState().modes.grid9
  draft.items[0].locked = true
  draft.items[0].prompt = '起点'
  draft.items[8].locked = true
  const before = structuredClone(draft)
  for (const raw of ['no json',reply(8),reply(10),'[]']) {
    assert.throws(() => story.parseStoryboardPlanResponse(raw,'grid9',draft,[]))
  }
  const planned = story.parseStoryboardPlanResponse(reply(9),'grid9',draft,[])
  assert.equal(planned[0].prompt,'起点')
  assert.equal(planned[4].prompt,'动作 5')
  assert.deepEqual(planned[8],draft.items[8])
  assert.deepEqual(before,draft)
})

test('regenerating frame 5 invalidates only dependent results and updates the grid signature', () => {
  let d = story.createDefaultStoryboardState().modes.grid9
  for (const [index,item] of d.items.entries()) {
    d = story.applyItemImageResult(d,item.id,version(String(index+1),story.findPreviousConfirmedImage(d.items,index)?.path))
  }
  const old = story.getGrid9SlotSignature(d.items)
  const key = d.items[4].id
  d = story.applyItemImageResult(d,key,version('new','4'))
  assert.deepEqual(story.getOrderedOutputImages(d),['1','2','3','4','new','6','7','8','9'])
  assert.notEqual(story.getGrid9SlotSignature(d.items),old)
  assert.deepEqual(story.computePendingItemIds(d,'stale',true).targetIds,d.items.slice(5).map(i=>i.id))
  assert.equal(story.computePendingItemIds(d,'all',true).targetIds.length,0)
  assert.equal(story.getGrid9SlotSignature(story.restoreItemVersion(d,key).items),old)
  const picked = story.toggleVideoPick([d.items[8].id],key)
  assert.deepEqual(story.swapVideoPick(picked),[key,d.items[8].id])
})

test('reference validation includes planned continuity before the first request', () => {
  const state = story.createDefaultStoryboardState()
  state.mode = 'grid9'
  const ids = state.modes.grid9.items.slice(0,2).map(i=>i.id)
  assert.equal(story.validateGenerationReferences({name:'demo',transport:'http'}, 'dall-e-3',state,ids,[],[],{willUseContinuity:true}).ok,false)
  assert.equal(story.validateGenerationReferences({name:'demo',transport:'http'}, 'dall-e-3',state,ids,[],[]).ok,true)
  const refs = story.resolveItemReferences(state,state.modes.grid9.items[0],['a','a'],['b'],{continuityPath:'c'})
  assert.deepEqual(refs.allPaths,['a','b','c'])
})

test('storyboard exposes separate script, subject and style inputs and a unified mixed output', () => {
  const ports = canvasPorts({ type:'specialistNode', data:{kind:'smart_storyboard'} })
  assert.deepEqual(ports.inputs,['image','image:style','prompt'])
  assert.deepEqual(ports.outputs,['mixed'])
  assert.ok(canvasPortMatches('mixed','video-input'))
  assert.ok(canvasPortMatches('mixed','chat-input'))
  assert.ok(canvasPortMatches('mixed','media'))
  assert.ok(canvasPortMatches('mixed','visual'))
  assert.ok(canvasPortMatches('mixed','video'))
  assert.ok(canvasPortMatches('mixed','paint-input'))
})


test('side outputs keep slots when tasks finish out of order and follow restored versions', () => {
  const draft = story.createDefaultStoryboardState().modes.grid9
  const id = draft.items[5].id
  const sixth = story.applyItemImageResult(draft, id, version('six.png'))
  const first = story.applyItemImageResult(sixth, draft.items[0].id, version('one.png'))
  assert.deepEqual(story.storyboardOutputs(sixth, draft).map(i => i.index), [5])
  assert.deepEqual(story.storyboardOutputs(first, sixth).map(i => i.index), [0])
  assert.deepEqual(story.storyboardOutputs(first).map(i => i.index), [0, 5])
  assert.deepEqual(story.storyboardOutputs(first, first), [])
  const edited = story.applyItemImageResult(first, id, version('new.png'))
  const restored = story.restoreItemVersion(edited, id, 0)
  assert.deepEqual(story.storyboardOutputs(restored, edited).map(i => i.path), ['six.png'])
})

test('generated UUID and random asset filenames are stripped instead of polluting subject names', async () => {
  const {
    cleanAssetName,
    formatWorkshopSubjectName,
    isGeneratedAssetName,
    parseWorkshopSubjectName,
  } = await import('../src/views/canvas/video/workshopMentions.ts')
  assert.equal(isGeneratedAssetName('4726ae53-5913-41ca-9a11-111111111111'), true)
  assert.equal(isGeneratedAssetName('img_a8f91c2b3d4e'), true)
  assert.equal(isGeneratedAssetName('20261228191006'), true)
  assert.equal(isGeneratedAssetName('男主'), false)
  assert.equal(isGeneratedAssetName('实验室'), false)
  assert.equal(cleanAssetName('4726ae53-5913-41ca-9a11-111111111111'), '')
  assert.equal(cleanAssetName('外星人'), '外星人')
  assert.deepEqual(parseWorkshopSubjectName('商品 ·'), { role: '商品', name: '' })
  assert.deepEqual(parseWorkshopSubjectName('商品·'), { role: '商品', name: '' })
  assert.deepEqual(parseWorkshopSubjectName('商品 · 商品 ·'), { role: '商品', name: '' })
  assert.deepEqual(parseWorkshopSubjectName('角色 · 男主'), { role: '人物', name: '男主' })
  assert.equal(formatWorkshopSubjectName('商品', ''), '商品 ·')
  assert.equal(formatWorkshopSubjectName('商品', '红色年历'), '商品 · 红色年历')
})
