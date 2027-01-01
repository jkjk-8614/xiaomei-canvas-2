import {test} from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'vite'
import {chromium} from 'playwright-core'

test('clone and batch reference wiring, prompt alignment and independent overview dragging', async t => {
  const bundle = await build({configFile:false, define:{'process.env.NODE_ENV':'"production"'}, logLevel:'error',
    plugins:[{name:'stage-fixture',enforce:'pre',transform(code,id){
      if(id.endsWith('/useCanvasStoryboardState.ts')) return code.replace('const c = useStoryboard(', 'const c = window.storyController = useStoryboard(')
      if(id.endsWith('/CanvasStage.tsx')) return code + `

        import {createRoot} from 'react-dom/client'
        import {ReactFlowProvider} from '@xyflow/react'
        import '../../theme.css'
        import '../../App.css'
        import '../../index.css'
        import './CanvasWorkspace.css'
        // Browser fixtures have no Tauri persistence. Keep autosave from raising an unrelated alert.
        api.updateCanvasGraph = async () => {}
        window.mockImages = () => {
          window.requests = []
          useWorkbench.setState({providers:[{id:'mock',name:'Mock',transport:'http',hasKey:true,
            models:['gpt-image-1'],modelKinds:{'gpt-image-1':'image'}}]})
          api.createTask = async request => {
            const id = String(window.requests.push(request))
            return {...request,id,status:'running',resultPaths:[]}
          }
          api.getTask = () => new Promise(()=>{})
          api.listTasks = async () => []
        }
        const completed = {id:'screen-task',status:'succeeded',resultPaths:['screen.png']}
        useWorkbench.setState({tasks:[completed],tasksById:{[completed.id]:completed}})
        window.renderStage = initialGraph => createRoot(document.getElementById('root')).render(
          <ReactFlowProvider><CanvasStageInner canvas={{id:'test',name:'Test'}} initialGraph={initialGraph} visible onBack={()=>{}} /></ReactFlowProvider>)

      `
    }}],build:{write:false,lib:{entry:'src/views/canvas/CanvasStage.tsx',name:'stage',formats:['iife']}}})
  const browser=await chromium.launch({executablePath:chromium.executablePath()})
  t.after(()=>browser.close())
  async function openStage() {
    const page=await browser.newPage({viewport:{width:2200,height:900}})

    await page.route('https://preview.local/**',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><div id="root" class="canvas-view-host" style="height:100vh;width:100vw;position:relative"></div>'}))
    await page.goto('https://preview.local/')
    for(const item of [bundle].flat()[0].output){
      if(item.type==='chunk') await page.addScriptTag({content:item.code})
      else if(item.fileName.endsWith('.css')) await page.addStyleTag({content:item.source})
    }
    await page.addStyleTag({content:'.canvas-fullscreen{height:100vh}' })
    return page
  }
  await t.test('only dragging a batch result outside its overview creates a copy', async () => {
    const page = await openStage()
    page.setDefaultTimeout(4000)
    await page.evaluate(() => {
      localStorage.setItem('xiaomei-canvas-viewport:test',JSON.stringify({x:80,y:80,zoom:0.5}))
      window.renderStage({nodes:[{id:'batch',type:'specialistNode',position:{x:0,y:0},
        data:{kind:'batch_gen',title:'Batch',screens:[{headline:'A',prompt:'test',taskId:'screen-task'}]}}],edges:[]})
    })
    const result = page.locator('.canvas-batch-result-preview')
    await result.waitFor()
    const nodes = page.locator('.react-flow__node')
    const box = await result.boundingBox()
    const x = box.x + box.width / 2
    const y = box.y + box.height / 2
    for (const end of [x + 15, 1700]) {
      await page.mouse.move(x,y)
      await page.mouse.down()
      await page.mouse.move(end,y,{steps:12})
      await page.mouse.up()
      if (end === 1700) await nodes.nth(1).waitFor()
      assert.equal(await nodes.count(), end === 1700 ? 2 : 1)
      assert.equal(await result.getAttribute('data-batch-result'),'screen.png')
    }
    assert.equal(await page.locator('.canvas-node-edit-dialog:open').count(),0)
    await result.dblclick()
    await page.locator('.canvas-node-edit-dialog:open').waitFor()
    await page.close()
  })
  await t.test('chat keeps the gallery wire until the last thumbnail is removed', async () => {
    const page = await openStage()
    page.setDefaultTimeout(5000)
    await page.evaluate(() => {
      const uploadImages = ['front.png', 'side.png', 'back.png'].map(path => ({path, label:path}))
      window.renderStage({nodes:[
        {id:'gallery',type:'uploadNode',position:{x:0,y:0},data:{path:'front.png',uploadImages}},
        {id:'chat',type:'chatNode',position:{x:650,y:0},data:{}},
      ],edges:[{id:'wire',source:'gallery',sourceHandle:'image',target:'chat',targetHandle:'chat-input'}]})
    })
    const thumbs = page.locator('.canvas-reference-thumb')
    const wire = page.locator('.react-flow__edge')
    await thumbs.nth(2).waitFor({state:'attached'})
    await wire.waitFor({state:'attached'})
    for (let remaining = 2; remaining >= 0; remaining--) {
      await thumbs.first().locator('.canvas-reference-remove').evaluate(button => button.click())
      await thumbs.nth(remaining).waitFor({state:'detached'})
      assert.equal(await thumbs.count(), remaining)
      if (!remaining) await wire.waitFor({state:'detached'})
      assert.equal(await wire.count(), remaining ? 1 : 0)
    }
    await page.close()
  })
  for (const parallel of [2, 1]) {
    const page = await openStage()
    await page.evaluate(parallel => {
      window.mockImages()
      const items = Array.from({length:7}, (_,i) => ({id:String(i+1),prompt:'Frame '+(i+1)}))
      const story = {mode:'film',executionMode:'fast',movie:{parallel},modes:{film:{items}},
        imageModel:{providerId:'mock',model:'gpt-image-1'}}
      window.renderStage({nodes:[{id:'story',type:'specialistNode',position:{x:0,y:0},
        data:{kind:'smart_storyboard',story}}],edges:[]})
    }, parallel)
    await page.waitForFunction(() => window.storyController, null, {timeout:5000})
    await page.evaluate(() => { void window.storyController.generate(window.storyController.draft.items.map(row=>row.id)) })
    await page.waitForFunction(n => window.requests.length >= n || window.storyController.error, parallel, {timeout:6000})
    assert.equal(await page.evaluate(() => window.storyController.error), '')
    assert.deepEqual(await page.evaluate(() => window.requests.map(r=>!!r.params.concurrentBatch)),
      Array(parallel).fill(parallel > 1))
    await page.close()
  }
  for (const [dx,slot] of [[-14,1],[-3,1],[0,1],[28,1],[-12,2],[-14,0]]) {
      const page=await openStage()
      page.setDefaultTimeout(4000)
      await page.evaluate(index => {
        localStorage.setItem('xiaomei-canvas-viewport:test',JSON.stringify({x:100,y:100,zoom:index === 2 ? 0.36 : 0.72}))
        window.renderStage({nodes:[
          {id:'source',type:'uploadNode',position:{x:0,y:0},data:{path:'source.png'}},
          {id:'clone',type:'specialistNode',position:{x:800,y:0},data:{kind:'one_click_clone',title:'一键复刻',pairing:index === 2 ? '多款同版' : '一款多版'}}
        ],edges:[]})
      },slot)
      const rows=page.locator('.canvas-image-slots.is-clone .canvas-image-slot')
      const end=await rows.nth(slot).locator('.target').boundingBox()
      const source=page.locator('.react-flow__node[data-id="source"]')
      await source.hover()
      const start=await source.locator('.source[data-handleid="image"]').boundingBox()
      await page.mouse.move(start.x+start.width/2,start.y+start.height/2)
      await page.mouse.down()
      await page.mouse.move(end.x+end.width/2+dx,end.y+end.height/2,{steps:15})
      await page.mouse.up()
      await page.locator('.react-flow__edge').first().waitFor()
      assert.deepEqual(await rows.evaluateAll(items=>items.map(row=>!!row.querySelector('.canvas-clone-image'))),
        Array.from({length:slot===2?3:2},(_,i)=>i===slot),`clone slot ${slot}, offset ${dx}`)
      await page.close()
  }
  for (const [dx,dy] of [[-14,12],[0,0],[22,0],[null,null]]) {
    const page=await openStage()
    if (dx === null) {
      await page.evaluate(()=>window.renderStage({nodes:[
        {id:'batch',type:'specialistNode',position:{x:0,y:0},data:{kind:'batch_gen',title:'Batch'}},
        {id:'edit',type:'paintNode',position:{x:1200,y:0},data:{referencePaths:['a.png','b.png','c.png']}}
      ],edges:[{id:'old',source:'batch',sourceHandle:'archive',target:'edit',targetHandle:'paint-input'}]}))
      await page.locator('.react-flow__edge').nth(2).waitFor({state:'attached',timeout:3000})
      assert.equal(await page.locator('.react-flow__edge').count(),3)
      await page.close()
      continue
    }
    await page.evaluate(zoom=>{
      localStorage.setItem('xiaomei-canvas-viewport:test',JSON.stringify({x:80,y:80,zoom}))
      window.renderStage({nodes:[
        {id:'product',type:'uploadNode',position:{x:0,y:0},data:{path:'product.png'}},
        {id:'group',type:'group',selected:true,position:{x:0,y:480},style:{width:600,height:800},data:{}},
        ...Array.from({length:11},(_,i)=>({id:'ref'+i,type:'uploadNode',parentId:'group',position:{x:10+i%3*190,y:40+Math.floor(i/3)*190},data:{path:i+'.png'}})),
        {id:'batch',type:'specialistNode',position:{x:950,y:120},data:{kind:'batch_gen',title:'Batch',
          screens:Array.from({length:11},(_,i)=>({headline:String(i),prompt:'test',taskId:i===0?'screen-task':undefined,
            detail:i===0 ? {reference:'3.png',art:'',layout:'封面',category:'食品饮料',subject:'',subtitle:'',tags:'',specs:'',visible:true} : undefined}))}}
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
    await page.locator('.react-flow__node[data-id="product"]').click()
    await page.locator('.canvas-group-card .canvas-output-add').waitFor({state:'detached'})
    const groupGap = await page.locator('.react-flow__edge-path').evaluateAll(paths => {
      const group = document.querySelector('.canvas-group-card').getBoundingClientRect()
      return Math.min(...paths.map(path => {
        const start = path.getPointAtLength(0).matrixTransform(path.getScreenCTM())
        return Math.hypot(start.x - group.right, start.y - (group.top + group.height / 2))
      }))
    })
    assert.ok(groupGap < 1, `Group wire starts ${groupGap}px from the card`)
    assert.match(await rows.first().innerText(),/已连 1\b/)
    assert.match(await rows.nth(1).innerText(),/已连 11\b/)
    if (dx === 0) {
      const order = page.getByRole('button', { name: /^生成顺序：/ })
      assert.equal(await order.innerText(), '并发')
      await order.click()
      assert.equal(await order.innerText(), '按顺序')
      await order.click()
      assert.equal(await order.innerText(), '并发')
      const mode = page.locator('.canvas-batch-mode-bar')
      assert.deepEqual(await mode.locator('button').allTextContents(), ['单品套图', '批量 SKU'])
      await mode.getByText('批量 SKU', { exact:true }).click()
      await mode.getByText('单品套图', { exact:true }).click()
      await page.locator('.canvas-batch-overview').waitFor()
      assert.match(await page.locator('.canvas-batch-heading').innerText(), /11 屏/)
    }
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
    await page.waitForFunction(({ x, y }) => {
      const box = document.querySelector('.canvas-batch-overview-head')?.getBoundingClientRect()
      return box && Math.abs(box.x - x - 94) < 1 && Math.abs(box.y - y - 63) < 1
    }, before)
    const after = await header.boundingBox()
    assert.ok(Math.abs(after.x - before.x - 94) < 1 && Math.abs(after.y - before.y - 63) < 1)
    assert.deepEqual(await batch.boundingBox(), original)
    const movedAnchor = await wireStart()
    assert.ok(anchor.every((value,i) => Math.abs(value - movedAnchor[i]) < 1))
    const layering = await page.locator('.canvas-batch-overview-wire path').evaluate(path => {
      const matrix = path.getScreenCTM()
      const point = path.getPointAtLength(path.getTotalLength() / 2).matrixTransform(matrix)
      const end = path.getPointAtLength(path.getTotalLength()).matrixTransform(matrix)
      const card = document.querySelector('.react-flow__node[data-id="product"]')
      const box = card.getBoundingClientRect()
      // Use hit testing to check paint order, even though wires normally ignore clicks.
      path.style.pointerEvents = 'stroke'
      const visible = document.elementFromPoint(point.x, point.y) === path
      card.style.translate = `${(point.x - box.x - box.width / 2) / matrix.a}px ${(point.y - box.y - box.height / 2) / matrix.d}px`
      const covered = card.contains(document.elementFromPoint(point.x, point.y))
      card.style.removeProperty('translate')
      path.style.removeProperty('pointer-events')
      return { visible, covered, endX: end.x }
    })
    assert.ok(layering.visible && layering.covered)
    assert.ok(Math.abs(layering.endX - after.x) < 2)
    await page.getByRole('button',{name:'在画布中编辑'}).nth(dx===0 ? 1 : 0).click()
    const paths = page.locator('.react-flow__edge .react-flow__edge-path')
    const expected = dx===0 ? 12 : 3
    const editWire = paths.nth(expected+1)
    await editWire.waitFor({state:'attached'})
    assert.equal(await paths.count(), expected+2)
    assert.equal(new Set(await paths.evaluateAll(list=>list.map(path=>path.getAttribute('d')))).size,expected+2)
    if (dx === 0) {
      await page.close()
      continue
    }
    await page.locator('.paint-node-card.is-single-result').waitFor()
    const wireX = () => editWire.evaluate(path =>
      path.getPointAtLength(0).matrixTransform(path.getScreenCTM()).x)
    async function checkSource(element) {
      const box = await element.boundingBox()
      assert.ok(Math.abs(await wireX() - box.x - box.width) < 12)
    }
    await checkSource(page.locator('.canvas-batch-overview'))
    await page.getByRole('button',{name:'收起总览'}).evaluate(button => button.click())
    await header.waitFor({state:'detached'})
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    await checkSource(batch)
    await page.locator('.paint-node-card').click()
    const thumbs = page.locator('.canvas-reference-strip--paint .canvas-reference-thumb')
    await thumbs.nth(2).waitFor({state:'attached'})
    assert.equal(await thumbs.count(),3)
    await thumbs.nth(1).locator('.canvas-reference-remove').evaluate(button=>button.click())
    await paths.nth(4).waitFor({state:'detached'})
    assert.equal(await paths.count(),4)
    assert.equal(await thumbs.count(),2)
    await page.close()
  }
})
