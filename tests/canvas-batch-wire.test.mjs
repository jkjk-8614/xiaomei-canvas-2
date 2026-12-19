import {test} from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'vite'
import {chromium} from 'playwright-core'

test('batch reference wiring, prompt alignment and independent overview dragging', async t => {
  const bundle = await build({configFile:false, define:{'process.env.NODE_ENV':'"production"'}, logLevel:'error',
    plugins:[{name:'stage-fixture',enforce:'pre',transform(code,id){
      if(id.endsWith('/CanvasView.tsx')) return code + `

        import {createRoot} from 'react-dom/client'
        import '../theme.css'
        import '../App.css'
        import '../index.css'
        window.renderStage = initialGraph => createRoot(document.getElementById('root')).render(
          <ReactFlowProvider><CanvasStageInner canvas={{id:'test',name:'Test'}} initialGraph={initialGraph} visible onBack={()=>{}} /></ReactFlowProvider>)

      `
    }}],build:{write:false,lib:{entry:'src/views/CanvasView.tsx',name:'stage',formats:['iife']}}})
  const browser=await chromium.launch({executablePath:chromium.executablePath()})
  t.after(()=>browser.close())
  for (const [dx,dy] of [[-14,12],[0,0],[22,0]]) {
    const page=await browser.newPage({viewport:{width:2200,height:900}})

    await page.route('http://preview.local/**',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><div id="root" class="canvas-view-host" style="height:100vh;width:100vw;position:relative"></div>'}))
    await page.goto('http://preview.local/')
    for(const item of [bundle].flat()[0].output){
      if(item.type==='chunk') await page.addScriptTag({content:item.code})
      else if(item.fileName.endsWith('.css')) await page.addStyleTag({content:item.source})
    }
    await page.addStyleTag({content:'.canvas-fullscreen{height:100vh}' })
    await page.evaluate(zoom=>{
      localStorage.setItem('xiaomei-canvas-viewport:test',JSON.stringify({x:80,y:80,zoom}))
      window.renderStage({nodes:[
        {id:'product',type:'uploadNode',position:{x:0,y:0},data:{path:'product.png'}},
        {id:'group',type:'group',selected:true,position:{x:0,y:480},style:{width:600,height:800},data:{}},
        ...Array.from({length:11},(_,i)=>({id:'ref'+i,type:'uploadNode',parentId:'group',position:{x:10+i%3*190,y:40+Math.floor(i/3)*190},data:{path:i+'.png'}})),
        {id:'batch',type:'specialistNode',position:{x:950,y:120},data:{kind:'batch_gen',title:'Batch',
          screens:Array.from({length:11},(_,i)=>({headline:String(i),prompt:'test'}))}}
      ],edges:[{id:'product-edge',source:'product',sourceHandle:'image',target:'batch',targetHandle:'image',type:'removable'}]})
    }, dx === 0 ? 0.36 : 0.72)
    page.setDefaultTimeout(3000)
    const rows=page.locator('.canvas-batch-slot-row')
    await rows.nth(1).waitFor()
    await page.locator('.react-flow__edge').first().waitFor()
    async function checkPromptCenter() {
      const field = page.locator('.canvas-batch-prompt-input')
      const box = await field.locator('textarea').boundingBox()
      const port = await field.locator('.is-prompt-port').boundingBox()
      assert.ok(Math.abs(port.y + port.height / 2 - box.y - box.height / 2) < 1)
      return box.height
    }
    await checkPromptCenter()
    const start=await page.locator('.canvas-group-card .canvas-output-add').boundingBox()
    const end=await rows.nth(1).locator('.target').boundingBox()
    await page.mouse.move(start.x+start.width/2,start.y+start.height/2)
    await page.mouse.down()
    await page.mouse.move(end.x+end.width/2+dx,end.y+end.height/2+dy,{steps:15})
    await page.mouse.up()
    await page.locator('.react-flow__edge').nth(1).waitFor()
    assert.equal(await page.locator('.react-flow__edge').count(),2)
    assert.match(await rows.first().innerText(),/已连 1\b/)
    assert.match(await rows.nth(1).innerText(),/已连 11\b/)
    const height = await checkPromptCenter()
    await page.addStyleTag({content:'.canvas-batch-prompt-input { flex: none !important; height: 85px }'})
    assert.notEqual(await checkPromptCenter(), height)
    const header = page.locator('.canvas-batch-overview-head')
    const batch = page.locator('.canvas-kind-batch_gen')
    const wireStart = () => page.locator('.canvas-batch-overview-wire path').evaluate(path => {
      const point = path.getPointAtLength(0).matrixTransform(path.getScreenCTM())
      return [point.x, point.y]
    })
    const before = await header.boundingBox()
    const original = await batch.boundingBox()
    const anchor = await wireStart()
    await page.mouse.move(before.x + 70, before.y + before.height / 2)
    await page.mouse.down()
    await page.mouse.move(before.x + 164, before.y + before.height / 2 + 63, {steps:10})
    await page.mouse.up()
    const after = await header.boundingBox()
    assert.ok(Math.abs(after.x - before.x - 94) < 1 && Math.abs(after.y - before.y - 63) < 1)
    assert.deepEqual(await batch.boundingBox(), original)
    const movedAnchor = await wireStart()
    assert.ok(anchor.every((value,i) => Math.abs(value - movedAnchor[i]) < 1))
    await page.close()
  }
})
