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
  const script=await readFile('src-tauri/src/platforms/web_provider/doubao_image.js','utf8')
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

test('Doubao retries lost hovers, waits for a confirmed download and stops at the deadline',async t=>{
  const browser=await chromium.launch({executablePath:chromium.executablePath()})
  t.after(()=>browser.close())
  const page=await browser.newPage()
  await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:`
    <meta charset="utf-8"><style>button{display:none} div:hover button{display:block}</style>
    <div style="width:200px"><canvas width="180" height="240"></canvas><button aria-label="下载">下载</button></div>`}))
  await page.goto('https://www.doubao.com/chat/123')
  const script=await readFile('src-tauri/src/platforms/web_provider/doubao_image.js','utf8')
  const run=()=>page.evaluate('('+script+')({id:"job"},"result")')
  await page.evaluate(()=>{window.job={sent:Date.now(),chat:location.pathname,seen:new Set()}})
  const first=await run()
  assert.match(first,/^hover:/)
  assert.equal(await run(),'downloading')
  await page.evaluate(()=>{window.job.hoverAt-=1600})
  const retry=await run()
  assert.equal(retry,first)
  await page.mouse.move(...JSON.parse(retry.slice(6)))
  await page.locator('button').waitFor({state:'visible',timeout:1500})
  assert.match(await run(),/^native:/)
  assert.equal(await run(),'changed')
  await page.evaluate(()=>{
    window.job.restore()
    window.job={sent:Date.now(),chat:location.pathname,seen:new Set()}
    document.querySelector('button').remove()
    document.querySelector('div').insertAdjacentHTML('beforeend',
      '<div style="position:absolute;left:20px;top:220px">'+
      '<svg width="20" height="20"></svg>'.repeat(4)+'</div>')
  })
  assert.match(await run(),/^hover:/)
  await page.evaluate(()=>{window.job.hoverAt-=800})
  const icon=await run()
  assert.match(icon,/^hover:/)
  assert.notEqual(icon,first)
  assert.equal(await run(),'downloading')
  await page.evaluate(()=>{window.job.hoverAt-=1600})
  assert.equal(await run(),icon)
  await page.evaluate(()=>{window.job.deadline=Date.now()-1})
  assert.equal(await run(),'original-timeout')
})

test('Doubao waits for a rendered attachment and disregards layered previews',async t=>{
  const browser=await chromium.launch({executablePath:chromium.executablePath()})
  t.after(()=>browser.close())
  const page=await browser.newPage()
  await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:'<body></body>'}))
  await page.goto('https://www.doubao.com/chat/')
  const script=await readFile('src-tauri/src/platforms/web_provider/doubao_image.js','utf8')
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

test('Doubao ignores transparent placeholders, restarts the deadline on change and stops at a captcha iframe',async t=>{
  const browser=await chromium.launch({executablePath:chromium.executablePath()})
  t.after(()=>browser.close())
  const page=await browser.newPage()
  await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:'<body></body>'}))
  await page.goto('https://www.doubao.com/chat/123')
  const script=await readFile('src-tauri/src/platforms/web_provider/doubao_image.js','utf8')
  const run=action=>page.evaluate('('+script+')({id:"job"},"'+action+'")')
  await page.setContent(`
    <div data-testid="mdbox_image" style="position:fixed;left:50px;top:100px;width:200px;height:200px">
      <img aria-hidden="true" src="data:image/svg+xml,%3csvg xmlns='http://www.w3.org/2000/svg' width='200' height='200'/%3e">
    </div>`)
  await page.evaluate(()=>{window.job={sent:Date.now(),chat:location.pathname,seen:new Set(),prompt:'p'}})
  assert.equal(await run('result'),'wait')
  assert.equal(await page.evaluate(()=>window.job.deadline),undefined)
  const png=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=200;c.height=200;return c.toDataURL('image/png')})
  await page.evaluate(src=>{
    const img=document.createElement('img')
    img.src=src
    img.style='position:absolute;left:50px;top:100px;width:200px;height:200px'
    document.body.append(img)
  },png)
  await page.waitForFunction(()=>[...document.querySelectorAll('img')].some(e=>e.src.startsWith('data:image/png') && e.complete && e.naturalWidth===200))
  assert.match(await run('result'),/^hover:/)
  const before=await page.evaluate(()=>window.job.deadline)
  assert.ok(before>Date.now()+20000)
  await page.evaluate(()=>{
    window.job.deadline=Date.now()+1000
    document.querySelector('[data-testid=mdbox_image]').append(document.createElement('span'))
  })
  assert.match(await run('result'),/^hover:/)
  assert.ok(await page.evaluate(()=>window.job.deadline)>Date.now()+20000)
  await page.evaluate(()=>{
    const frame=document.createElement('iframe')
    frame.src='https://rmc.bytedance.com/verifycenter/captcha/v2?from=iframe'
    frame.style='position:fixed;left:10px;top:10px;width:200px;height:200px'
    document.body.append(frame)
  })
  assert.equal(await run('home'),'blocked')
})

