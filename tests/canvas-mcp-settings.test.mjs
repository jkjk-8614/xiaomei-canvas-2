import assert from 'node:assert/strict'
import { test, after } from 'node:test'
import { createServer } from 'vite'

const server = await createServer({ configFile:false, server:{middlewareMode:true,hmr:false,watch:null}, optimizeDeps:{noDiscovery:true} })
after(() => server.close())
const { handleCanvasRequest } = await server.ssrLoadModule('/src/views/canvas/assistant/canvasMcpTools.ts')

function fixture(type, data, references=0) {
  const ctx = {
    id:'test', title:'画布', catalog:[], referenceCount:()=>references,
    graph:{nodes:[{type,data,id:'a',position:{x:0,y:0}}],edges:[]},
    providers:[
      {id:'api',name:'6789API',transport:'http',baseUrl:'',hasKey:true,models:['gpt-image-2','seedream-5.5','gpt-4o'],modelKinds:{'gpt-4o':'chat'}},
      {id:'local',name:'即梦画布 CLI',transport:'dreamina_canvas',models:['seedream_5.0_pro']},
    ],
    commit(graph){ctx.graph=graph},
    confirm(){throw Error('不应执行生成')},
  }
  return (args,webImage) => {
    const result=handleCanvasRequest({expires:Date.now()+5000,webImage,name:'update_node',args:{canvasId:'test',nodeId:'a',...args}},ctx)
    return {result,saved:ctx.graph.nodes[0].data}
  }
}

test('编辑与扩图按节点能力校验，保留遮罩和素材',()=>{
  const smartEdit={source:'a.png',sourceSize:{width:800,height:1200},strokes:[{}]}
  const change=fixture('paintNode',{smartEdit})
  assert.throws(()=>change({providerId:'即梦',model:'SD5.0Pro'}))
  assert.throws(()=>change({count:2}))
  const {saved}=change({model:'GPT生图',resolution:'原图尺寸',quality:'高'})
  assert.equal(saved.size,'800x1200')
  assert.equal(saved.quality,'high')
  assert.equal(saved.smartEdit,smartEdit)
  const expand=fixture('paintNode',{canvasExpansion:{source:'a.png'}})
  assert.throws(()=>expand({providerId:'即梦'}))
  assert.equal(expand({model:'GPT2',size:'1280x1920'}).saved.size,'1280x1920')
})

test('专用节点各自写入对应字段',()=>{
  const clone=fixture('specialistNode',{kind:'one_click_clone'})
  const settings=clone({model:'SD5.5',analysisModel:'GPT 4o',aspectRatio:'3:4',resolution:'超清'}).saved
  assert.equal(settings.imageModel.model,'seedream-5.5')
  assert.equal(settings.textModel.model,'gpt-4o')
  assert.equal(settings.size,'768x1024')
  assert.equal(settings.renderResolution,'4K')
  const story=fixture('specialistNode',{kind:'smart_storyboard'})
  assert.equal(story({model:'GPT2',aspectRatio:'横版'}).saved.story.ratio,'16:9')
  assert.throws(()=>story({aspectRatio:'19:1'}))
  const batch=fixture('specialistNode',{kind:'batch_gen'})
  assert.equal(batch({size:'1280x1920'}).saved.batchCustomHeight,1920)
  const prompt=fixture('promptNode',{text:'原文'})
  const llm=prompt({model:'gpt-4o',instruction:'润色'}).saved
  assert.equal(llm.textModel.model,'gpt-4o')
  assert.equal(llm.text,'原文')
  assert.equal(llm.request,'润色')
})

