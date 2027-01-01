import {test} from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'vite'
import {chromium} from 'playwright-core'

async function previewPage(t, deviceScaleFactor=1) {
  const bundle=await build({configFile:false,define:{'process.env.NODE_ENV':'"production"'},logLevel:'error',build:{
    write:false,lib:{entry:'tests/canvas-preview-fixture.js',name:'fixtureApp',formats:['iife']}
  }})
  const browser=await chromium.launch({executablePath:chromium.executablePath()})
  t.after(()=>browser.close())
  const page=await browser.newPage({deviceScaleFactor,viewport:{width:1200,height:800}})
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

test('Zoom keeps the preview until the original decodes and ignores failed or stale upgrades', {timeout:30000}, async t=>{
  const {page,dataUrl,errors}=await previewPage(t)
  await page.evaluate(url=>{
    const {react,dom,api,ReactFlowProvider,useStoreApi,CanvasZoomImage}=window.fixture
    const preview={url,width:1280,height:1920}
    let attempt=0
    api.canvasOriginalUrl=async()=> 'http://xmpreview.localhost/detail-'+(++attempt)
    function Card(){
      const store=useStoreApi()
      window.zoomTo=z=>store.setState({transform:[0,0,z]})
      return react.createElement(CanvasZoomImage,{path:'photo',preview,src:url,width:240,height:360})
    }
    dom.createRoot(document.getElementById('root')).render(
      react.createElement(ReactFlowProvider,null,react.createElement(Card)))
  },dataUrl)
  await page.waitForFunction(()=>document.images[0]?.naturalWidth===320)
  const zoom=z=>page.evaluate(z=>window.zoomTo(z),z)
  const checkPreview=async()=>assert.equal(await page.evaluate(url=>{
    const img=document.images[0]
    return img.src===url && img.complete && img.naturalWidth===320
  },dataUrl),true)
  const respond=route=>route.fulfill({headers:{'Access-Control-Allow-Origin':'*'},contentType:'image/png',
    body:Buffer.from(dataUrl.split(',')[1],'base64')})
  async function startUpgrade(attempt){
    const request=Promise.withResolvers()
    await page.route('**/detail-'+attempt,route=>request.resolve(route))
    await zoom(4)
    return request.promise
  }
  const failed=await startUpgrade(1)
  await checkPreview()
  await failed.abort()
  await zoom(1)
  await page.waitForTimeout(250)
  await checkPreview()
  const stale=await startUpgrade(2)
  await zoom(1)
  await page.waitForTimeout(250)
  await respond(stale)
  const current=await startUpgrade(3)
  await checkPreview()
  await respond(current)
  await page.waitForFunction(()=>document.images[0].src.endsWith('detail-3') && document.images[0].naturalWidth>0)
  assert.deepEqual(errors,[])
})

test('14 blocked canvas URLs recover once each and a missing file still reports failure', {timeout:30000}, async t=>{
  const {page,dataUrl,errors}=await previewPage(t)
  await page.route('http://xmpreview.localhost/**',route=>route.abort())
  await page.evaluate(dataUrl=>{
    const {react,dom,api,useWorkbench,ReactFlowProvider,CanvasZoomImage}=window.fixture
    const paths=Array.from({length:14},(_,i)=>String(i)).concat('missing')
    window.calls=[]
    window.failed=[]
    api.readInlineCanvasPreview=async path=>{
      window.calls.push(path)
      if(path==='missing') throw Error('missing')
      return {dataUrl}
    }
    useWorkbench.setState({canvasPreviewCache:Object.fromEntries(paths.map(path=>
      [path,{url:'http://xmpreview.localhost/'+path+'.jpg'}]))})
    function Card({path}){
      const preview=useWorkbench(state=>state.canvasPreviewCache[path])
      return react.createElement(CanvasZoomImage,{path,preview,src:preview.url,width:40,height:40,
        onError:()=>window.failed.push(path)})
    }
    dom.createRoot(document.getElementById('root')).render(react.createElement(ReactFlowProvider,null,
      paths.map(path=>react.createElement(Card,{key:path,path}))))
  },dataUrl)
  await page.waitForFunction(()=>window.failed.length && [...document.images].filter(img=>img.naturalWidth===320).length===14)
  assert.deepEqual(await page.evaluate(()=>window.failed),['missing'])
  assert.equal(await page.evaluate(()=>window.calls.length),15)
  assert.deepEqual(errors,[])
})

test('Canvas logs merge only linked videos, play each output and ignore stale files after failure', {timeout:30000}, async t=>{
  const {page,errors}=await previewPage(t)
  await page.evaluate(()=>{
    const {react,dom,api,useWorkbench,CanvasLogs,canvasGenerationLogs}=window.fixture
    window.opened=[]
    window.thumbs=[]
    api.openCanvasFile=async path=>{window.opened.push(path);if(path==='missing.mp4')throw Error('missing')}
    api.listVideoJobs=async()=>[
      {id:'job',model:'video-model',createdAt:70,updatedAt:80,status:'succeeded',resultPath:'job.mp4',prompt:'job prompt'},
      {id:'other',prompt:'wrong canvas'},
    ]
    useWorkbench.setState({ensureCanvasPreview:async path=>window.thumbs.push(path)})
    const queued={videoTask:{queued:true,id:'q'},videoRun:{startedAt:40000},videoStatus:'SUCCEEDED'}
    const tasks=canvasGenerationLogs([
      {id:'a',data:{lastTaskId:'image',videoTask:{workbench:true,id:'job'},videoStatus:'SUCCEEDED'}},
      {id:'b',data:queued},
      {id:'c',data:{story:{modes:{film:{items:[{clip:queued}]}}}}},
      {id:'d',data:{videoRun:{startedAt:60000,finishedAt:63000},videoStatus:'FAILED',videoError:'retry failed',resultPath:'old.mp4'}},
    ],[
      {id:'image',createdAt:50,status:'succeeded',resultPaths:[],prompt:'image prompt'},
      {id:'q',kind:'video',createdAt:40,status:'succeeded',resultPaths:['one.mp4','missing.mp4'],prompt:'queue prompt'},
      {id:'elsewhere',kind:'video',createdAt:90,status:'running',resultPaths:[]},
    ])
    dom.createRoot(document.getElementById('root')).render(react.createElement(CanvasLogs,{
      dialogRef:{current:null},providers:[],statusLabels:{failed:'失败'},tasks,
    }))
  })
  await page.locator('.canvas-log-dialog').evaluate(dialog=>dialog.showModal())
  await page.getByText('job prompt',{exact:true}).waitFor()
  assert.deepEqual(await page.locator('.canvas-log-prompt').allTextContents(),['job prompt','','image prompt','queue prompt'])
  assert.equal(await page.getByText('视频',{exact:true}).count(),3)
  assert.equal(await page.locator('.is-failed button').count(),0)
  await page.getByRole('button',{name:'播放视频',exact:true}).click()
  await page.getByRole('button',{name:'播放视频 2'}).click()
  await page.getByRole('alert').waitFor()
  assert.deepEqual(await page.evaluate(()=>[window.opened,window.thumbs]),[['job.mp4','missing.mp4'],[]])
  assert.deepEqual(errors,[])
})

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

test('A slow original never blocks closing, zooming a new preview or lazy comparison', {timeout:30000}, async t=>{
  const {page,dataUrl,errors}=await previewPage(t)
  await page.evaluate(dataUrl=>{
    const {react,dom,useWorkbench,api,CanvasImageCrop}=window.fixture
    const root=dom.createRoot(document.getElementById('root'))
    useWorkbench.setState({canvasPreviewCache:{slow:{url:dataUrl}}})
    window.reads=[]
    api.canvasOriginalUrl=async path=>{
      window.reads.push(path)
      if(path==='slow') return new Promise(resolve=>{window.finish=()=>resolve(dataUrl)})
      return dataUrl
    }
    window.openPreview=path=>root.render(react.createElement(CanvasImageCrop,{
      key:path,path,originalPath:'before',references:[],
      galleryPreview:{paths:[path],onSelect:()=>{},onClose:()=>{}},
    }))
    window.openPreview('slow')
  },dataUrl)
  await page.locator('.canvas-preview-placeholder').waitFor()
  await page.keyboard.press('Escape')
  await page.locator('dialog').waitFor({state:'hidden'})
  await page.evaluate(()=>window.openPreview('fast'))
  const image=page.locator('.canvas-image-crop-picture img')
  await image.waitFor()
  await page.evaluate(()=>window.finish())
  const width=(await image.boundingBox()).width
  await image.hover()
  await page.mouse.wheel(0,-100)
  await page.waitForFunction(w=>document.querySelector('.canvas-image-crop-picture img').width>w,width)
  assert.deepEqual(await page.evaluate(()=>window.reads),['slow','fast'])
  await page.getByRole('button',{name:'对比原图'}).click()
  await page.locator('.canvas-preview-compare').waitFor()
  assert.deepEqual(await page.evaluate(()=>window.reads),['slow','fast','before'])
  assert.deepEqual(await page.evaluate(()=>Object.keys(window.fixture.useWorkbench.getState().imageCache)),[])
  assert.deepEqual(errors,[])
})

test('Desktop previews reopen 4K images through xmpreview and preserve canvas pixel access', {timeout:30000}, async t=>{
  const {page,errors}=await previewPage(t)
  const png=await page.evaluate(()=>{
    const canvas=document.createElement('canvas')
    canvas.width=3072
    canvas.height=4096
    canvas.getContext('2d').fillRect(0,0,3072,4096)
    return canvas.toDataURL().split(',')[1]
  })
  await page.route('http://xmpreview.localhost/**',route=>route.fulfill({
    contentType:'image/png',headers:{'Access-Control-Allow-Origin':'*'},body:Buffer.from(png,'base64'),
  }))
  await page.evaluate(()=>{
    const {react,dom,CanvasImageCrop}=window.fixture
    const root=dom.createRoot(document.getElementById('root'))
    window.isTauri=true
    window.commands=[]
    window.__TAURI_INTERNALS__={
      invoke:async(cmd,{path})=>{window.commands.push(cmd);return 'original-'+path},
      convertFileSrc:(token,protocol)=>'http://'+protocol+'.localhost/'+token,
    }
    window.openPreview=path=>root.render(react.createElement(CanvasImageCrop,{
      key:path,path,references:[],galleryPreview:{paths:[path],onSelect:()=>{},onClose:()=>{}},
    }))
  })
  for(let i=0;i<4;i++){
    await page.evaluate(i=>window.openPreview(i+'.png'),i)
    const image=page.locator('.canvas-image-crop-picture img')
    await image.waitFor()
    assert.deepEqual(await image.evaluate(img=>{
      const ctx=document.createElement('canvas').getContext('2d')
      ctx.drawImage(img,0,0)
      return [img.naturalWidth,img.naturalHeight,ctx.getImageData(0,0,1,1).data[3]]
    }),[3072,4096,255])
    await page.keyboard.press('Escape')
    await page.locator('dialog').waitFor({state:'hidden'})
  }
  assert.deepEqual(await page.evaluate(()=>window.commands),Array(4).fill('register_canvas_original'))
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

for(const fallback of [false,true]) test(`Expand keeps the editor open after model selection (fallback=${fallback})`, {timeout:30000}, async t=>{
  const {page,dataUrl,errors}=await previewPage(t)
  page.setDefaultTimeout(4000)
  await page.evaluate(({dataUrl,fallback})=>{
    if(fallback) delete HTMLElement.prototype.showPopover
    const {react,dom,api,useWorkbench,CanvasImageCrop}=window.fixture
    api.canvasOriginalUrl=async()=>dataUrl
    useWorkbench.setState({providers:[{
      id:'test',name:'Test',transport:'http',baseUrl:'https://example.test',hasKey:true,
      models:['nano-banana-3','gpt-image-2-high'],
    }]})
    dom.createRoot(document.getElementById('root')).render(react.createElement(CanvasImageCrop,{
      path:'portrait',references:[],preferred:{providerId:'test',model:'nano-banana-3'},
      galleryPreview:{paths:['portrait'],onSelect:()=>{},onClose:()=>{window.closedEditor=true}},
    }))
  },{dataUrl,fallback})
  await page.getByRole('button',{name:'扩图',exact:true}).click()
  const trigger=page.getByLabel('选择扩图模型',{exact:true})
  await trigger.click()
  const item=page.locator('.paint-model-item').getByText('gpt-image-2-high')
  await item.click()
  await item.waitFor({state:'hidden'})
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))))
  assert.equal(await trigger.isVisible(),true)
  assert.match(await trigger.innerText(),/gpt-image-2-high/)
  assert.equal(await page.evaluate(()=>!!window.closedEditor),false)
  await page.keyboard.press('Escape')
  await page.waitForFunction(()=>window.closedEditor)
  assert.deepEqual(errors,[])
})

