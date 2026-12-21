import {test} from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'vite'
import {chromium} from 'playwright-core'

async function previewPage(t) {
  const bundle=await build({configFile:false,define:{'process.env.NODE_ENV':'"production"'},logLevel:'error',build:{
    write:false,lib:{entry:'tests/canvas-preview-fixture.js',name:'fixtureApp',formats:['iife']}
  }})
  const browser=await chromium.launch({executablePath:chromium.executablePath()})
  t.after(()=>browser.close())
  const page=await browser.newPage({viewport:{width:1200,height:800}})
  const errors=[]
  page.on('pageerror',error=>errors.push(error.message))
  await page.route('http://preview.local/**',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><div id="root"></div>'}))
  await page.goto('http://preview.local/')
  for(const item of [bundle].flat()[0].output){
    if(item.type==='chunk') await page.addScriptTag({content:item.code})
    else if(item.fileName.endsWith('.css')) await page.addStyleTag({content:item.source})
  }
  const dataUrl=await page.evaluate(()=>{
    const canvas=document.createElement('canvas')
    canvas.width=320;canvas.height=480
    const context=canvas.getContext('2d')
    context.fillStyle='#b33';context.fillRect(0,0,320,480)
    return canvas.toDataURL('image/png')
  })
  return {page,dataUrl,errors}
}

test('Log prompt copies the full text only on double click and reports clipboard errors', {timeout:30000}, async t=>{
  const {page,errors}=await previewPage(t)
  const prompt='家居日用详情图'.repeat(50)+'\n末尾内容'
  await page.evaluate(prompt=>{
    const {react,dom,CanvasLogs}=window.fixture
    window.writes=[]
    Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{
      if(window.writes.length) throw new Error('denied')
      window.writes.push(text)
    }}})
    dom.createRoot(document.getElementById('root')).render(react.createElement(CanvasLogs,{
      dialogRef:{current:null},providers:[],statusLabels:{},
      tasks:[{id:'log',status:'succeeded',createdAt:1,resultPaths:[],prompt}],
    }))
  },prompt)
  await page.locator('.canvas-log-dialog').evaluate(dialog=>dialog.showModal())
  const row=page.locator('.canvas-log-prompt')
  await row.click()
  assert.deepEqual(await page.evaluate(()=>window.writes),[])
  await row.dblclick()
  await page.getByText('已复制完整提示词',{exact:true}).waitFor()
  assert.deepEqual(await page.evaluate(()=>window.writes),[prompt])
  await row.dblclick()
  await page.getByText('复制失败，请重试',{exact:true}).waitFor()
  assert.deepEqual(errors,[])
})

test('Log preview keeps the image point under the cursor and resets on navigation', {timeout:30000}, async t=>{
  const {page,dataUrl,errors}=await previewPage(t)
  await page.evaluate(url=>{
    const {react,dom,useWorkbench,CanvasLogs}=window.fixture
    useWorkbench.setState({imageCache:{a:url,b:url},ensureCanvasPreview:async()=>{}})
    dom.createRoot(document.getElementById('root')).render(react.createElement(CanvasLogs,{
      dialogRef:{current:null},providers:[],statusLabels:{},
      tasks:[{id:'log',status:'succeeded',createdAt:1,resultPaths:['a','b']}],
    }))
  },dataUrl)
  await page.locator('.canvas-log-dialog').evaluate(dialog=>dialog.showModal())
  await page.locator('.canvas-log-result').click()
  const image=page.locator('.canvas-image-viewport img')
  await image.waitFor({state:'visible'})
  const initial=await image.boundingBox()
  for(const [u,v,delta] of [[.8,.2,-100],[.8,.2,-100],[.3,.6,100],[.3,.6,100]]){
    const before=await image.boundingBox()
    const x=Math.round(before.x+before.width*u), y=Math.round(before.y+before.height*v)
    await page.mouse.move(x,y)
    await page.mouse.wheel(0,delta)
    await page.waitForFunction(width=>document.querySelector('.canvas-image-viewport img').getBoundingClientRect().width!==width,before.width)
    const after=await image.boundingBox()
    assert.ok(Math.abs(after.x+(x-before.x)*after.width/before.width-x)<.1)
    assert.ok(Math.abs(after.y+(y-before.y)*after.height/before.height-y)<.1)
  }
  await page.getByRole('button',{name:'下一张'}).click()
  assert.deepEqual(await image.boundingBox(),initial)
  await page.mouse.move(initial.x+100,initial.y+100)
  await page.mouse.down()
  await page.mouse.move(initial.x+130,initial.y+120,{steps:3})
  await page.mouse.up()
  const moved=await image.boundingBox()
  assert.equal(moved.x-initial.x,30)
  assert.equal(moved.y-initial.y,20)
  await image.dblclick()
  assert.deepEqual(await image.boundingBox(),initial)
  assert.deepEqual(errors,[])
})

test('Image preview keeps the native image context menu on the picture', { timeout:30000 }, async t => {
  const {page,dataUrl,errors}=await previewPage(t)
  const path='F:\\图片空间\\preview.png'
  await page.evaluate(({dataUrl,path})=>{
    const {react,dom,useWorkbench,api,CanvasImageCrop}=window.fixture
    Object.assign(api,{readImageDataUrl:async()=>dataUrl})
    useWorkbench.setState({imageCache:{[path]:dataUrl}})
    dom.createRoot(document.getElementById('root')).render(react.createElement(CanvasImageCrop,{
      path,references:[],onCrop:async()=>{},onPrepareRepair:async()=>{},onSaveMask:async()=>{},
      onSaveBrush:()=>{},onEraseRegion:async()=>{},onExpandImage:async()=>{},
      galleryPreview:{paths:[path],onSelect:()=>{},onClose:()=>{}},
    }))
  },{dataUrl,path})
  const image=page.locator('.canvas-image-crop-picture img')
  await image.waitFor({state:'visible'})
  await page.evaluate(()=>{
    window.__contextMenu=[]
    window.addEventListener('contextmenu',event=>window.__contextMenu.push({
      target:event.target instanceof Element ? event.target.tagName : '',prevented:event.defaultPrevented,
    }))
  })
  await image.click({button:'right'})
  await page.waitForFunction(()=>window.__contextMenu.length)
  assert.deepEqual(await page.evaluate(()=>window.__contextMenu),[{target:'IMG',prevented:false}])
  assert.equal(await page.locator('.canvas-image-preview-menu').count(),0)
  assert.deepEqual(errors,[])
})
