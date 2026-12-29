import test from 'node:test'
import assert from 'node:assert/strict'
import { arrangeDirectVideos, arrangeWorkshop } from '../src/views/canvas/stage/workshopLayout.ts'
import { normalizeStoryboardState, stripStoryboardTransientForCopy } from '../src/views/canvas/video/canvasStoryboardModel.ts'
import { workshopVideoPrompt } from '../src/views/canvas/video/workshopMentions.ts'
import { addWorkshopReferences, workshopInput, workshopTargets, clipPending, workshopVisionError, workshopVisionIssue } from '../src/views/canvas/video/workshopPlan.ts'

test('仅有待识别商品时需要识图配置，保存后仍使用所选平台和模型', () => {
  const textModel = { providerId: 'vision', model: 'vision-model' }
  assert.deepEqual(normalizeStoryboardState({ ...story(), textModel }).textModel, textModel)
  assert.equal(workshopVisionIssue(2, textModel), '')
  assert.equal(workshopVisionIssue(0, {}), '')
  assert.match(workshopVisionIssue(1, { providerId: 'vision', model: ' ' }), /更多设置/)
  assert.match(workshopVisionIssue(1, { model: 'vision-model' }), /识图/)
})

test('识图 404 指明步骤和平台模型，其他错误保留原始原因', () => {
  const detail = '对话接口返回 404：Resource not found'
  const error = workshopVisionError('商品图 2 识别', '平台 A / 模型 B', detail)
  assert.match(error, /商品图 2 识别失败（平台 A \/ 模型 B）.*更多设置.*接口地址/)
  assert.ok(error.endsWith(detail))
  assert.equal(workshopVisionError('动作描述生成', 'A', Error('额度不足')), '动作描述生成失败（A）。额度不足')
})

test('直出视频按镜头顺序排成两列，重试不漂移，长卡片撑开整行', () => {
  const items = [1,2,3,4,5].map(id => ({ id: String(id) }))
  const source = { id:'w', position:{x:0,y:0}, data:{story:{modes:{film:{items}}}} }
  const cards = items.map(({id}) => ({id, position:{x:1200,y:Number(id)*720},
    data:{kind:'video',workshopDirect:true,workshopOwner:'w',workshopRow:id}}))
  const nodes = arrangeDirectVideos([source,...cards.reverse()], 'w')
  const positions = list => items.map(item => list.find(n => n.id === item.id).position)
  const [a,b,c,d,e] = positions(nodes)
  assert.ok(a.x < b.x && a.y < c.y && c.y < e.y)
  assert.equal(a.y,b.y)
  assert.equal(c.y,d.y)
  assert.equal(a.x,c.x)
  assert.equal(a.x,e.x)
  assert.equal(b.x,d.x)
  assert.deepEqual(positions(arrangeDirectVideos(nodes,'w')), positions(nodes))
  const obstacle = {id:'other',position:c,data:{},width:500,height:300}
  const resized = arrangeDirectVideos([obstacle,...nodes.map(n => n.id === '2'
    ? {...n, measured:{width:420,height:740}} : n)], 'w')
  const [first,second,third,fourth] = positions(resized)
  assert.ok(first.x > c.x + obstacle.width)
  assert.ok(third.y > second.y + 740)
  assert.equal(first.x,third.x)
  assert.equal(second.x,fourth.x)
  assert.equal(resized[0],obstacle)
})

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

test('新增参考图默认应用到每个未锁定镜头，保留逐镜取消的旧图', () => {
  const s = story()
  const rows = s.modes.film.items
  rows[1].subjectIds = []
  rows[2].locked = true
  const next = rows.map(row => addWorkshopReferences(row, ['q', 'scene']))
  assert.deepEqual(next.map(row => row.subjectIds), [['p','q','scene'], ['q','scene'], ['p']])
  assert.equal(addWorkshopReferences(next[0], ['q']), next[0])
  assert.equal(next[2], rows[2])
})

