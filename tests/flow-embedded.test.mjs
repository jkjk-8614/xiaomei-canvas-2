import {test} from 'node:test'
import {readFile} from 'node:fs/promises'
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
const code=await readFile('src-tauri/src/platforms/web_provider/flow.js','utf8')
for(const video of [false,true]) test('Embedded Flow new project, ordered references and exactly one submission: '+(video?'video':'image'),async t=>{
  const browser=await chromium.launch({executablePath:chromium.executablePath()})
  t.after(()=>browser.close())
  const page=await browser.newPage()
  await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:'<body></body>'}))
  const job={id:'xm-test',model:video?'Omni 1.2 Flash':'Nano Banana 3',ratio:'3:4',refs:2,count:1,video,mode:'ingredients',resolution:video?'720P':'2K',thinking:'medium',duration:8}
  const run=(action,arg)=>page.evaluate('('+code+')('+[job,action,arg??null].map(v=>JSON.stringify(v)).join(',')+')')
  await page.goto('https://accounts.google.com/')
  assert.equal(await run('home'),'wait')
  await page.goto('https://flow.google.com/')
  await page.setContent('<button onclick="history.pushState(null,\'\',\'/project/sample\')">新建项目</button>')
  assert.equal(await run('home'),'ok')
  assert.equal(await run('create'),'created')
  await page.setContent('<textarea style="position:fixed;bottom:4px"></textarea><button>图片</button><button>视频</button><button>素材</button><button id="model">Nano Banana Pro</button><button id="ratio">16:9</button><button>720p</button><div class="duration-slider-section"><span class="duration-slider-value">5 秒</span><input type="range" min="0" max="12" value="2" oninput="this.closest(\'.duration-slider-section\').querySelector(\'.duration-slider-value\').textContent=(+this.value+3)+\' 秒\'"></div><button>x1</button><input type=file accept="image/*"><button id="go">生成</button>')
  await page.evaluate(()=>{
    window.sent=0
    for (const label of ['1K','2K','低','中','高']) {
      const btn=document.createElement('button')
      btn.textContent=label
      btn.setAttribute('aria-pressed','false')
      btn.onclick=()=>btn.setAttribute('aria-pressed','true')
      document.body.append(btn)
    }
    window.uploads=[]
    document.querySelector('input[type=file]').onchange=async e=>{
      const file=e.target.files[0]
      window.uploads.push(await file.text())
      const img=document.createElement('img')
      img.src=URL.createObjectURL(file)
      img.style='position:fixed;bottom:60px;width:20px;height:20px'
      document.body.append(img)
    }
    const go=document.querySelector('#go')
    go.innerHTML='<i>arrow_forward</i>发送'
    go.onpointerdown=()=>{window.pressed=true}
    go.onclick=e=>{if(window.pressed && e.clientX>0 && e.isTrusted)window.sent++}
    const aside=document.createElement('aside')
    aside.innerHTML='<button onclick="window.sent+=10">生成</button>'
    document.body.append(aside)
  })
  await page.evaluate(model=>{
    for (const [id,value] of [["model",model],["ratio","3:4"]]) {
      const button=document.getElementById(id)
      button.onclick=()=>{
        const option=document.createElement("button")
        option.textContent=value
        option.onclick=()=>{button.textContent=value;option.remove()}
        document.body.append(option)
      }
    }
  },job.model)
  job.path=await run('project')
  assert.equal(job.path,'/project/sample')
  assert.equal(await run('init'),'ok')
  for (const action of ['configure','upload']){
    if (action==='upload') {
      for(const index of [0,1])assert.equal(await run('chunk',{data:btoa('file'+index),mime:'image/png',index,last:true,ext:'png'}),'ok')
    }
    let state='wait'
    for(let i=0;i<15&&state==='wait';i++){state=await run(action);await page.waitForTimeout(15)}
    assert.equal(state,'ok',action)
  }
  assert.deepEqual(await page.evaluate(()=>window.uploads),['file0','file1'])
  if(video){
    assert.equal(await page.locator('input[type=range]').inputValue(),'5')
    assert.equal(await page.locator('.duration-slider-value').textContent(),'8 秒')
  }
  assert.deepEqual(await page.locator('[aria-pressed=true]').allTextContents(),video?[]:['2K','中'])
  assert.equal(await run('fill','<prompt> 花'),'ok')
  assert.equal(await run('fill','overwrite'),'draft')
  await page.evaluate(()=>{const el=document.createElement('button');el.id='settings';el.innerText='生成设置 ×4';document.body.append(el)})
  assert.equal(await run('submit'),'mismatch')
  assert.equal(await page.evaluate(()=>window.sent),0)
  await page.evaluate(()=>{
    const settings=document.querySelector('#settings')
    const go=document.querySelector('#go')
    settings.textContent='生成设置 ×1'
    const composer=document.createElement('section')
    composer.style='position:fixed;bottom:100px;left:50px;display:flex'
    const group=document.createElement('div')
    group.append(document.querySelector('textarea'),settings)
    composer.append(group,go)
    document.body.append(composer)
    const menu=document.createElement('div')
    menu.innerHTML='<button>x2</button>'
    document.body.append(menu)
    document.addEventListener('keydown',e=>{if(e.key==='Escape' && e.isTrusted)menu.remove()})
    document.querySelector('aside').innerHTML+='<div role="progressbar">其他任务</div>'
    go.innerHTML='<span>arrow_forward</span><span>生成图片 (Enter)</span>'
    go.disabled=true
  })
  assert.equal(await run('submit'),'escape-panel')
  assert.equal(await run('submit'),'panel-open')
  await page.keyboard.press('Escape')
  assert.equal(await run('submit'),'disabled-send')
  await page.evaluate(()=>{
    const go=document.querySelector('#go')
    go.disabled=false
    const cover=document.createElement('div')
    cover.id='cover'
    cover.style='position:fixed;inset:0;z-index:100'
    document.body.append(cover)
  })
  assert.equal(await run('submit'),'covered-send')
  await page.evaluate(()=>document.querySelector('#cover').setAttribute('role','listbox'))
  assert.equal(await run('submit'),'escape-panel')
  assert.equal(await run('submit'),'covered-send')
  await page.evaluate(()=>{
    const rect=document.querySelector('#go').getBoundingClientRect()
    document.querySelector('#cover').removeAttribute('role')
    document.querySelector('#cover').style.cssText='position:fixed;z-index:100;width:6px;height:6px;left:'+(rect.left+rect.width/2-3)+'px;top:'+(rect.top+rect.height/2-3)+'px'
  })
  const [x,y]=JSON.parse(await run('submit'))
  assert.equal(await page.evaluate(()=>window.sent),0)
  await page.mouse.click(x,y)
  assert.equal(await run('submit'),'changed')
  assert.equal(await page.evaluate(()=>window.sent),1)
  assert.equal(await run('result'),'wait')
  await page.evaluate(()=>{window['xm-test'].sentAt-=31000})
  assert.equal(await run('result'),'unconfirmed')
  await page.evaluate(()=>{document.querySelector('textarea').value=''})
  await page.evaluate(video=>{
    const card=document.createElement('div')
    const canvas=document.createElement('canvas')
    canvas.width=300;canvas.height=400
    const el=document.createElement(video?'video':'img')
    if(video)el.src=URL.createObjectURL(new Blob(['0000ftypisom'],{type:'application/octet-stream'}))
    else canvas.toBlob(blob=>{el.src=URL.createObjectURL(blob)})
    const btn=document.createElement('button')
    btn.textContent='更多'
    btn.hidden=true
    btn.onclick=()=>{
      const menu=document.createElement('button')
      menu.textContent='下载'
      menu.onclick=()=>{
        const original=document.createElement('button')
        original.textContent='2K 原始大小 (2K)'
        original.onclick=()=>{
          canvas.width=1536;canvas.height=2048
          canvas.toBlob(blob=>{
            const a=document.createElement('a')
            a.href=URL.createObjectURL(blob)
            a.download='original.jpg'
            a.click()
            URL.revokeObjectURL(a.href)
          },'image/jpeg')
        }
        document.body.append(original)
      }
      document.body.append(menu)
    }
    el.onpointermove=()=>{btn.hidden=false}
    card.append(el,btn)
    document.body.append(card)
  },video)
  let blob='wait'
  for(let i=0;i<200&&['wait','downloading'].includes(blob);i++){blob=await run('result');await page.waitForTimeout(25)}
  assert.match(blob,/^blob:https:\/\/flow.google.com\//)
  if(!video)assert.deepEqual(await page.evaluate(async url=>{
    const file=await (await fetch(url)).blob()
    const image=await createImageBitmap(file)
    return [image.width,image.height,file.type,Object.hasOwn(HTMLAnchorElement.prototype,'click')]
  },blob),[1536,2048,'image/jpeg',false])
  assert.equal(await run('save','wrong'),'changed')
  const download=page.waitForEvent('download',{timeout:3000})
  assert.equal(await run('save',blob),'ok')
  assert.equal((await download).url(),blob)
  if (!video) {
    await page.evaluate(async()=>{
      const canvas=document.createElement('canvas')
      canvas.width=341;canvas.height=512
      const src=URL.createObjectURL(await new Promise(resolve=>canvas.toBlob(resolve)))
      const card=document.createElement('div')
      card.innerHTML='<img><a download="small.png">下载</a>'
      card.querySelector('img').src=src
      card.querySelector('a').href=src
      document.body.append(card)
      await card.querySelector('img').decode()
    })
    assert.equal(await run('result'),'downloading')
    await page.waitForFunction(()=>window['xm-test'].error)
    assert.equal(await run('result'),'small-original')
  }
  await page.evaluate(()=>history.pushState(null,'','/project/other'))
  assert.equal(await run('submit'),'changed')
})

