import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {chromium} from 'playwright-core'

test('Doubao image enforces draft, model, ratio, single send and chat boundaries',async t=>{
  const browser=await chromium.launch({executablePath:chromium.executablePath()})
  t.after(()=>browser.close())
  const page=await browser.newPage()
  await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:'<body></body>'}))
  await page.goto('https://www.doubao.com/chat/')
  const script=await readFile('src-tauri/src/web_provider/doubao_image.js','utf8')
  const job={path:'/chat/',id:'xm-test',model:'Seedream 5.5',ratio:'3:4',refs:0}
  const run=(action,arg=null,opts={})=>page.evaluate('('+script+')('+JSON.stringify({...job,...opts})+','+JSON.stringify(action)+','+JSON.stringify(arg)+')')
  await page.setContent('<div style="position:fixed;bottom:20px"><textarea>draft</textarea><br><button>模型 Seedream 5.5</button><button>3:4 · 保留背景</button> <button style="width:36px;height:36px" aria-label="发送">发送</button></div>')
  assert.equal(await run('home'),'draft')
  await page.locator('textarea').fill('')
  assert.equal(await run('init'),'ok')
  assert.equal(await run('configure'),'ok')
  await page.locator('button').nth(1).evaluate(e=>{e.textContent='3:4'})
  assert.equal(await run('configure'),'ok')
  assert.equal(await run('upload'),'ok')
  assert.equal(await run('fill','triangle'),'ok')
  assert.equal(await run('submit',null,{ratio:'1:1'}),'mismatch')
  assert.equal(await run('submit',null,{model:'Seedream 4.0'}),'mismatch')
  assert.equal(await run('submit',null,{refs:1}),'mismatch')
  assert.equal(JSON.parse(await run('submit')).length,2)
  assert.equal(await run('submit'),'changed')
  await page.evaluate(()=>{history.pushState({},'', '/chat/temp');document.body.innerHTML='<div>生成图片：triangle，3:4</div>'})
  assert.equal(await run('result'),'wait')
  await page.evaluate(()=>history.pushState({},'', '/chat/123'))
  assert.equal(await run('result'),'wait')
  await page.waitForTimeout(1900)
  assert.equal(await run('result'),'wait')
  await page.evaluate(()=>{
    const card=document.createElement('div')
    card.style='width:200px'
    card.innerHTML='<canvas width="180" height="240"></canvas><button aria-label="下载">下载</button>'
    document.body.append(card)
  })
  assert.match(await run('result'),/^hover:/)
  const target=await run('result')
  assert.match(target,/^native:/)
  assert.equal(await run('confirm'),'changed')
  await page.mouse.click(...JSON.parse(target.slice(7)))
  assert.equal(await run('confirm'),'ok')
  await page.mouse.click(2,2)
  assert.equal(await run('confirm'),'changed')
  await page.evaluate(()=>history.pushState({},'', '/chat/456'))
  assert.equal(await run('result'),'changed')
  assert.equal(await run('clean'),'ok')
})

test('Doubao waits for a rendered attachment and disregards layered previews',async t=>{
  const browser=await chromium.launch({executablePath:chromium.executablePath()})
  t.after(()=>browser.close())
  const page=await browser.newPage()
  await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:'<body></body>'}))
  await page.goto('https://www.doubao.com/chat/')
  const script=await readFile('src-tauri/src/web_provider/doubao_image.js','utf8')
  const job={path:'/chat/',id:'xm-test',model:'Seedream 5.5',ratio:'3:4',refs:1}
  const run=(action,arg=null)=>page.evaluate('('+script+')('+JSON.stringify(job)+','+JSON.stringify(action)+','+JSON.stringify(arg)+')')
  await page.setContent('<div style="position:fixed;bottom:20px"><input type=file hidden accept="image/*"><textarea></textarea><br><button>模型 Seedream 5.5</button><button>3:4 · 保留背景</button> <button style="width:36px;height:36px" aria-label="发送">发送</button></div>')
  await page.evaluate(()=>document.querySelector('input').onchange=()=>{
    for(let i=0;i<2;i++){
      const c=document.createElement('canvas')
      c.style='position:absolute;top:-60px;left:0;width:52px;height:52px'
      document.querySelector('div').appendChild(c)
    }
  })
  assert.equal(await run('init'),'ok')
  assert.equal(await run('chunk',{index:0,mime:'image/png',ext:'png',data:'YQ==',last:true}),'ok')
  assert.equal(await run('upload'),'attachment')
  assert.equal(await run('upload'),'attachment')
  await page.waitForTimeout(850)
  await run('upload')
  assert.equal(await run('upload'),'ok')
  assert.equal(await run('fill','new test'),'ok')
  assert.equal(JSON.parse(await run('submit')).length,2)
})
