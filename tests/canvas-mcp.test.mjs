import { test } from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'vite'
import { chromium } from 'playwright-core'

test('Codex operates the visible canvas, confirms generation and disconnects on exit', async t => {
  const bundle = await build({ configFile:false, define:{'process.env.NODE_ENV':'"production"'}, logLevel:'error',
    plugins:[{name:'stage-fixture',enforce:'pre',transform(code,id){
      if(id.endsWith('/CanvasView.tsx')) return code + `
        import {createRoot} from 'react-dom/client'
        import '../theme.css'
        import '../App.css'
        import '../index.css'
        import '../DesktopLayout.css'
        useWorkbench.setState({tab:'canvas'})
        const root = createRoot(document.getElementById('root'))
        window.renderStage = visible => root.render(
          <ReactFlowProvider><CanvasStageInner canvas={{id:'test',title:'测试画布'}} initialGraph={{nodes:[],edges:[]}} visible={visible} onBack={()=>{}} /></ReactFlowProvider>)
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
        if(name==='canvas_codex_history'){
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
        if(name==='canvas_codex_models') return [
          {model:'one',name:'GPT-6.3-Astra',default:true,effort:'low',levels:['low','high']},
          {model:'two',name:'GPT-6.2-Sol',effort:'medium',levels:['medium','high','max']}]
        if(name==='canvas_codex_send') {
          window.selection=[args.model,args.effort]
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
  await page.getByLabel('Codex 模型').selectOption('two')
  assert.equal(await page.getByLabel('推理强度').inputValue(),'medium')
  await page.getByLabel('推理强度').selectOption('high')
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
  await click('历史记录')
  if(process.env.MCP_HISTORY_SCREEN)await page.screenshot({path:process.env.MCP_HISTORY_SCREEN})
  await page.getByRole('button',{name:/读画布/}).click()
  await page.getByRole('log').getByText('读画布').waitFor()
  await input.fill('继续')
  await input.press('Enter')
  await page.getByRole('log').getByText('继续').waitFor()
  assert.deepEqual(await page.evaluate(()=>window.context.map(m=>m.text)),['读画布','当前画布为空'])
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
  await page.evaluate(()=>{window.stopped=false;window.renderStage(false)})
  await page.waitForFunction(()=>window.stopped)
  await page.evaluate(()=>window.renderStage(true))
  await click('连接 MCP')
  await page.getByRole('log').getByText('继续').waitFor()
})