test('Preview clears old image edges after fractional zoom and pan', {timeout:30000}, async t=>{
  const {page,dataUrl,errors}=await previewPage(t,1.25)
  await page.evaluate(url=>{
    const {react,dom,api,CanvasImageCrop}=window.fixture
    api.canvasOriginalUrl=async()=>url
    dom.createRoot(document.getElementById('root')).render(react.createElement(CanvasImageCrop,{
      path:'portrait',references:[],galleryPreview:{paths:['portrait'],onSelect:()=>{},onClose:()=>{}},
    }))
  },dataUrl)
  const image=page.locator('.canvas-image-crop-picture img')
  await image.waitFor()
  const {x,y,width,height}=await image.boundingBox()
  const cx=Math.round(x+width/2), cy=Math.round(y+height/2)
  const clip={x:Math.ceil(x+width)+6,y:cy-140,width:140,height:280}
  const blank=await page.screenshot({clip,animations:'disabled'})
  await page.mouse.move(cx,cy)
  await page.mouse.down()
  await page.mouse.move(cx+124,cy,{steps:8})
  await page.mouse.up()
  assert.ok(!(await page.screenshot({clip})).equals(blank))
  for(const delta of [-100,-100,100,100,100]){
    const before=await image.boundingBox()
    await page.mouse.wheel(0,delta)
    await page.waitForFunction(w=>document.querySelector('.canvas-image-crop-picture img').width!==w,Math.round(before.width))
  }
  await page.mouse.down()
  await page.mouse.move(cx-120,cy+25,{steps:12})
  await page.mouse.up()
  assert.ok((await page.screenshot({clip})).equals(blank),'old image edges remain visible')
  assert.deepEqual(errors,[])
})
