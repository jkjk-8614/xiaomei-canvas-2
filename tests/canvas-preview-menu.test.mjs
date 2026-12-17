import {test} from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'vite'
import {chromium} from 'playwright-core'

test('Image preview keeps the native image context menu on the picture', { timeout:30000 }, async t => {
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