test('本机和网页平台匹配，拒绝超量参考图与锁定的模型',()=>{
  const change=fixture('paintNode',{})
  assert.equal(change({providerId:'本地CLI',model:'Seedream 5.0 Pro'}).saved.providerId,'local')
  const web={models:['Seedream 5.5'],ratios:['1:1','3:4']}
  assert.throws(()=>change({providerId:'doubao_web',model:'SD4.0',aspectRatio:'方图'},web))
  assert.equal(change({providerId:'doubao_web',model:'SD5.5',aspectRatio:'方图'},web).saved.doubaoImage.model,'Seedream 5.5')
  assert.throws(()=>fixture('paintNode',{},11)({providerId:'即梦'}),/参考图/)
})

function commerceFixture(){
  const paths=['商品.png','模板.png','赠品.png','另一款.png']
  const ctx={
    id:'test',title:'画布',graph:{nodes:[{id:'src',type:'uploadNode',position:{x:0,y:0},data:{uploadImages:paths.map(path=>({path,label:path}))}}],edges:[]},
    catalog:['batch_gen','one_click_clone','product_retouch'].map(kind=>({kind,title:kind,engineType:'specialistNode'})),
    providers:[{id:'api',name:'6789API',transport:'http',baseUrl:'',hasKey:true,models:['gpt-image-2','gemini-nano-banana-3','gpt-4o'],modelKinds:{'gpt-4o':'chat'}}],
    images:n=>n.id==='src'?paths:[],referenceCount:()=>0,
    commit(graph){ctx.graph=graph;ctx.commits=(ctx.commits??0)+1},
    confirm(){throw Error('禁止自动运行')}
  }
  const plan=steps=>handleCanvasRequest({expires:Date.now()+5000,name:'plan_commerce',args:{canvasId:'test',steps}},ctx)
  return {ctx,plan}
}
const material=(role,...imageIndices)=>({source:'src',role,imageIndices})
const product=material('product',1)
test('八屏淘宝详情页逐屏安排镜头、绑定风格样本，整组一次写入',()=>{
  const {plan,ctx}=commerceFixture()
  const pages=['首屏','痛点','核心卖点','材质','功能','场景','规格','尾屏'].map((scene,i)=>({scene,title:'标题'+i,subject:'镜头'+i}))
  const result=plan([{task:'详情页',inputs:[product,material('style',2)],market:'淘宝',pages,screenCount:8,model:'香蕉3',resolution:'4K',
    text:'统一高级感，商品不变形',modelStyle:'无模特',productName:'茶壶',category:'家居日用'}])
  const data=ctx.graph.nodes[1].data
  assert.equal(ctx.commits,1)
  assert.equal(result.status,'planned')
  assert.equal(data.generationType,'详情页')
  assert.equal(data.market,'淘宝 / 天猫')
  assert.equal(data.batchResolution,'4K')
  assert.equal(data.imageModel.model,'gemini-nano-banana-3')
  assert.equal(data.screens.length,8)
  for(const [i,row] of data.screens.entries()){
    assert.equal(row.detail.reference,'模板.png')
    assert.ok(row.prompt.includes('镜头'+i))
    assert.ok(row.prompt.includes('标题'+i))
    assert.ok(row.prompt.includes('商品不变形'))
  }
  assert.deepEqual(ctx.graph.edges.map(e=>[e.targetHandle,e.screenInputPath]),[['image','商品.png'],['image:reference','模板.png']])
  assert.ok(!JSON.stringify(result).includes('.png'))
})
test('精修、复刻、批量SKU、营销图和多语言主图串并联编排',()=>{
  const {plan,ctx}=commerceFixture()
  const output=plan([
    {task:'白底精修',inputs:[product],preset:'金属 · 自然提质',text:'去瑕疵，保留纹理'},
    {task:'直通车图',inputs:[{source:'$1',role:'product'}],text:'黄金分割，左侧留白'},
    {task:'一款多版',inputs:[product,material('template',2,4)],keepMarks:false},
    {task:'SKU',inputs:[material('product',1,4),material('gift',3),material('style',2)],giftNote:'含赠品',
      pages:[{title:'红',subject:'红款'},{title:'蓝',subject:'蓝款'}]},
    ...['英语','日语'].map(language=>({task:'主图',language,inputs:[product],market:'Amazon',screenCount:3}))
  ])
  const [retouch,ad,clone,sku,en,ja]=ctx.graph.nodes.slice(1)
  assert.equal(output.nodes.length,6)
  assert.equal(ctx.commits,1)
  assert.equal(retouch.data.whiteBackground,true)
  assert.ok(ad.data.extraPrompt.includes('黄金分割'))
  assert.ok(ctx.graph.edges.some(e=>e.source===retouch.id&&e.target===ad.id))
  assert.equal(clone.data.keepMarks,false)
  assert.deepEqual(sku.data.skuItems.map(i=>i.skuImagePath),['商品.png','另一款.png'])
  assert.deepEqual([en.data.textLanguage,ja.data.textLanguage],['英语','日语'])
  assert.equal(en.data.market,'亚马逊 · 主图组')
})
test('角色、屏数、版本、配对、顺序错误均回滚整套方案',()=>{
  for(const invalid of [
    {task:'SKU',inputs:[product,material('template',2)]},
    {task:'逐一配对',inputs:[product,material('template',2,3)]},
    {task:'精修',inputs:[material('product',99)]},
    {task:'主图',inputs:[product],model:'不存在'},
    {task:'海报',inputs:[{source:'$3',role:'product'}]},
    {task:'详情页',inputs:[product],screenCount:2,pages:[{subject:'一个镜头'}]}
  ]){
    const {plan,ctx}=commerceFixture()
    assert.throws(()=>plan([{task:'主图',inputs:[product]},invalid]))
    assert.equal(ctx.commits,undefined)
    assert.equal(ctx.graph.nodes.length,1)
  }
})

