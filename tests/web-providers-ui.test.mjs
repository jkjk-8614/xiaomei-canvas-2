import {test} from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'vite'
import {chromium} from 'playwright-core'

test('Settings switches isolated web platforms, imports and sends to the selected canvas', { timeout:30000 }, async t => {
  const bundle = await build({ configFile:false,define:{'process.env.NODE_ENV':'"production"'},logLevel:'error',build:{
    write:false, lib:{entry:'tests/web-provider-fixture.js',name:'fixtureApp',formats:['iife']}
  }})
  const browser = await chromium.launch({executablePath:chromium.executablePath()})
  t.after(()=>browser.close())
  const page = await browser.newPage({viewport:{width:1000,height:800}})
  page.setDefaultTimeout(6500)
  const errors=[]
  page.on('pageerror', err=>errors.push(err.message))
  await page.setContent('<!doctype html><main class="main api-settings-main"></main>')
  for (const item of [bundle].flat()[0].output) {
    if(item.type==='chunk') await page.addScriptTag({content:item.code})
    else if(item.fileName.endsWith('.css')) await page.addStyleTag({content:item.source})
  }
  await page.evaluate(()=>{
    window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener:()=>{}}
    window.__TAURI_INTERNALS__={transformCallback:()=>1,invoke:async()=>1}
    const {react,dom,SettingsView,api}=window.fixture
    window.actions=[]
    const media = {flow:[],doubao:[]}
    Object.assign(api,{
      webPlatforms:async()=>[{id:'flow',name:'Google Flow',queueKinds:['video']},{id:'doubao',name:'豆包',queueKinds:[]}],
      webMedia:async id=>media[id],
      getCanvasWorkspace:async()=>({canvases:[{id:'a',title:'待接收画布'}]}),
      openWebPlatform:async site=>window.actions.push(site),
      clearWebSession:async site=>window.actions.push('clear-'+site),
      importWebMedia:async site=>{
        const item={id:'m',path:'a.png',name:'网页新素材',size:1234}
        media[site]=[item]
        return item
      },
      listAssets:async()=>[],
      sendWebMedia:async(...args)=>window.actions.push(args),
    })
    dom.createRoot(document.querySelector('main')).render(react.createElement(SettingsView))
  })
  const click=name=>page.getByRole('button',{name,exact:true}).click()
  await click('网页模型')
  assert.equal(await page.getByRole('button',{name:/联网搜索/}).count(),0)
  await click('豆包')
  await click('打开内置窗口')
  await click('导入本地下载')
  await page.getByText(/网页新素材 · PNG/).waitFor()
  await page.locator('.web-inbox select').selectOption('a')
  await click('发送')
  await page.getByText(/已发送至/).waitFor()
  assert.deepEqual(await page.evaluate(()=>window.actions),['doubao',['doubao','m','a']])
  await page.locator('.web-platform').getByRole('button',{name:'Google Flow',exact:true}).click()
  await page.getByText('Flow 生成设置').waitFor()
  assert.equal(await page.locator('.web-result').count(),0)
  page.once('dialog', dialog=>dialog.dismiss())
  await click('清除本站登录数据')
  assert.equal(await page.evaluate(()=>window.actions.length),2)
  page.once('dialog', dialog=>dialog.accept())
  await click('清除本站登录数据')
  await page.getByText(/的网站数据已清除/).waitFor()
  assert.equal(await page.evaluate(()=>window.actions.at(-1)),'clear-flow')
  assert.deepEqual(errors,[])
})