test('Flow retries native hover until a result tile reveals its menu',async t=>{
  const browser=await chromium.launch({executablePath:chromium.executablePath()})
  t.after(()=>browser.close())
  const page=await browser.newPage()
  await page.route('**/*',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:`
    <meta charset="utf-8"><style>.tile button{visibility:hidden}.tile:hover button{visibility:visible}</style>
    <main><button aria-label="更多项目选项">more_vert</button>
    <div class="tile" style="position:fixed;left:100px;top:100px;width:300px;height:300px">
      <img width="300" height="300">
      <button>更多</button><button>下载</button>
    </div></main>`}))
  await page.goto('https://flow.google.com/project/sample')
  await page.evaluate(async()=>{
    const svg='<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"></svg>'
    const img=document.querySelector('.tile img')
    img.src=URL.createObjectURL(new Blob([svg],{type:'image/svg+xml'}))
    await img.decode()
  })
  const job={id:'xm-retry',path:'/project/sample',model:'Nano Banana 3',ratio:'2:3',refs:0,count:1,video:false,resolution:'2K',thinking:'medium',duration:8}
  const run=(action,arg)=>page.evaluate('('+code+')('+[job,action,arg??null].map(v=>JSON.stringify(v)).join(',')+')')
  await page.evaluate(()=>{window['xm-retry']={step:0,files:[],seen:new Set(),uploaded:0,links:[],sent:true}})
  const first=await run('result')
  assert.match(first,/^hover:/)
  assert.equal(await page.evaluate(()=>window['xm-retry'].nativeTries),1)
  await page.waitForTimeout(1250)
  const retry=await run('result')
  assert.equal(retry,first)
  assert.equal(await page.evaluate(()=>window['xm-retry'].nativeTries),2)
  await page.evaluate(()=>{
    document.querySelector('.tile button:last-child').onclick=()=>{
      const canvas=document.createElement('canvas')
      canvas.width=canvas.height=2048
      canvas.toBlob(blob=>{
        const a=document.createElement('a')
        a.href=URL.createObjectURL(blob)
        a.download='cup.jpg'
        a.click()
        URL.revokeObjectURL(a.href)
      },'image/jpeg')
    }
  })
  await page.mouse.move(...JSON.parse(retry.slice(6)))
  await page.waitForTimeout(150)
  assert.equal(await run('result'),'downloading')
  await page.waitForFunction(()=>window['xm-retry'].blob,null,{timeout:5000})
  assert.match(await run('result'),/^blob:https:\/\/flow.google.com\//)
  assert.equal(await run('clean'),'ok')
})