test('Doubao accepts normalized multiline contenteditable prompts and clears failed inserts',async t=>{
  const browser=await chromium.launch({executablePath:chromium.executablePath()})
  t.after(()=>browser.close())
  const page=await browser.newPage()
  await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:'<body></body>'}))
  await page.goto('https://www.doubao.com/chat/')
  const script=await readFile('src-tauri/src/platforms/web_provider/doubao_image.js','utf8')
  const job={path:'/chat/',id:'xm-test',model:'Seedream 5.5',ratio:'3:4',refs:0}
  const run=(action,arg=null,opts={})=>page.evaluate('('+script+')('+JSON.stringify({...job,...opts})+','+JSON.stringify(action)+','+JSON.stringify(arg)+')')
  await page.setContent(`
    <meta charset="utf-8">
    <div style="position:fixed;bottom:20px">
      <div id="editor" contenteditable="true" style="width:300px;height:48px"></div>
      <button>模型 Seedream 5.5</button><button>3:4 · 保留背景</button>
    </div>`)
  const prompt='以图1为基础修改详情页。\n\n**产品替换要求：**\n保留相框并替换画面'
  assert.equal(await run('init'),'ok')
  assert.equal(await run('configure'),'ok')
  assert.equal(await run('upload'),'ok')
  assert.equal(await run('fill',prompt),'ok')
  const landed=await page.locator('#editor').evaluate(e=>e.innerText.replace(/[\u200b\ufeff]/g,'').trim())
  assert.notEqual(landed,prompt)
  assert.equal(await run('submit',null,{ratio:'1:1'}),'mismatch')
  assert.equal(await run('clean'),'ok')
  assert.equal(await page.locator('#editor').evaluate(e=>e.innerText.trim()),'')
  assert.equal(await run('init'),'ok')
  assert.equal(await run('configure'),'ok')
  assert.equal(await run('upload'),'ok')
  assert.equal(await run('fill',prompt),'ok')
  assert.equal(await run('submit'),'keyboard-send')
  assert.equal(await run('clean'),'ok')
})

test('Doubao switches to 3:4 in a grouped menu and checks the toolbar before upload',async t=>{
  const browser=await chromium.launch({executablePath:chromium.executablePath()})
  t.after(()=>browser.close())
  const page=await browser.newPage()
  await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:'<body></body>'}))
  await page.goto('https://www.doubao.com/chat/')
  const script=await readFile('src-tauri/src/platforms/web_provider/doubao_image.js','utf8')
  const job={path:'/chat/',id:'xm-test',model:'Seedream 5.5',ratio:'3:4',refs:1}
  const run=action=>page.evaluate('('+script+')('+JSON.stringify(job)+','+JSON.stringify(action)+')')
  await page.setContent(`
    <div><div><span>1:1</span></div></div>
    <div style="position:fixed;bottom:20px"><textarea></textarea><br>
      <button>模型 Seedream 5.5</button>
      <span style="display:inline-block;width:320px"><button id="size" onclick="menu.hidden=!menu.hidden">自动 · 保留背景</button></span>
    </div>
    <div role="listbox" id="menu" hidden>
      <div><button>自动比例</button><button>1:1</button></div>
      <div><button id="target" onclick="size.textContent=this.innerText+' · 保留背景'"><span>3 ： 4</span></button></div>
    </div>`)
  const click=async()=>{
    const reply=await run('configure')
    assert.match(reply,/^click:/)
    await page.mouse.click(...JSON.parse(reply.slice(6)))
    await page.waitForTimeout(480)
  }
  assert.equal(await run('init'),'ok')
  await click()
  assert.equal(await page.locator('#menu').isVisible(),true)
  await page.locator('#target').evaluate(e=>{e.hidden=true})
  assert.equal(await run('configure'),'ratio-option')
  await page.locator('#target').evaluate(e=>{e.hidden=false})
  await page.locator('#target').evaluate(e=>{e.disabled=true})
  assert.equal(await run('configure'),'ratio')
  await page.locator('#target').evaluate(e=>{e.disabled=false})
  await click()
  await click()
  assert.equal(await page.locator('#menu').isVisible(),false)
  assert.equal(await run('configure'),'ok')
  await page.locator('#size').evaluate(e=>e.remove())
  assert.equal(await run('configure'),'ratio-control')
})
