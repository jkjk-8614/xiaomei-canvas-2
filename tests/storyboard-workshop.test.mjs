import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeStoryboardState, stripStoryboardTransientForCopy } from '../src/views/canvas/video/canvasStoryboardModel.ts'
import { workshopVideoPrompt } from '../src/views/canvas/video/workshopMentions.ts'
import { workshopInput, workshopTargets, clipPending } from '../src/views/canvas/video/workshopPlan.ts'

function story() {
  return normalizeStoryboardState({ mode:'film', movie:{ mode:'keyframes', parallel:3 },
    subjects:[{id:'p',imagePaths:['p.png']},{id:'q',imagePaths:['q.png']}],
    modes:{ film:{ items:[1,2,3].map(n => ({ id:String(n), prompt:'静态'+n, videoPrompt:'运动'+n,
      subjectIds:['p'], duration:5, imageHistory:[{path:n+'.png'}] })) } } })
}

test('每镜仅取自己的图片，首尾帧按相邻镜号配对，多参考图按角色筛选', () => {
  const s = story()
  const [first,,last] = s.modes.film.items
  const input = mode => workshopInput(s, first, mode, ['p.png','q.png'], ['style.png'])
  assert.deepEqual(input('image').videoReferences,['1.png'])
  assert.equal(input('image').request,'运动1')
  assert.deepEqual(input('text').videoReferences,[])
  assert.deepEqual(input('auto').videoReferences,['1.png','p.png','style.png'])
  assert.deepEqual(input('keyframes').videoKeyframes,['1.png','2.png'])
  assert.deepEqual(workshopInput(s,last,'keyframes',[],[]).videoKeyframes,['3.png',''])
})

test('勾选、锁定、跳过成片、在途任务和副本互不影响', () => {
  const s = story()
  const rows = s.modes.film.items
  rows[0].clip = { videoStatus:'SUCCEEDED', resultPath:'a.mp4' }
  rows[1].clip = { videoStatus:'RUNNING', videoTask:{ id:'test',providerId:'local',queued:true } }
  assert.deepEqual(workshopTargets(rows,true,true),[rows[2]])
  rows[0].selected = true
  assert.deepEqual(workshopTargets(rows,false,true),[rows[0]])
  rows[0].locked = true
  assert.deepEqual(workshopTargets(rows,false,true),[])
  const restored = normalizeStoryboardState(JSON.parse(JSON.stringify(s)))
  assert.equal(restored.movie.parallel,3)
  assert.ok(clipPending(restored.modes.film.items[1]))
  assert.equal(restored.modes.film.items[0].clip.resultPath,'a.mp4')
  assert.ok(stripStoryboardTransientForCopy(s).modes.film.items.every(row => !row.clip))
})


test('同名人物多视图共享标签，风格图、换序和缺图都按实际图片计数', () => {
  const labels = [
    {role:'人物', name:'男主',path:'face.png'},
    {role:'人物', name:'男主',path:'body.png'},
    {role:'人物', name:'外星人',path:'alien.png'},
    {role:'场景', name:'站台',path:'station.png'},
    {role:'画风', name:'画风',path:'look.png'},
  ]
  assert.equal(workshopVideoPrompt('男主转身看外星人，画风不变', labels, ['voice.wav','body.png','alien.png','face.png','face.png','look.png']),
    '男主@图片1、@图片3转身看外星人@图片2，画风@图片4不变')
  assert.equal(workshopVideoPrompt('男主@图片8转身', labels, ['station.png','face.png']),
    '男主@图片2转身')
  assert.equal(workshopVideoPrompt('转身', labels, []),'转身')
  assert.equal(workshopVideoPrompt('转身', labels, ['首帧.png','alien.png']),'转身')
})

test('参考图直出按镜头重编号，原分镜脚本不写入自动编号', () => {
  const s = story()
  s.movie.direct = true
  s.subjects[0].name = '人物 · 男主'
  const [row] = s.modes.film.items
  row.videoPrompt = '男主转身，画风不变'
  const make = () => workshopInput(s,row,'auto',[],['look.png'])
  assert.equal(make().request,'男主@图片1转身，画风@图片2不变')
  assert.equal(row.videoPrompt,'男主转身，画风不变')
  row.subjectIds=[]
  assert.equal(make().request,'男主转身，画风@图片1不变')
})

test('正文名称就地编号，重复处理、同名前缀和特殊字符不会多插标签', () => {
  const labels = ['男主','男主角','实验室(A)+'].map((name,i)=>({ name, role:'人物', path:i+'.png' }))
  const paths = labels.map(item=>item.path)
  const raw = '男主角在实验室(A)+遇到男主，男主@图8转身。'
  const result = '男主角@图片2在实验室(A)+@图片3遇到男主@图片1，男主@图片1转身。'
  assert.equal(workshopVideoPrompt(raw,labels,paths),result)
  assert.equal(workshopVideoPrompt(result,labels,paths),result)
  assert.equal(workshopVideoPrompt(result,labels,[]),'男主角在实验室(A)+遇到男主，男主转身。')
})
