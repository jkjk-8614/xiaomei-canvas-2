import { test } from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'vite'
import { chromium } from 'playwright-core'

test('Codex operates the visible canvas, confirms generation and disconnects on exit', async t => {
  const bundle = await build({ configFile:false, define:{'process.env.NODE_ENV':'"production"'}, logLevel:'error',
    plugins:[{name:'stage-fixture',enforce:'pre',transform(code,id){
      if(id.endsWith('/CanvasView.tsx')) return code.replace('run={node => {', 'run={node => { window.lastRun=node; (window.runs ??= []).push(node.id); return;') + `
        import {createRoot} from 'react-dom/client'
        import '../theme.css'
        import '../App.css'
        import '../index.css'
        import '../DesktopLayout.css'
        useWorkbench.setState({tab:'canvas'})
        window.paintSize = () => paintRequest(window.lastRun.data, [{id:'test', baseUrl:'', transport:'http', models:['gpt-image-2']}], [], ['frame.png']).then(task=>task.params.size)
        const root = createRoot(document.getElementById('root'))
        window.renderStage = (visible, nodes = []) => root.render(
          <ReactFlowProvider><CanvasStageInner key={nodes.length} canvas={{id:'test',title:'测试画布'}} initialGraph={{nodes,edges:[]}} visible={visible} onBack={()=>{}} /></ReactFlowProvider>)
      `
    }}],build:{write:false,lib:{entry:'src/views/CanvasView.tsx',name:'stage',formats:['iife']}}})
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
  assert.equal(graph.catalog.find(entry=>entry.kind==='batch_gen').createAs,undefined)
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
  await page.evaluate(()=>localStorage.removeItem('xiaomei.canvas.paint-defaults'))
  await page.evaluate(()=>{window.stopped=false;window.renderStage(false)})
  await page.waitForFunction(()=>window.stopped)
  await page.evaluate(()=>window.renderStage(true))
  await click('连接 MCP')
  await page.getByRole('log').getByText('继续').waitFor()

  const nodeIds = []
  for (let i=1;i<=5;i++) nodeIds.push((await call('create_node',{kind:'paint',text:'场景'+i})).data.id)
  for (const invalid of [[],[b.id,b.id],[b.id,chat.id],[b.id,'missing']]) {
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
    id:'ref'+i,type:'uploadNode',selected:true,position:{x:0,y:i*360},data:{path}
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
  await click('移除画布选中图片1')
  await input.fill('纯文字')
  await click('发送')
  await page.waitForFunction(()=>window.sent==='纯文字')
  assert.deepEqual(await page.evaluate(()=>window.images),[])
  await ghost.waitFor()
  assert.ok(await input.evaluate(el=>document.activeElement===el))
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
  const tray=page.locator('.xm-codex-attachments')
  await tray.getByAltText('画布选中12').waitFor()
  assert.deepEqual(await tray.locator('img').evaluateAll(images=>images.map(img=>img.parentElement.title)),
    Array.from({length:12},(_,i)=>(i+1)+'.png'))
  await page.getByRole('checkbox',{name:'AI 预测'}).check()
  await page.waitForFunction(()=>window.predictionImages.length===12)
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
  await page.locator('.react-flow__pane').click({position:{x:450,y:100}})
  await tray.waitFor({state:'hidden'})
  for (let scene=2;scene<=6;scene++) await pair('group',scene)
  await page.getByText('2 输入图',{exact:true}).waitFor()
})