test('Flow submits a multiline prompt after the contenteditable normalizes blank lines',async t=>{
  const browser=await chromium.launch({executablePath:chromium.executablePath()})
  t.after(()=>browser.close())
  const page=await browser.newPage({viewport:{width:1100,height:780}})
  await page.route('**/*',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:`
    <meta charset="utf-8">
    <section style="position:fixed;bottom:32px;right:200px">
      <div id="editor" contenteditable="true" style="min-height:24px;width:320px;white-space:pre-wrap"></div>
      <button>Nano Banana 3 x1</button>
      <button id="go" onclick="if(event.isTrusted) window.sent++">arrow_forward</button>
    </section>
    <script>window.sent=0</script>`}))
  await page.goto('https://flow.google.com/project/sample')
  const job={id:'xm-multiline',path:'/project/sample',model:'Nano Banana 3',ratio:'2:3',refs:0,count:1,video:false,resolution:'2K',thinking:'medium',duration:8}
  const run=(action,arg)=>page.evaluate('('+code+')('+[job,action,arg??null].map(v=>JSON.stringify(v)).join(',')+')')
  assert.equal(await run('init'),'ok')
  const prompt='第一行\n\n**产品替换要求：**\n- 第一条\n- 第二条'
  assert.equal(await run('fill',prompt),'ok')
  const target=JSON.parse(await run('submit'))
  assert.equal(target.length,2)
  await page.mouse.click(...target)
  assert.equal(await page.evaluate(()=>window.sent),1)
})

