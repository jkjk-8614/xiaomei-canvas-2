import { test } from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'vite'
import { chromium } from 'playwright-core'

test('Codex operates the visible canvas, confirms generation and disconnects on exit', async t => {
  const bundle = await build({ configFile:false, define:{'process.env.NODE_ENV':'"production"'}, logLevel:'error',
    plugins:[{name:'stage-fixture',enforce:'pre',transform(code,id){
      if(id.endsWith('/CanvasStage.tsx')) return code.replace('run={node => {', 'run={node => { window.lastRun=node; (window.runs ??= []).push(node.id); return;') + `
        import {createRoot} from 'react-dom/client'
        import {ReactFlowProvider} from '@xyflow/react'
        import {paintRequest} from './paint/paintRequest'
        import '../../theme.css'
        import '../../App.css'
        import '../../index.css'
        import '../../DesktopLayout.css'
        const fixtureProviders = [
          {id:'test',name:'GPT',baseUrl:'',transport:'http',models:['gpt-image-2'],hasKey:true},
          {id:'fruit',name:'图片平台',baseUrl:'',transport:'http',models:['gemini-nano-banana-3','nano-banana-2','nano-banana-2.1','seedance2_5'],hasKey:true,modelKinds:{seedance2_5:'video'}},
          {id:'web',name:'Flow',baseUrl:'',transport:'flow',models:['Nano Banana 3'],hasKey:true},
          {id:'api',name:'6789API',baseUrl:'',transport:'http',models:['seedream-5.5','gpt-4o'],hasKey:true,modelKinds:{'gpt-4o':'chat'}}
        ]
        useWorkbench.setState({tab:'canvas',providers:fixtureProviders})
        window.paintTask = () => paintRequest(window.lastRun.data, fixtureProviders, [], ['frame.png'])
        window.paintSize = () => paintRequest(window.lastRun.data, [{id:'test', baseUrl:'', transport:'http', models:['gpt-image-2']}], [], ['frame.png']).then(task=>task.params.size)
        const root = createRoot(document.getElementById('root'))
        window.renderStage = (visible, nodes = []) => root.render(
          <ReactFlowProvider><CanvasStageInner key={nodes[0]?.id ?? 'empty'} canvas={{id:'test',title:'测试画布'}} initialGraph={{nodes,edges:[]}} visible={visible} onBack={()=>{}} /></ReactFlowProvider>)
      `
    }}],build:{write:false,lib:{entry:'src/views/canvas/CanvasStage.tsx',name:'stage',formats:['iife']}}})
  const browser = await chromium.launch({executablePath:chromium.executablePath()})
  t.after(()=>browser.close())
  const page = await browser.newPage({viewport:{width:1240,height:800}})
  page.setDefaultTimeout(4000)
  page.on('pageerror', e=>console.error(e.message))
  await page.route('https://preview.local/**',route=>route.fulfill({contentType:'text/html',
    body:'<!doctype html><div class="shell" style="display:block"><div id="root" class="main desktop-page-canvas main-canvas-bleed" style="height:100vh;width:100vw;position:relative"></div></div>'}))
  await page.goto('https://preview.local/')
  for(const item of [bundle].flat()[0].output){
    if(item.type==='chunk') await page.addScriptTag({content:item.code})
    else if(item.fileName.endsWith('.css')) await page.addStyleTag({content:item.source})
  }
  await page.evaluate(()=>{
    const chats = new Map()
    let active
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = {unregisterListener(){}}
    window.__TAURI_INTERNALS__ = {
      metadata:{currentWindow:{label:'main'},currentWebview:{label:'main'}},
      transformCallback:()=>1, convertFileSrc:()=>'', invoke:async (name, args)=>{
        window.jobs ??= []
        if(name==='protect_canvas_images') return args.items.map(({path})=>({path,missing:false}))
        if(name==='create_task'){
          const id=crypto.randomUUID()
          const status=window.nextStatus || 'succeeded'
          window.nextStatus=null
          const t={...args.input,id,status,resultPaths:status==='succeeded'?[id+'.png']:[],createdAt:Date.now(),updatedAt:Date.now(),error:status==='failed'?'模拟失败':undefined}
          window.jobs.push(t)
          return structuredClone(t)
        }
        if(name==='canvas_video_sheet'){
          window.sheetSource=args.path
          return {path:'sheet.jpg',seconds:12,times:Array.from({length:12},(_,i)=>i),columns:3}
        }
        if(name==='run_canvas_chat_stream'){
          window.analysis=args.input
          return {reply:'沿产品外轮廓向前推镜',cancelled:false,model:'gpt-4o'}
        }
        if(name==='export_canvas_timeline'){
          window.exportInput=args.input
          return 'export.mp4'
        }
        if(name==='submit_video_workbench_job'){
          window.videoInput=args.input
          return {id:'mock-video',status:'succeeded',resultPath:'result.mp4'}
        }
        if(name==='list_tasks') return structuredClone(window.jobs)
        if(name==='get_task'||name==='cancel_task'){
          const t=window.jobs.find(t=>t.id===args.id)
          if(name==='cancel_task') t.status='cancelled'
          if(name==='get_task' && window.finishOnPoll){
            t.status='succeeded';t.resultPaths=[t.id+'.png'];window.finishOnPoll=false
          }
          return structuredClone(t)
        }
        if(name==='canvas_image_size') return [800,1200]
        if(name==='read_image_data_url') {
          window.readPath=args.path
          const canvas=document.createElement('canvas')
          canvas.width=640
          const ctx=canvas.getContext('2d')
          ctx.fillStyle=args.path==='second.png'?'blue':'red'
          ctx.fillRect(0,0,640,150)
          return canvas.toDataURL()
        }
        if(name==='canvas_codex_delete_chat'){
          if(args.canvasId!=='test'||args.active!==active||!chats.delete(args.chatId)) throw Error('invalid chat')
          if(active===args.chatId) active=Array.from(chats.keys()).at(-1)
        }
        if(name==='canvas_codex_history'||name==='canvas_codex_delete_chat'){
          if(args.create||!active){
            active=crypto.randomUUID()
            chats.set(active,{messages:[],draft:''})
          }else if(args.select)active=args.select
          return {...chats.get(active),active,chats:Array.from(chats,([id,c])=>({id,title:c.messages[0]?.text,updated:Date.now()}))}
        }
        if(name==='canvas_codex_save') chats.set(args.chatId,structuredClone(args))
        if(name==='canvas_mcp_start'){ window.channel=args.channel; return 'codex mcp add' }
        if(name==='canvas_mcp_reply') window.reply=args.result
        if(name==='canvas_mcp_stop') window.stopped=true
        if(name==='canvas_codex_send' && args.action!=='send'){
          if(args.action==='predict'){
            window.predictionImages=args.images
            window.predictionId=args.predictionId
            window.predicted = [args.model,args.text,args.history.map(m=>m.text)]
            if(args.channel===window.panelChannel) throw Error('channel reused')
            const respond=(text,partial=false)=>window.panelChannel.onmessage({type:'prediction',id:args.predictionId,text,partial})
            if(window.delaySuggestion) {
              respond('新的',true)
              window.finishPrediction=()=>respond('新的画面')
            } else respond(window.noSuggestion ? 'NONE' : args.text+'创建一个茶叶包装节点')
          }
          if(args.action==='warm') {
            window.panelChannel=args.channel
            window.warms ??= []
            window.warms.push([args.id,args.chatId,args.history.length,args.text])
          }
          if(args.refresh || args.action==='models') args.channel.onmessage({type:'models',models:window.warms.length>1 ? [] : [
          {model:'one',name:'GPT-6.3-Astra',default:true,effort:'low',levels:['low','high']},
          {model:'two',name:'GPT-6.2-Sol',effort:'medium',levels:['medium','high','max']}]})
          return
        }
        if(name==='canvas_codex_send') {
          window.selection=[args.model,args.effort]
          window.images=args.images
          window.sent=args.text
          window.context=args.history
          if(window.failSend){
            window.failSend=false
            args.channel.onmessage({type:'error',text:'模拟发送失败'})
            return []
          }
          const id=crypto.randomUUID()
          for(const event of [{type:'tool',text:'get_canvas',success:true},{type:'delta',id,text:'当前'},
            {type:'message',id,text:'当前画布为空'},{type:'done'}]) args.channel.onmessage(event)
        }
        return []
      }
    }
    window.renderStage(true)
  })
  const click = name => page.getByRole('button',{ name, exact:true }).click()
  assert.ok((await page.getByRole('button',{name:'连接 MCP'}).boundingBox()).x > 620)
  await click('连接 MCP')
  await page.locator('.xm-codex-picker-trigger').click()
  await page.locator('.xm-codex-model-switch').click()
  await page.getByText('GPT-6.2-Sol',{exact:true}).click()
  const picker=page.locator('.xm-codex-picker-popover')
  const trigger=page.locator('.xm-codex-picker-trigger')
  assert.equal(await picker.isVisible(),false)
  assert.match(await trigger.innerText(),/GPT-6.2-Sol/)
  await trigger.click()
  await page.getByLabel('发消息给 Codex').click()
  assert.equal(await picker.isVisible(),false)
  await trigger.click()
  await page.locator('.xm-codex-model-switch').click()
  await page.keyboard.press('Escape')
  assert.equal(await picker.isVisible(),false)
  await trigger.click()
  const slider=page.locator('.xm-codex-slider-input')
  assert.equal(await slider.inputValue(),'0')
  await slider.press('ArrowRight')
  await page.locator('.xm-codex-picker-trigger').click()
  assert.equal(await picker.isVisible(),false)
  assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('xm.codex.models.v1')).length),2)
  const panel=await page.locator('.xm-codex-panel').boundingBox()
  const stage=await page.locator('.canvas-stage-full').boundingBox()
  assert.ok(panel.x>=-1 && panel.x+panel.width<=stage.x+1 && stage.width>600 && panel.height>700)
  if (process.env.MCP_SCREEN) await page.screenshot({path:process.env.MCP_SCREEN})
  const input=page.getByLabel('发消息给 Codex')
  await input.fill('读画布')
  await input.press('Shift+Enter')
  await input.press('Enter')
  await page.getByText('当前画布为空').waitFor()
  assert.equal(await page.evaluate(()=>window.sent),'读画布')
  assert.deepEqual(await page.evaluate(()=>window.selection),['two','high'])
  const ghost=page.locator('.xm-codex-prediction')
  await ghost.waitFor()
  assert.deepEqual(await page.evaluate(()=>window.predicted),['two','',['读画布','当前画布为空']])
  assert.equal(await input.inputValue(),'')
  await input.press('Escape')
  await ghost.waitFor({state:'hidden'})
  await input.fill('帮我')
  await ghost.waitFor()
  await input.press('Tab')
  assert.equal(await input.inputValue(),'帮我创建一个茶叶包装节点')
  assert.equal(await page.evaluate(()=>window.sent),'读画布')
  await input.fill('未发送的草稿')
  await click('关闭对话并断开 MCP')
  await click('连接 MCP')
  await page.getByText('当前画布为空').waitFor()
  assert.equal(await input.inputValue(),'未发送的草稿')
  await click('新建对话')
  await page.getByText('想在画布上做什么？').waitFor()
  assert.equal(await input.inputValue(),'')
  await input.fill('第二段对话')
  await input.press('Enter')
  await page.getByText('当前画布为空').waitFor()
  assert.deepEqual(await page.evaluate(()=>window.context),[])
  await page.locator('.xm-codex-nav').getByRole('button',{name:/历史记录/}).click()
  if(process.env.MCP_HISTORY_SCREEN)await page.screenshot({path:process.env.MCP_HISTORY_SCREEN})
  await page.getByRole('button',{name:/读画布/}).click()
  await page.getByRole('log').getByText('读画布').waitFor()
  await input.fill('继续')
  await input.press('Enter')
  await page.getByRole('log').getByText('继续').waitFor()
  assert.deepEqual(await page.evaluate(()=>window.context.map(m=>m.text)),['读画布','当前画布为空'])
  const warms=await page.evaluate(()=>window.warms)
  assert.equal(warms.length,4)
  assert.ok(warms.every(w=>w[2]===0 && w[3]===''))
  assert.equal(new Set(warms.slice(1).map(w=>w[0])).size,1)
  assert.notEqual(warms[1][1],warms[2][1])
  assert.equal(warms[1][1],warms[3][1])
  assert.deepEqual(await page.evaluate(()=>window.selection),['two','high'])
  await page.locator('.canvas-fullscreen').focus()
  const call = (name,args={})=>page.evaluate(({name,args})=>{
    window.reply=null
    window.channel.onmessage({name,args:{canvasId:'test',...args},expires:Date.now()+5000,requestId:'r'})
    return window.reply
  },{name,args})
  assert.ok((await call('get_canvas',{canvasId:'other'})).error)
  const a=(await call('create_node',{kind:'prompt',text:'产品照'})).data
  const b=(await call('create_node',{kind:'paint',text:'白底'})).data
  assert.deepEqual((await call('get_canvas',{selectedOnly:true})).data.nodes.map(n=>n.id),[b.id])
  await call('connect_nodes',{source:a.id,target:b.id})
  assert.ok((await call('connect_nodes',{source:b.id,target:a.id})).error)
  const updated=await call('update_node',{nodeId:a.id,text:'水杯',x:300})
  assert.equal(updated.data.position.x,300)
  const graph=(await call('get_canvas')).data
  assert.equal(graph.catalog.find(entry=>entry.kind==='one_click_clone').title,'一键复刻')
  assert.equal(graph.catalog.find(entry=>entry.kind==='batch_gen').createAs,'batch_gen')
  assert.equal(graph.catalog.find(entry=>entry.kind==='smart_chat').createAs,'chat')
  assert.equal(graph.nodes[0].canRun,false)
  assert.equal(graph.nodes[0].text,'水杯')
  assert.equal(graph.edges.length,1)
  await page.keyboard.press('Control+z')
  await page.waitForFunction(()=>{
    window.channel.onmessage({name:'get_canvas',args:{canvasId:'test'},expires:Date.now()+5000,requestId:'read'})
    return window.reply.data.nodes[0]?.text==='产品照'
  })
  assert.equal((await call('run_node',{nodeId:b.id})).data.status,'awaiting_user_confirmation')
  await page.getByText('确认运行',{exact:true}).waitFor()
  assert.ok((await call('update_node',{nodeId:a.id,text:'禁止'})).error)
  await click('取消')
  await page.waitForFunction(()=>!document.querySelector('dialog.canvas-codex pre'))
  assert.equal((await call('run_node',{nodeId:b.id})).data.status,'awaiting_user_confirmation')
  await click('确认运行')
  const chat=(await call('create_node',{kind:'chat',text:'描述产品'})).data
  assert.equal((await call('run_node',{nodeId:chat.id})).data.status,'dispatched')
  assert.deepEqual(await page.evaluate(()=>window.runs),[b.id,chat.id])
  assert.equal(await page.locator('dialog.canvas-codex[open]').count(),0)
  await page.evaluate(()=>localStorage.setItem('xiaomei.canvas.paint-defaults',JSON.stringify({paintResolution:'4K',paintRatio:'match_input'})))
  const square=(await call('create_node',{kind:'paint',text:'保持相框9:16',aspectRatio:'1:1'})).data
  assert.equal(square.aspectRatio,'1:1')
  assert.equal(square.size,'4096x4096')
  assert.equal((await call('run_node',{nodeId:square.id})).data.status,'dispatched')
  assert.equal(await page.evaluate(()=>window.paintSize()),'4096x4096')
  const inferred=(await call('create_node',{kind:'paint',text:'一张1：1正方形电商主图，相框宽高9:16'})).data
  assert.equal(inferred.size,'4096x4096')
  assert.ok((await call('update_node',{nodeId:a.id,aspectRatio:'1:1'})).error)
  assert.ok((await call('update_node',{nodeId:b.id,aspectRatio:'0:0'})).error)
  const fixed=(await call('update_node',{nodeId:b.id,aspectRatio:'1:1'})).data
  assert.equal(fixed.text,'白底')
  assert.equal(fixed.aspectRatio,'1:1')
  const catalog=(await call('get_canvas')).data.imageProviders
  assert.deepEqual(catalog.find(p=>p.providerId==='api').models.map(m=>m.model),['seedream-5.5'])
  const photo=(await call('create_node',{kind:'paint',text:'保留人物',model:'SD5.5',resolution:'4K',aspectRatio:'3:4',count:2})).data
  assert.equal(photo.providerId,'api')
  assert.equal(photo.model,'seedream-5.5')
  assert.equal(photo.size,'2480x3312')
  await call('run_node',{nodeId:photo.id})
  const task=await page.evaluate(()=>window.paintTask())
  assert.equal(task.model,photo.model)
  assert.equal(task.params.size,photo.size)
  assert.equal(task.params.n,2)
  for(const invalid of [{model:'gpt-4o'},{model:'missing'},{quality:'high'},{size:'128x512'},
    {size:'1200x1600',resolution:'4K'},{resolution:'8K'},{count:1.5},{providerId:'test',model:'sd5.5'}])
    assert.ok((await call('update_node',{nodeId:photo.id,...invalid})).error)
  assert.deepEqual((await call('get_canvas')).data.nodes.find(n=>n.id===photo.id),photo)
  const custom=(await call('update_node',{nodeId:photo.id,model:'gpt-image-2',quality:'high',size:'1200×1600'})).data
  assert.equal(custom.text,'保留人物')
  assert.equal(custom.quality,'high')
  assert.equal(custom.size,'1200x1600')
  assert.equal((await call('update_node',{nodeId:photo.id,aspectRatio:'7:5'})).data.aspectRatio,'7:5')
  assert.equal((await call('update_node',{nodeId:photo.id,aspectRatio:'match_input'})).data.aspectRatio,'match_input')
  const copied = (await call('create_node',{kind:'paint',text:'蓝底',copyFrom:photo.id})).data
  assert.equal(copied.text,'蓝底')
  assert.equal(copied.aspectRatio,'match_input')
  assert.equal(copied.count,2)
  assert.equal(copied.quality,'high')
  const both = [photo.id,copied.id]
  const batchChange = (await call('update_node',{nodeIds:both,model:'豆包5.5',resolution:'高清',aspectRatio:'竖版',count:3})).data
  assert.deepEqual(batchChange.nodes.map(n=>[n.model,n.resolution,n.aspectRatio,n.count]),Array(2).fill(['seedream-5.5','2K','9:16',3]))
  assert.ok((await call('update_node',{nodeIds:[photo.id,a.id],resolution:'4K'})).error)
  assert.equal((await call('get_canvas')).data.nodes.find(n=>n.id===photo.id).resolution,'2K')
  assert.ok((await call('update_node',{nodeId:photo.id,model:'香蕉3'})).error)
  const banana=(await call('update_node',{nodeId:photo.id,providerId:'图片平台',model:'香蕉3',outputFormat:'transparent_png',resolution:'8K'})).data
  assert.equal(banana.model,'gemini-nano-banana-3')
  assert.equal(banana.outputFormat,'transparent_png')
  assert.equal((await call('update_node',{nodeId:photo.id,model:'香蕉2'})).data.model,'nano-banana-2')
  const flow=(await call('update_node',{nodeId:photo.id,providerId:'网页',model:'香蕉3',thinking:'high',resolution:'1K'})).data
  assert.equal(flow.thinking,'high')
  assert.ok((await call('update_node',{nodeId:photo.id,resolution:'4K'})).error)
  assert.equal((await call('update_node',{nodeId:photo.id,model:'GPT2',quality:'high',aspectRatio:'方图'})).data.model,'gpt-image-2')
  const changedChat=(await call('update_node',{nodeId:chat.id,model:'GPT 4o',temperature:0.4,maxTokens:1024,maxContextTurns:12,downstreamMode:'text_only'})).data
  assert.equal(changedChat.model,'gpt-4o')
  assert.equal(changedChat.multiTurn,true)
  assert.equal(changedChat.temperature,0.4)
  assert.ok((await call('update_node',{nodeId:chat.id,model:'seedream-5.5'})).error)
  assert.ok((await call('update_node',{nodeId:chat.id,temperature:3})).error)
  const clip=(await call('create_node',{kind:'video',text:'镜头推进',model:'Seedance 2.5',duration:10,videoMode:'image',aspectRatio:'横版',resolution:'1080p',lockCamera:true})).data
  assert.equal(clip.model,'seedance2_5')
  assert.equal(clip.duration,10)
  assert.equal(clip.lockCamera,true)
  assert.equal(clip.canRun,true)
  assert.equal((await call('run_node',{nodeId:clip.id})).data.status,'awaiting_user_confirmation')
  await click('取消')
  await page.waitForFunction(()=>!document.querySelector('dialog.canvas-codex pre'))
  assert.ok((await call('update_node',{nodeId:clip.id,duration:90})).error)
  await page.evaluate(()=>localStorage.removeItem('xiaomei.canvas.paint-defaults'))
  await page.evaluate(()=>{window.stopped=false;window.renderStage(false)})
  await page.waitForFunction(()=>window.stopped)
  await page.evaluate(()=>window.renderStage(true))
  await click('连接 MCP')
  await page.getByRole('log').getByText('继续').waitFor()

  const nodeIds = []
  for (let i=1;i<=5;i++) nodeIds.push((await call('create_node',{kind:'paint',text:'场景'+i})).data.id)
  for (const invalid of [[],[b.id,b.id],[b.id,'missing']]) {
    assert.ok((await call('run_nodes',{nodeIds:invalid})).error)
  }
  const before = await page.evaluate(()=>window.runs.length)
  assert.equal((await call('run_nodes',{nodeIds})).data.status,'awaiting_user_confirmation')
  assert.deepEqual((await call('get_canvas')).data.awaitingConfirmation,nodeIds)
  await page.getByText(/5 个生图节点/).waitFor()
  await click('取消')
  await page.waitForFunction(()=>!document.querySelector('dialog.canvas-codex pre'))
  assert.equal(await page.evaluate(()=>window.runs.length),before)
  assert.equal((await call('run_nodes',{nodeIds})).data.status,'awaiting_user_confirmation')
  await click('确认运行')
  assert.deepEqual(await page.evaluate(n=>window.runs.slice(n),before),nodeIds)

  const openHistory=()=>page.locator('.xm-codex-nav').getByRole('button',{name:/历史记录/}).click()
  const rows=page.locator('.xm-codex-chat-row')
  async function removeChat(row, accept) {
    await row.hover()
    page.once('dialog', d => accept ? d.accept() : d.dismiss())
    await row.getByRole('button',{name:'删除对话'}).click()
  }
  await input.fill('保留草稿')
  await openHistory()
  const other=rows.filter({hasText:'第二段对话'})
  await removeChat(other,false)
  assert.equal(await rows.count(),2)
  await removeChat(other,true)
  await other.waitFor({state:'detached'})
  await rows.getByRole('button',{name:/读画布/}).click()
  assert.equal(await input.inputValue(),'保留草稿')
  await click('新建对话')
  await input.fill('临时草稿')
  assert.equal((await call('run_node',{nodeId:b.id})).data.status,'awaiting_user_confirmation')
  await click('取消')
  await openHistory()
  await removeChat(rows.filter({hasText:'临时草稿'}),true)
  await input.waitFor()
  assert.equal(await input.inputValue(),'保留草稿')
  await openHistory()
  await removeChat(rows.filter({hasText:'读画布'}),true)
  await input.waitFor()
  assert.equal(await input.inputValue(),'')
  await click('关闭对话并断开 MCP')
  await click('连接 MCP')
  await openHistory()
  assert.equal(await rows.count(),1)
  await rows.getByRole('button',{name:/新对话/}).click()
  await input.evaluate(async el=>{
    const blob=await new Promise(resolve=>document.createElement('canvas').toBlob(resolve))
    const data=new DataTransfer()
    data.items.add(new File([blob],'test.png',{type:'image/png'}))
    el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}))
  })
  await page.getByAltText('粘贴1').waitFor()
  await page.waitForFunction(()=>window.predictionImages.length===1)
  assert.match(await page.evaluate(()=>window.predictionImages[0]),/^data:image\/jpeg;base64,/)
  await input.press('Enter')
  await page.waitForFunction(()=>window.images?.length===1)
  assert.match(await page.evaluate(()=>window.images[0]),/^data:image\/jpeg;base64,/)
  await page.evaluate(()=>window.isTauri=true)
  await page.evaluate(()=>window.renderStage(true,['photo.png','second.png'].map((path,i)=>({
    id:'ref'+i,type:'uploadNode',selected:true,position:{x:0,y:i*500},data:{path}
  }))))
  await click('连接 MCP')
  await page.getByAltText('画布选中2').waitFor()
  await input.evaluate(el=>el.blur())
  await page.getByText('正在预测下一句…').waitFor()
  await ghost.waitFor()
  assert.ok(await input.evaluate(el=>document.activeElement!==el))
  assert.equal(await page.evaluate(()=>window.predictionImages.length),2)
  await page.evaluate(()=>window.noSuggestion=true)
  await click('移除画布选中图片2')
  await page.getByText('暂无建议，重新预测').waitFor()
  await page.evaluate(()=>window.noSuggestion=false)
  await click('暂无建议，重新预测')
  await ghost.waitFor()
  await page.getByAltText('画布选中1').waitFor()
  const first=await page.evaluate(async ()=>{
    const img=new Image()
    img.src=window.predictionImages[0]
    await img.decode()
    return {width:img.width,url:img.src,id:window.predictionId}
  })
  assert.equal(first.width,256)
  await page.locator('.react-flow__pane').click({position:{x:50,y:240}})
  await page.getByAltText('画布选中1').waitFor({state:'hidden'})
  await page.locator('.react-flow__node[data-id=ref0]').click()
  await page.getByAltText('画布选中1').waitFor()
  await ghost.locator('kbd').waitFor()
  await page.evaluate(()=>window.delaySuggestion=true)
  await page.locator('.react-flow__node[data-id=ref1]').click()
  await page.waitForFunction(id=>window.predictionId!==id && window.predictionImages.length===1,first.id)
  assert.notEqual(await page.evaluate(()=>window.predictionImages[0]),first.url)
  assert.equal(await ghost.textContent(),'新的')
  await page.evaluate(id=>{
    window.panelChannel.onmessage({type:'prediction',id,text:'旧的画面'})
    window.delaySuggestion=false
  },first.id)
  assert.equal(await ghost.textContent(),'新的')
  await page.evaluate(()=>window.finishPrediction())
  await ghost.locator('kbd').waitFor()
  assert.equal(await ghost.textContent(),'新的画面Tab')
  const secondRequest=await page.evaluate(()=>window.predictionId)
  await page.locator('.react-flow__node[data-id=ref0]').click()
  await ghost.filter({hasText:'创建一个茶叶包装节点'}).waitFor()
  assert.equal(await page.evaluate(()=>window.predictionId),secondRequest)
  await input.fill('图里有什么')
  await input.press('Enter')
  await page.waitForFunction(()=>window.sent==='图里有什么')
  assert.equal(await page.evaluate(()=>window.images.length),1)
  const tray=page.locator('.xm-codex-attachments')
  await tray.waitFor({state:'hidden'})
  await ghost.waitFor()
  assert.deepEqual(await page.evaluate(()=>window.predictionImages),[])
  await page.locator('.react-flow__node[data-id=ref0]').click()
  await tray.getByAltText('画布选中1').waitFor()
  await input.fill('再看一次')
  await click('发送')
  await page.waitForFunction(()=>window.sent==='再看一次')
  assert.equal(await page.evaluate(()=>window.images.length),1)
  await tray.waitFor({state:'hidden'})
  await ghost.waitFor()
  await page.locator('.react-flow__pane').click({position:{x:50,y:240}})
  await page.locator('.react-flow__node[data-id=ref0]').click()
  await tray.getByAltText('画布选中1').waitFor()
  assert.equal(await tray.locator('img').count(),1)
  await click('移除画布选中图片1')
  await tray.waitFor({state:'hidden'})
  await page.locator('.react-flow__node[data-id=ref0]').click()
  await tray.getByAltText('画布选中1').waitFor()
  await click('移除画布选中图片1')
  await tray.waitFor({state:'hidden'})
  await input.fill('纯文字')
  await click('发送')
  await page.waitForFunction(()=>window.sent==='纯文字')
  assert.deepEqual(await page.evaluate(()=>window.images),[])
  await ghost.waitFor()
  assert.ok(await input.evaluate(el=>document.activeElement===el))
  await page.locator('.react-flow__node[data-id=ref1]').click()
  await tray.getByAltText('画布选中1').waitFor()
  assert.equal(await tray.locator('img').first().evaluate(img=>img.parentElement.title),'second.png')
  await page.evaluate(()=>window.failSend=true)
  await input.fill('会失败的消息')
  await click('发送')
  await page.getByText('模拟发送失败').waitFor()
  await tray.getByAltText('画布选中1').waitFor()
  await click('新建对话')
  await tray.getByAltText('画布选中1').waitFor()
  await page.locator('.react-flow__node[data-id=ref0]').click()
  await tray.getByAltText('画布选中1').waitFor()
  assert.equal(await tray.locator('img').first().evaluate(img=>img.parentElement.title),'photo.png')
  await click('移除画布选中图片1')
  await tray.waitFor({state:'hidden'})
  await page.getByRole('checkbox',{name:'AI 预测'}).uncheck()
  await ghost.waitFor({state:'hidden'})

  await page.evaluate(()=>window.renderStage(true,[{
    id:'gallery',type:'uploadNode',selected:true,position:{x:0,y:0},
    data:{path:'1.png',uploadSelection:['1.png'],uploadImages:Array.from({length:12},(_,i)=>({
      path:(i+1)+'.png',label:'图片'+(i+1)
    }))}
  }]))
  await click('连接 MCP')
  await page.getByText('随消息发送 · 12 张').waitFor()
  await tray.getByAltText('画布选中12').waitFor()
  assert.deepEqual(await tray.locator('img').evaluateAll(images=>images.map(img=>img.parentElement.title)),
    Array.from({length:12},(_,i)=>(i+1)+'.png'))
  await page.getByRole('checkbox',{name:'AI 预测'}).check()
  await page.waitForFunction(()=>window.predictionImages.length===12)
  await click('仅选中 1 张')
  await page.waitForFunction(()=>window.predictionImages.length===1)
  assert.equal(await tray.locator('img').count(),1)
  await input.fill('先看第一张')
  await click('发送')
  await page.waitForFunction(()=>window.sent==='先看第一张')
  assert.equal(await page.evaluate(()=>window.images.length),1)
  await tray.waitFor({state:'hidden'})
  await page.locator('.react-flow__pane').click({position:{x:450,y:100}})
  // Select the gallery by its padding without changing which tile is picked.
  await page.locator('.react-flow__node[data-id=gallery] .canvas-upload-grid').click({position:{x:5,y:20}})
  await page.getByText('随消息发送 · 11 张').waitFor()
  assert.equal(await tray.locator('header button').count(),0)
  await click('新建对话')
  await page.getByText('随消息发送 · 12 张').waitFor()
  await click('仅选中 1 张')
  await page.waitForFunction(()=>window.predictionImages.length===1)
  assert.equal(await tray.locator('img').count(),1)
  await click('全部 12 张')
  await tray.getByAltText('画布选中12').waitFor()
  await input.fill('处理整个合集')
  await page.waitForFunction(()=>window.predictionImages.length===12 && window.predicted[1]==='处理整个合集')
  await click('发送')
  await page.waitForFunction(()=>window.sent==='处理整个合集')
  assert.equal(await page.evaluate(()=>window.images.length),12)
  await tray.waitFor({state:'hidden'})
  assert.deepEqual((await call('get_canvas')).data.attachments[11],{source:'gallery',imageIndex:12})
  const pair = async (source, scene) => {
    const target = (await call('create_node',{kind:'paint',text:'图1产品，图2场景'})).data.id
    const link = {source,target}
    await call('connect_nodes',link)
    assert.deepEqual((await call('connect_nodes',{...link,imageIndices:[1,scene]})).data.imageIndices,[1,scene])
    for (const imageIndices of [[],[0,2],[1,1],[1,99]]) {
      assert.ok((await call('connect_nodes',{...link,imageIndices})).error)
    }
    const result = (await call('get_canvas')).data
    assert.deepEqual(result.edges.filter(e=>e.target===target).map(e=>e.imageIndex),[1,scene])
    assert.ok(!JSON.stringify(result).includes('screenInputPath'))
  }
  await pair('gallery',3)
  await page.getByText('2 输入图',{exact:true}).waitFor()
  const planned=await call('plan_commerce',{steps:[{task:'详情页',inputs:[
    {source:'gallery',role:'product',imageIndices:[1]},
    {source:'gallery',role:'style',imageIndices:[3]}],market:'淘宝',screenCount:8,model:'香蕉3',providerId:'fruit',resolution:'4K'}]})
  assert.equal(planned.data?.nodes[0].commerce.pages.length,8,planned.error)
  const detailId=planned.data.nodes[0].id
  const detailNode=page.locator('.react-flow__node[data-id="'+detailId+'"]')
  await detailNode.waitFor({state:'attached'})
  const reread=(await call('get_canvas')).data
  assert.deepEqual(reread.edges.filter(e=>e.target===detailId).map(e=>[e.targetHandle,e.imageIndex]),[['image',1],['image:reference',3]])
  assert.equal(reread.nodes.find(n=>n.id===detailId).settings.resolution,'4K')
  const product={source:'gallery',role:'product',imageIndices:[1]}
  const steps=[{task:'白底精修',inputs:[product],model:'GPT2'},
    {task:'详情页',inputs:[{source:'$1',role:'product'}],model:'GPT2',screenCount:2},
    {task:'一款多版',inputs:[product,{source:'gallery',role:'template',imageIndices:[2]}],model:'GPT2'},
    {task:'SKU',inputs:[product],model:'GPT2'}]
  const request=await call('plan_commerce',{steps,execute:true})
  assert.equal(request.data?.status,'awaiting_user_confirmation',request.error)
  assert.equal(await page.evaluate(()=>window.jobs.length),0)
  const confirmFlow=async status=>{
    await click('确认运行')
    const progress=page.locator('.xm-workflow-progress')
    await page.waitForFunction(()=>document.querySelector('.xm-workflow-progress')?.dataset.status && document.querySelector('.xm-workflow-progress').dataset.status!=='running',null,{timeout:25000})
    assert.equal(await progress.getAttribute('data-status'),status,await progress.textContent())
  }
  await page.evaluate(()=>{window.nextStatus='running';window.finishOnPoll=true})
  await confirmFlow('completed')
  const jobs=await page.evaluate(()=>window.jobs)
  assert.equal(jobs.length,5)
  assert.ok(JSON.stringify(jobs[1]).includes(jobs[0].resultPaths[0]))
  await page.evaluate(()=>window.nextStatus='failed')
  assert.equal((await call('plan_commerce',{steps:steps.slice(0,2),execute:true})).data.status,'awaiting_user_confirmation')
  await confirmFlow('failed')
  assert.equal(await page.evaluate(()=>window.jobs.length),6)
  await page.evaluate(()=>window.nextStatus='running')
  assert.equal((await call('plan_commerce',{steps:steps.slice(0,2),execute:true})).data.status,'awaiting_user_confirmation')
  await click('确认运行')
  await page.waitForFunction(()=>window.jobs.length===7)
  await click('停止工作流')
  await page.locator('.xm-workflow-progress[data-status="cancelled"]').waitFor()
  assert.equal(await page.evaluate(()=>window.jobs[6].status),'cancelled')
  assert.equal((await call('get_canvas')).data.workflowRun.status,'cancelled')
  const movie=(await call('create_node',{kind:'video',text:'镜头推进',model:'Seedance 2.5',duration:10,videoMode:'image'})).data
  const photoId=request.data.nodes[0].id
  assert.ok(!(await call('connect_nodes',{source:photoId,target:movie.id})).error)
  const mixed=await call('run_nodes',{workflow:true,nodeIds:[movie.id,photoId]})
  assert.deepEqual(mixed.data?.nodeIds,[photoId,movie.id],mixed.error)
  await confirmFlow('completed')
  assert.deepEqual(await page.evaluate(()=>window.videoInput.imagePaths),await page.evaluate(()=>window.jobs.at(-1).resultPaths))
  const render=await call('create_node',{kind:'ai_render',text:'棚拍',model:'sd5.5',resolution:'2K'})
  assert.equal(render.data?.canRun,true,render.error)
  const target=render.data.id
  assert.ok((await call('connect_nodes',{source:photoId,target,targetHandle:'image:invalid'})).error)
  assert.equal((await call('connect_nodes',{source:photoId,target,targetHandle:'image'})).data.targetHandle,'image')
  assert.equal((await call('connect_nodes',{source:'gallery',target,targetHandle:'image:style'})).data.targetHandle,'image:style')
  assert.equal((await call('run_node',{nodeId:target})).data.status,'awaiting_user_confirmation')
  await confirmFlow('completed')
  assert.equal(await page.evaluate(()=>window.jobs.at(-1).model),'seedream-5.5')

  await page.evaluate(()=>window.renderStage(true,[
    {id:'clip',type:'uploadNode',selected:true,position:{x:0,y:0},data:{path:'sample.mp4'}}
  ]))
  await click('连接 MCP')
  await tray.getByAltText('视频采样1').waitFor()
  await input.fill('拆解视频')
  await click('发送')
  await page.waitForFunction(()=>window.sent.includes('采样秒数'))
  await tray.waitFor({state:'hidden'})
  assert.equal(await page.evaluate(()=>window.sheetSource),'sample.mp4')
  const videoSteps=[
    {kind:'video_analysis',model:'gpt-4o',inputs:[{source:'clip'}]},
    {kind:'video',text:'棚拍',inputs:[{source:'$1'}],duration:10,aspectRatio:'16:9',videoMode:'text',model:'Seedance 2.5'},
    {kind:'video_timeline',inputs:[{source:'clip',seconds:2,start:1},{source:'$2'}],text:'新品上市',resolution:'720p'}
  ]
  const badPlan=await call('plan_video',{videoSteps:[...videoSteps,{kind:'video_analysis',inputs:[{source:'$9'}]}]})
  assert.ok(badPlan.error)
  assert.equal((await call('get_canvas')).data.nodes.length,1)
  const videoPlan=await call('plan_video',{videoSteps,execute:true})
  assert.equal(videoPlan.data?.status,'awaiting_user_confirmation',videoPlan.error)
  assert.equal(await page.evaluate(()=>window.analysis),undefined)
  await confirmFlow('completed')
  assert.deepEqual(await page.evaluate(()=>window.analysis.imagePaths),['sheet.jpg'])
  assert.match(await page.evaluate(()=>window.videoInput.prompt),/沿产品外轮廓向前推镜/)
  const exported=await page.evaluate(()=>window.exportInput)
  assert.deepEqual(exported.clips.map(c=>[c.path,c.seconds,c.sourceIn]),[['sample.mp4',2,1],['result.mp4',10,undefined]])
  assert.deepEqual([exported.width,exported.height,exported.subtitle],[1280,720,'新品上市'])
  const done=(await call('get_canvas')).data
  assert.equal(done.nodes.find(n=>n.kind==='video_timeline').videoReady,true)
  assert.equal(done.nodes.find(n=>n.kind==='video_analysis').output,'沿产品外轮廓向前推镜')
  // 视频分析直接驱动生图，以及时间线支持中文画幅、接图自动推断图生模式
  const jobsBefore = await page.evaluate(() => window.jobs.length)
  const analyzeToPaint = await call('plan_video', {
    videoSteps: [
      { kind: 'video_analysis', model: 'gpt-4o', inputs: [{ source: 'clip' }] },
      { kind: 'paint', text: '电商棚拍主图', inputs: [{ source: '$1' }], model: 'sd5.5', aspectRatio: '方图' },
      { kind: 'video', text: '柔和推镜', inputs: [{ source: '$2' }], model: 'Seedance 2.5', duration: 5 },
      { kind: 'video_timeline', inputs: [{ source: '$3' }], aspectRatio: '横版', resolution: '高清' },
    ],
    execute: true,
  })
  assert.equal(analyzeToPaint.data?.status, 'awaiting_user_confirmation', analyzeToPaint.error)
  assert.equal(analyzeToPaint.data.nodes[2].videoMode, 'image')
  assert.deepEqual([analyzeToPaint.data.nodes[3].width, analyzeToPaint.data.nodes[3].height], [1920, 1080])
  await confirmFlow('completed')
  assert.equal(await page.evaluate(() => window.jobs.length), jobsBefore + 1)
  assert.match(await page.evaluate(() => window.jobs.at(-1).prompt), /沿产品外轮廓向前推镜/)
  assert.deepEqual(await page.evaluate(() => window.jobs.at(-1).referencePaths), [])
  await page.evaluate(()=>window.renderStage(true,[
    {id:'group',type:'group',selected:true,position:{x:0,y:0},data:{}},
    ...Array.from({length:6},(_,i)=>({
      id:'member'+i,type:'uploadNode',parentId:'group',position:{x:i%3*320,y:Math.floor(i/3)*320},
      data:{path:'member'+i+'.png'}
    })),
    {id:'outside',type:'uploadNode',position:{x:1400,y:0},data:{path:'outside.png'}}
  ]))
  await click('连接 MCP')
  await tray.getByAltText('画布选中6').waitFor()
  assert.deepEqual(await tray.locator('img').evaluateAll(images=>images.map(img=>img.parentElement.title)),
    Array.from({length:6},(_,i)=>'member'+i+'.png'))
  await input.fill('处理整个分组')
  await click('发送')
  await page.waitForFunction(()=>window.sent==='处理整个分组')
  assert.equal(await page.evaluate(()=>window.images.length),6)
  await tray.waitFor({state:'hidden'})
  await page.locator('.react-flow__pane').click({position:{x:450,y:100}})
  await tray.waitFor({state:'hidden'})
  for (let scene=2;scene<=6;scene++) await pair('group',scene)
  await page.getByText('2 输入图',{exact:true}).waitFor()

  await page.evaluate(()=>window.renderStage(true, ['bed','poster','photos'].map((id,i)=>({
    id,type:'uploadNode',selected:true,position:{x:[720,0,360][i],y:[0,1,3][i]},data:{path:id+'.png'}
  }))))
  await click('连接 MCP')
  await tray.getByAltText('画布选中3').waitFor()
  const visualOrder = ['poster','photos','bed']
  assert.deepEqual(await tray.locator('img').evaluateAll(images=>images.map(img=>img.parentElement.title)),
    visualOrder.map(id=>id+'.png'))
  await input.fill('按画布顺序看三张图')
  await click('发送')
  await page.waitForFunction(()=>window.sent==='按画布顺序看三张图')
  assert.deepEqual((await call('get_canvas')).data.attachments,
    visualOrder.map(source=>({source,imageIndex:1})))
})