test('商品分析用对话模型，只把文案和指定原图传给详情页',()=>{
  const {plan,ctx}=commerceFixture()
  plan([{task:'卖点提炼',model:'gpt-4o',inputs:[product]},
    {task:'详情页',inputs:[product,{source:'$1',role:'copy'}],model:'香蕉3',screenCount:8}])
  const [,analysis,batch]=ctx.graph.nodes
  assert.equal(analysis.type,'chatNode')
  assert.equal(analysis.data.downstreamMode,'text_only')
  assert.equal(analysis.data.model,'gpt-4o')
  assert.equal(batch.data.imageModel.model,'gemini-nano-banana-3')
  assert.deepEqual(ctx.graph.edges.map(e=>e.targetHandle),['chat-input','image','prompt'])
  assert.equal(ctx.graph.edges[0].screenInputPath,'商品.png')
  assert.equal(ctx.graph.edges[2].source,analysis.id)
})

test('workflow orders shared prerequisites once, ignores result links, and rejects cycles',async()=>{
  const {workflowOrder}=await server.ssrLoadModule('/src/views/canvas/workflow/canvasWorkflowRun.ts')
  const source={id:'source',type:'specialistNode',data:{kind:'product_retouch'}}
  const nodes=[source,...['a','b'].map(id=>({id,type:'paintNode',data:{}}))]
  const edges=['a','b'].map(target=>({source:'source',target,sourceHandle:'image'}))
  const order=(ids,hasOutput=false)=>workflowOrder({nodes,edges},ids,()=>hasOutput).map(n=>n.id)
  assert.deepEqual(order(['b','a']),['source','b','a'])
  assert.deepEqual(order(['b','a'],true),['b','a'])
  assert.deepEqual(order(['b','source','a'],true),['source','b','a'])
  edges.push({source:'a',target:'source'})
  assert.throws(()=>order(['a']),/循环/)
  edges.pop()
  nodes[1].data.retouchRunId='previous'
  assert.deepEqual(order(['a']),['a'])
  source.data={kind:'batch_loop'}
  edges.shift()
  assert.deepEqual(order(['source']),['b'])
  assert.deepEqual(order(['b','source']),['b'])
})
