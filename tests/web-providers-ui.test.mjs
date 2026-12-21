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
      webPlatforms:async()=>[{id:'flow',name:'Google Flow',home:'https://flow.google.com/',queueKinds:['video']},{id:'doubao',name:'豆包',home:'https://www.doubao.com/chat/',queueKinds:[]}],
      openExternalUrl:async url=>{window.externalUrl=url},
      webMedia:async id=>media[id],
      getCanvasWorkspace:async()=>({canvases:[{id:'a',title:'待接收画布'}]}),
      doubaoOptions:async kind=>({models:[],ratios:[],current:kind==='image'?'Seedream 5.5':'Seedance 2.0 Mini',quota:'7次'}),
      prepareDoubao:async (kind, opts)=>{window.actions.push([kind,opts]);return true},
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
  const webSite=name=>page.locator('section[aria-labelledby=api-group-web] .api-provider-nav')
    .filter({hasText:name}).click()
  await page.locator('.api-catalog tr').filter({hasText:'彦祖中转站'}).getByText('添加平台').click()
  await page.getByText(/YANZU_API_KEY/).waitFor()
  await webSite('Google Flow')
  await page.getByText('Flow 生成设置').waitFor()
  assert.equal(await page.getByText(/YANZU_API_KEY/).count(),0)
  const external=page.getByText('系统浏览器打开 ↗',{exact:true})
  assert.equal(await external.isVisible(),false)
  assert.equal(await external.count(),0)
  assert.equal(await page.getByRole('button',{name:/联网搜索/}).count(),0)
  await webSite('豆包')
  assert.equal(await external.isVisible(),false)
  await page.locator('.web-platform summary').click()
  await external.click()
  assert.equal(await page.evaluate(()=>window.externalUrl),'https://www.doubao.com/chat/')
  await click('打开内置窗口')
  await click('导入本地下载')
  const imported=page.locator('.web-result').filter({hasText:'网页新素材'})
  await imported.getByText('PNG',{exact:true}).waitFor()
  await page.locator('.web-inbox select').selectOption('a')
  await click('发送')
  await page.getByText(/已发送至/).waitFor()
  assert.deepEqual(await page.evaluate(()=>window.actions),['doubao',['doubao','m','a']])
  await webSite('Google Flow')
  await page.getByText('Flow 生成设置').waitFor()
  assert.equal(await page.locator('.web-result').count(),0)
  page.once('dialog', dialog=>dialog.dismiss())
  await click('清除本站登录数据')
  assert.equal(await page.evaluate(()=>window.actions.length),2)
  page.once('dialog', dialog=>dialog.accept())
  await click('清除本站登录数据')
  await page.getByText(/的网站数据已清除/).waitFor()
  assert.equal(await page.evaluate(()=>window.actions.at(-1)),'clear-flow')
  await page.evaluate(()=>{
    const {react,dom,CanvasPaintModel}=window.fixture
    const root=dom.createRoot(document.body.appendChild(document.createElement('div')))
    const flow={id:'flow',name:'Google Flow',transport:'flow',models:['Nano Banana 3']}
    Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>window.actions.push(text)}})
    window.renderPicker=providers=>root.render(react.createElement(CanvasPaintModel,{
      providers,activeProvider:providers.at(0),model:providers.length?'Nano Banana 3':'',
      doubao:{prompt:'上游提示词\n画面要求',onSelect:value=>{window.selectedDoubao=value}},onSelect:()=>{throw Error('unexpected API selection')},
    }))
    window.renderPicker([flow])
  })
  await click('生图模型与平台')
  await page.locator('.paint-model-columns').getByRole('button',{name:'豆包'}).click()
  await page.getByText(/剩余 7次/).waitFor()
  assert.equal(await page.locator('.paint-model-columns').getByRole('button',{name:'Flow',exact:true}).count(),1)
  await page.getByLabel('豆包模型').selectOption('Seedream 4.5')
  await click('9:16')
  assert.deepEqual(await page.evaluate(()=>window.selectedDoubao),{model:'Seedream 4.5',ratio:'9:16'})
  assert.equal(await page.getByRole('button',{name:'复制提示词并打开豆包'}).count(),0)
  await page.getByText(/自动上传参考图/).waitFor()
  await page.keyboard.press('Escape')
  await page.evaluate(()=>window.renderPicker([]))
  await click('生图模型与平台')
  await page.getByLabel('豆包模型').waitFor()
  await page.keyboard.press('Escape')
  await page.evaluate(()=>{
    const {react,dom,DoubaoControls,api}=window.fixture
    api.doubaoOptions=async()=>({models:[{name:'Seedance 2.5',locked:true,cost:'5'},{name:'Seedance 2.0 Mini',locked:false,cost:null}],
      ratios:['自动','3:4','9:16'],current:'Seedance 2.0 Mini',quota:'0次'})
    dom.createRoot(document.body.appendChild(document.createElement('div'))).render(
      react.createElement(DoubaoControls,{kind:'video',prompt:''}))
  })
  await page.getByText(/剩余 0次/).waitFor()
  assert.equal(await page.getByRole('button',{name:'打开豆包',exact:true}).isDisabled(),true)
  assert.equal(await page.getByRole('option',{name:/Seedance 2.5/}).isDisabled(),true)
  const duration=page.getByLabel('豆包时长')
  assert.equal(await duration.getAttribute('min'),'4')
  assert.equal(await duration.getAttribute('max'),'15')
  assert.equal(await duration.inputValue(),'10')
  await page.evaluate(()=>{
    const {react,dom,CanvasPaintParameters}=window.fixture
    function Params(){
      const [fields,set]=react.useState({paintRatio:'3:4'})
      return react.createElement(CanvasPaintParameters,{
        fields,activeProvider:{id:'flow',transport:'flow'},modelName:'Nano Banana 3',
        allowNativeOptions:true,rememberDefaults:false,onPatch:p=>set(old=>({...old,...p})),
      })
    }
    dom.createRoot(document.body.appendChild(document.createElement('div'))).render(react.createElement(Params))
  })
  await page.getByRole('button',{name:/生成参数：3:4 · 2K · 思考中/}).click()
  await page.getByText('深度适中').waitFor()
  await click('1K')
  await click('高')
  await page.getByRole('button',{name:/生成参数：3:4 · 1K · 思考高/}).waitFor()
  assert.deepEqual(errors,[])
})
