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
  const script=await readFile('src-tauri/src/web_provider/doubao.js','utf8')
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
  assert.equal(await page.evaluate(()=>!!window.submitted),false)
  await page.goto('https://example.org/chat/')
  assert.equal(await run('scan'),null)
})