test('Flow keeps reference chips attached to an expanded composer above the viewport midpoint',async t=>{
  const browser=await chromium.launch({executablePath:chromium.executablePath()})
  t.after(()=>browser.close())
  const page=await browser.newPage({viewport:{width:1100,height:780}})
  await page.route('**/*',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:`
    <meta charset="utf-8">
    <section class="prompt-box-body" style="position:fixed;top:40px;left:40px;width:640px">
      <div class="ingredient-bar-container">
        <div class="chip-image-wrapper"><img class="chip-image" src="data:image/gif;base64,R0lGODlhAQABAAAAACw="></div>
        <div class="chip-image-wrapper"><img class="chip-image" src="data:image/gif;base64,R0lGODlhAQABAAAAACw="></div>
      </div>
      <textarea style="width:320px;height:120px"></textarea>
      <button class="settings-trigger-button" aria-label="设置触发器"><mat-icon>crop_9_16</mat-icon> Nano Banana 3 x1</button>
      <button id="go" onclick="if(event.isTrusted)window.sent++"><mat-icon>arrow_forward</mat-icon></button>
    </section>
    <script>window.sent=0</script>`}))
  await page.goto('https://flow.google.com/project/sample')
  const job={id:'xm-expanded',path:'/project/sample',model:'Nano Banana 3',ratio:'9:16',refs:2,count:1,video:false,resolution:'2K',thinking:'medium',duration:8}
  const run=(action,arg)=>page.evaluate('('+code+')('+[job,action,arg??null].map(v=>JSON.stringify(v)).join(',')+')')
  assert.equal(await run('init'),'ok')
  await page.evaluate(()=>{window['xm-expanded'].uploaded=2})
  assert.equal(await run('fill','第一段\n\n第二段参考素材'),'ok')
  const target=JSON.parse(await run('submit'))
  assert.equal(target.length,2)
  assert.equal(await page.evaluate(()=>window.sent),0)
})

test('Flow ignores hidden verification textareas when filling the real prompt editor',async t=>{
  const browser=await chromium.launch({executablePath:chromium.executablePath()})
  t.after(()=>browser.close())
  const page=await browser.newPage({viewport:{width:1100,height:780}})
  await page.route('**/*',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:`
    <meta charset="utf-8">
    <section class="prompt-box-body" style="position:fixed;bottom:32px;right:200px;width:480px">
      <div id="editor" contenteditable="true" style="width:320px;min-height:24px;white-space:pre-wrap"></div>
      <button class="settings-trigger-button">Nano Banana 3 x1</button>
      <button id="go" onclick="if(event.isTrusted)window.sent++">arrow_forward</button>
    </section>
    <textarea class="g-recaptcha-response" name="g-recaptcha-response" style="position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;border:0"></textarea>
    <script>window.sent=0</script>`}))
  await page.goto('https://flow.google.com/project/sample')
  const job={id:'xm-editor',path:'/project/sample',model:'Nano Banana 3',ratio:'9:16',refs:0,count:1,video:false,resolution:'2K',thinking:'medium',duration:8}
  const run=(action,arg)=>page.evaluate('('+code+')('+[job,action,arg??null].map(v=>JSON.stringify(v)).join(',')+')')
  assert.equal(await run('init'),'ok')
  assert.equal(await run('fill','只写入真正的提示词编辑框'),'ok')
  assert.equal(await page.locator('#editor').innerText(),'只写入真正的提示词编辑框')
  assert.equal(await page.locator('textarea.g-recaptcha-response').inputValue(),'')
  const target=JSON.parse(await run('submit'))
  assert.equal(target.length,2)
})