test('未命名商品与场景按实际图片排序，图像和视频都保留商品特征', async () => {
  const {buildItemImagePrompt, resolveItemReferences} = await import('../src/views/canvas/video/canvasStoryboardModel.ts')
  const s = story()
  s.subjects[0].name = '商品 ·'
  s.subjects[1].name = '场景 ·'
  s.movie.direct = true
  s.productProfiles = [{path:'p.png',description:'底部蓝色格纹'}]
  const [row] = s.modes.film.items
  row.subjectIds.push('q')
  const video = workshopInput(s,row,'auto',[],[])
  const still = buildItemImagePrompt(s,row,0,resolveItemReferences(s,row,[],[]))
  for (const prompt of [video.request, still]) {
    assert.match(prompt,/@图片1 商品 底部蓝色格纹/)
    assert.match(prompt,/@图片2 仅参考背景/)
  }
  const reordered = workshopVideoPrompt(video.workshopRawPrompt,video.workshopLabels,['q.png','p.png'])
  assert.match(reordered,/@图片2 商品/)
  assert.match(reordered,/@图片1 仅参考背景/)
  row.subjectIds=['q']
  assert.equal(workshopInput(s,row,'auto',[],[]).request,row.videoPrompt)
})

test('严格首帧审批随版本及参考素材失效，单图模式不会夹带场景或尾帧', async () => {
  const {productFrameKey,approvedFrame} = await import('../src/views/canvas/video/workshopPlan.ts')
  const s = story()
  s.movie.strictProduct = true
  const [row] = s.modes.film.items
  assert.equal(approvedFrame(s,row),'')
  row.imageHistory[0].approvedProductFrame = productFrameKey(s,row)
  const restored = normalizeStoryboardState(JSON.parse(JSON.stringify(s)))
  const current = restored.modes.film.items[0]
  assert.equal(approvedFrame(restored,current),'1.png')
  assert.deepEqual(workshopInput(restored,current,'keyframes',[],[]).videoKeyframes,['1.png',''])
  assert.deepEqual(workshopInput(restored,current,'image',[],['style.png']).videoReferences,['1.png'])
  current.subjectIds.push('q')
  assert.equal(approvedFrame(restored,current),'')
  row.imageHistory[0].path='new.png'
  assert.equal(approvedFrame(s,row),'')
})


test('工坊旧版七组图视频收紧并对齐，高卡片撑开行距，单独拖开的节点保留位置', () => {
  const items = Array.from({length:7}, (_,i) => ({id:String(i)}))
  const source = {id:'w',position:{x:0,y:150},measured:{width:1080,height:1100},data:{story:{modes:{film:{items}}}}}
  const cards = items.flatMap(({id}, i) => {
    const data = {workshopOwner:'w',workshopRow:id}
    return [
      {id:'p'+id,type:'paintNode',position:{x:1200,y:i*720},data},
      {id:'v'+id,position:{x:1800,y:i*720},data:{...data,kind:'video'}},
    ]
  })
  const compact = nodes => arrangeWorkshop(nodes,'w',false)
  const result = compact([source,...cards])
  assert.equal(result[2].position.x-result[1].position.x,460)
  assert.equal(result[14].position.y-result[1].position.y,6*440)
  assert.equal((result[1].position.y+result[14].position.y+400)/2,700)
  const measured = compact(result.map(n => n.data.workshopOwner ? {...n,measured:{width:300,height:300}} : n))
  assert.equal(measured[7].position.y+150,700)
  assert.deepEqual(compact(result),result)
  const moved = {...result[14],position:{x:5000,y:3000}}
  const resized = compact(result.map(n => n.id === 'v6' ? moved : n.id === 'p0'
    ? {...n,measured:{width:500,height:630}} : n))
  assert.equal(resized[2].position.x-resized[1].position.x,540)
  assert.equal(resized[3].position.y-resized[1].position.y,670)
  assert.equal(resized[4].position.y,resized[3].position.y)
  assert.equal((resized[1].position.y+resized[12].position.y+400)/2,700)
  assert.equal(resized[14],moved)
  assert.deepEqual(compact(resized),resized)
})
