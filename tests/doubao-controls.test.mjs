import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {chromium} from 'playwright-core'

test('Doubao scopes options to the current mode, reads quota and prepares without submitting',async t=>{
  const browser=await chromium.launch({executablePath:chromium.executablePath()})
  t.after(()=>browser.close())
  const page=await browser.newPage()
  await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:'<body></body>'}))
  await page.goto('https://www.doubao.com/chat/')
  const script=await readFile('src-tauri/src/platforms/web_provider/doubao.js','utf8')
  const run=(step,overrides={})=>page.evaluate('('+script+')('+JSON.stringify({kind:'video',step,model:'Seedance 2.0 Fast',ratio:'9:16',seconds:8,...overrides})+')')
  await page.setContent('<article><div>剩余666次</div></article><div style="position:fixed;bottom:10px">'+
    '<button id="current">模型 Seedance 2.0 Mini</button><button id="size">自动 · 10s</button><span id="credits">今日剩余次数：7次</span></div>'+
    '<div role="menu"><div><span>Seedance 2.5</span><span>升级</span><div>旗舰视频 · 5倍消耗</div></div>'+
    '<button>Seedance 2.0 Mini</button><button id="fast">Seedance 2.0 Fast</button></div>'+
    '<div role="dialog"><span>自动</span><span>16:9</span><button id="vertical">9:16</button><input id="duration" type="range" min="4" max="15" value="10"></div>'+
    '<button type="submit">生成</button>')
  await page.evaluate(()=>{
    document.querySelector('#fast').onclick=()=>document.querySelector('#current').textContent='模型 Seedance 2.0 Fast'
    document.querySelector('#vertical').onclick=()=>document.querySelector('#size').textContent='9:16 · 10s'
    document.querySelector('#duration').oninput=e=>document.querySelector('#size').textContent='9:16 · '+e.target.value+'s'
    document.querySelector('[type=submit]').onclick=()=>window.submitted=true
  })
  const data=await run('scan')
  await page.waitForFunction(()=>performance.now()>=2000)
  assert.equal(data.quota,'7次')
  assert.equal(data.current,'Seedance 2.0 Mini')
  assert.deepEqual(data.ratios,['自动','16:9','9:16'])
  assert.deepEqual(data.models[0],{name:'Seedance 2.5',locked:true,cost:'5'})
  assert.equal(await run('choose',{model:'Seedance 2.5'}),false)
  assert.equal((await run('scan',{kind:'image'})).quota,null)
  await page.evaluate(()=>document.querySelector('#credits').textContent='剩余0次')
  assert.equal((await run('scan')).quota,'0次')
  await page.evaluate(()=>document.querySelector('#credits').remove())
  assert.equal((await run('scan')).quota,null)
  for (const step of ['mode','models','choose','sizes','ratio','duration','verify']) assert.equal(await run(step),true,step)
  await page.evaluate(()=>{
    const slider=document.querySelector('#duration')
    slider.min='0'
    slider.max='11'
    slider.value='6'
    slider.oninput=()=>document.querySelector('#size').textContent='9:16 · '+(Number(slider.value)+4)+'s'
  })
  for (const seconds of [4,10,15]) {
    assert.equal(await run('duration',{seconds}),true)
    assert.equal(await run('verify',{seconds}),true)
  }
  assert.equal(await page.evaluate(()=>!!window.submitted),false)
  await page.setContent(`
    <article><button onclick="window.wrong=true">视频生成</button></article>
    <div data-testid="message-composer" style="position:fixed;bottom:5px">
      <textarea></textarea>
      <button id="video">视频生成</button>
      <button id="model" hidden>模型 Seedance 2.0 Fast</button>
      <button id="params" aria-haspopup="menu" hidden>自动 · 10s</button>
    </div>
    <div role="menu" hidden>
      <button>自动</button><button>16:9</button><button id="vertical">9:16</button>
      <div role="slider" tabindex="0" aria-valuemin="0" aria-valuemax="11" aria-valuenow="6">10s</div>
    </div>`)
  await page.evaluate(()=>{
    const params=document.querySelector('#params')
    document.querySelector('#video').onclick=()=>{
      document.querySelector('#model').hidden=params.hidden=false
    }
    params.onpointerdown=()=>document.querySelector('[role=menu]').hidden=false
    document.querySelector('#vertical').onclick=()=>params.textContent='9:16 · 10s'
    document.querySelector('[role=slider]').onkeydown=e=>{
      const value=Number(e.target.ariaValueNow)+(e.key==='ArrowLeft'?-1:1)
      e.target.ariaValueNow=String(value)
      params.textContent='9:16 · '+(value+4)+'s'
    }
  })
  for (const step of ['mode','models','choose','sizes','ratio']) assert.equal(await run(step),true,step)
  for (const ready of [false,false,true]) assert.equal(await run('duration'),ready)
  assert.equal(await run('verify'),true)
  assert.equal(await page.evaluate(()=>!!window.wrong),false)
  await page.goto('https://example.org/chat/')
  assert.equal(await run('scan'),null)
})