test('Flow protects dialogs and activates the focused send button under a transparent decoration once',async t=>{
  const browser=await chromium.launch({executablePath:chromium.executablePath()})
  t.after(()=>browser.close())
  const page=await browser.newPage({viewport:{width:1100,height:780}})
  const job={id:'xm-overlay',path:'/project/sample',model:'Nano Banana 3',ratio:'2:3',refs:2,count:1}
  const run=(action,arg)=>page.evaluate('('+code+')('+[job,action,arg??null].map(v=>JSON.stringify(v)).join(',')+')')
  await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:`
    <section style="position:fixed;bottom:32px;right:200px">
      <img width="48" height="48"><img width="48" height="48"><textarea></textarea>
      <button>Nano Banana 3 x1</button><button id="go" onclick="if(event.isTrusted) window.sent++">arrow_forward</button>
    </section>
    <div id="layer" style="position:fixed;bottom:32px;right:200px;width:120px;height:32px"></div>
    <dialog open>确认</dialog><script>window.sent=0</script>`}))
  await page.goto('https://flow.google.com'+job.path)
  assert.equal(await run('init'),'ok')
  await page.evaluate(()=>{window['xm-overlay'].uploaded=2})
  assert.equal(await run('fill','修改图1文案和相框边'),'ok')
  assert.equal(await run('submit'),'modal-send')
  await page.evaluate(()=>{
    document.querySelector('dialog').close()
    document.querySelector('#layer').style.background='black'
  })
  assert.equal(await run('submit'),'covered-send')
  await page.evaluate(()=>{document.querySelector('#layer').style.background='transparent'})
  assert.equal(await run('submit'),'keyboard-send')
  assert.equal(await page.evaluate(()=>document.activeElement.id),'go')
  await page.keyboard.press('Enter')
  assert.equal(await run('submit'),'changed')
  assert.equal(await page.evaluate(()=>window.sent),1)
})

for (const direct of [true,false]) test('Flow video retrieves only the original after '+(direct?'poster hover':'a blocked playback URL'),async t=>{
  const browser=await chromium.launch({executablePath:chromium.executablePath()})
  t.after(()=>browser.close())
  const page=await browser.newPage()
  await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:`
    <style>article button {visibility:hidden} article:hover button {visibility:visible}</style>
    <article><img width="420" height="240"><button></button></article>
    <button onclick="window.wrong=true">Generate</button>`}))
  await page.goto('https://flow.google.com/project/sample')
  const job={id:'xm-video',path:'/project/sample',video:true,resolution:'720P'}
  const run=action=>page.evaluate('('+code+')('+JSON.stringify(job)+',"'+action+'")')
  await page.evaluate(direct=>{
    window['xm-video']={sent:true,seen:new Set(),links:[]}
    window.downloads=0
    const tile=document.querySelector('article')
    const btn=tile.querySelector('button')
    btn.textContent=direct?'下载':'更多'
    tile.onmouseenter=()=>{
      if (tile.querySelector('video')) return
      const v=document.createElement('video')
      v.width=420;v.height=240
      v.src=URL.createObjectURL(new Blob(['not playable'],{type:'video/mp4'}))
      tile.querySelector('img').replaceWith(v)
      const originalFetch=window.fetch.bind(window)
      window.fetch=(url,...args)=>url===v.src?Promise.reject(Error('blocked')):originalFetch(url,...args)
    }
    btn.onclick=()=>{
      const menu=(label,action)=>{
        const b=document.createElement('button')
        b.textContent=label;b.onclick=action
        document.body.append(b)
      }
      const open=()=>{
        menu('270p GIF 动画',()=>window.wrong=true)
        menu('1080p 高清重塑 消耗 1 个点数',()=>window.wrong=true)
        menu('720p 原始尺寸',()=>{
          window.downloads++
          const a=document.createElement('a')
          a.href=URL.createObjectURL(new Blob(['0000ftypisom'],{type:'video/mp4'}))
          a.download='sing.mp4'
          a.click()
          URL.revokeObjectURL(a.href)
        })
      }
      if(direct)open()
      else menu('下载',open)
    }
  },direct)
  const point=await run('result')
  assert.match(point,/^hover:/)
  await page.mouse.move(...JSON.parse(point.slice(6)))
  let result='downloading'
  for(let i=0;i<30 && result==='downloading';i++){
    result=await run('result')
    await page.waitForTimeout(30)
  }
  assert.match(result,/^blob:https:\/\/flow.google.com\//)
  assert.deepEqual(await page.evaluate(()=>[window.downloads,!!window.wrong]),[1,false])
  assert.equal(await run('clean'),'ok')
})

test('Flow video captures the original from the hotbar download button without a resolution menu',async t=>{
  const browser=await chromium.launch({executablePath:chromium.executablePath()})
  t.after(()=>browser.close())
  const page=await browser.newPage({viewport:{width:1100,height:780}})
  let nativeDownloads=0
  page.on('download',()=>{nativeDownloads++})
  await page.route('**/*',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:`
    <meta charset="utf-8">
    <style>
      [hidden]{display:none}
      flow-video-tile{display:block;position:fixed;left:100px;top:100px;width:450px;height:253px}
      .container{position:relative;width:100%;height:100%}
      .thumbnail,video{width:450px;height:253px;object-fit:cover}
      .hover-overlay-has-progress-bar{position:absolute;left:0;top:0;visibility:hidden}
      flow-video-tile:hover .hover-overlay-has-progress-bar{visibility:visible}
    </style>
    <flow-video-tile>
      <div class="container fluid">
        <img class="thumbnail fluid-media" width="450" height="253">
        <video class="fluid-media" hidden disablepictureinpicture></video>
        <div class="hover-overlay-has-progress-bar"><div class="hotbar-container fluid-media-hotbar">
          <flow-video-hotbar><flow-hotbar-container><div class="hotbar-inner dark">
            <button type="button" class="download-button dark" aria-label="下载"><mat-icon>download</mat-icon></button>
            <button type="button" class="mat-mdc-menu-trigger dark" aria-label="更多选项" aria-haspopup="menu"><mat-icon>more_vert</mat-icon></button>
          </div></flow-hotbar-container></flow-video-hotbar>
        </div></div>
      </div>
    </flow-video-tile>`}))
  await page.goto('https://flow.google.com/project/sample')
  await page.evaluate(()=>{
    window['xm-video-hotbar']={sent:true,seen:new Set(),links:[]}
    window.wrong=false
    const tile=document.querySelector('flow-video-tile')
    const img=tile.querySelector('img'),video=tile.querySelector('video')
    const playback=URL.createObjectURL(new Blob(['not playable'],{type:'video/mp4'}))
    const originalFetch=window.fetch.bind(window)
    window.fetch=(url,...args)=>url===playback?Promise.reject(Error('blocked')):originalFetch(url,...args)
    tile.onmouseenter=()=>{
      if(!video.hidden)return
      video.src=playback
      video.hidden=false
      img.style.display='none'
    }
    tile.querySelector('button.download-button').onclick=()=>{
      setTimeout(()=>{
        const a=document.createElement('a')
        a.href=URL.createObjectURL(new Blob(['0000ftypisom'],{type:'video/mp4'}))
        a.download='sample_demo.mp4'
        a.click()
        URL.revokeObjectURL(a.href)
      },900)
    }
    tile.querySelector('button[aria-label="更多选项"]').onclick=()=>{window.wrong=true}
  })
  const job={id:'xm-video-hotbar',path:'/project/sample',video:true,model:'Omni 1.2 Flash',ratio:'16:9',resolution:'720P',duration:8,count:1,mode:'ingredients',refs:1}
  const run=(action,arg)=>page.evaluate('('+code+')('+[job,action,arg??null].map(v=>JSON.stringify(v)).join(',')+')')
  const point=await run('result')
  assert.match(point,/^hover:/)
  await page.mouse.move(...JSON.parse(point.slice(6)))
  let result='downloading'
  for(let i=0;i<80 && result==='downloading';i++){
    result=await run('result')
    await page.waitForTimeout(50)
  }
  assert.match(result,/^blob:https:\/\/flow.google.com\//)
  assert.equal(nativeDownloads,0)
  assert.equal(await page.evaluate(()=>window.wrong),false)
  assert.deepEqual(await page.evaluate(async url=>{
    const file=await (await fetch(url)).blob()
    return [await file.slice(4,8).text(),file.type,Object.hasOwn(HTMLAnchorElement.prototype,'click')]
  },result),['ftyp','video/mp4',false])
  const download=page.waitForEvent('download',{timeout:3000})
  assert.equal(await run('save',result),'ok')
  const saved=await download
  assert.equal(saved.suggestedFilename(),'flow.mp4')
  assert.equal(saved.url(),result)
  assert.equal(await run('clean'),'ok')
})
