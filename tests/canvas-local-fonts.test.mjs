import test from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'vite'
import { chromium } from 'playwright-core'
import { localText, textPosition } from '../src/views/canvas/batch/batchTypography.ts'
import { parseDetailPlan, renderDetails } from '../src/views/ecommerce/detailPlanner.ts'

const font = { family: 'Microsoft YaHei', label: '微软雅黑' }
const settings = {
  category: '通用商品', name: '春联', count: 1, products: 1, refs: 1, localType: true,
  language: '中文', font: '旧字体', richness: '中等', models: 0, pose: '', contrast: 0,
  ratio: '9:16', extra: '', copy: '每屏需要文案',
  studies: [{path:'reference.png', composition:'下方陈列', palette:'金红', lighting:'侧光', typography:'参考图字形', textPosition:'左上'}],
}
const plan = { art:'红白', screens:[{ title:'新春|好礼', subtitle:'福气满满', tags:['平安','吉祥'], specs:['50cm'],
  reference:1, subject:'正面平铺', focus:'介绍细节' }] }

test('自由策划连续居中时分散图文位置，底图避让实际排字区域', () => {
  const options = { ...settings, count: 5, refs: 0, studies: [], ratio: '1:1' }
  const raw = { ...plan, screens: Array(5).fill({ ...plan.screens[0], textPosition: '上方居中' }) }
  const screens = renderDetails(parseDetailPlan(JSON.stringify(raw), options), options)
  assert.deepEqual(screens.map(s => s.detail.textPosition), ['上方居中', '左侧', '上方居中', '右侧', '上方居中'])
  assert.match(screens[1].prompt, /主体放在右半幅/)
  assert.match(screens[3].prompt, /主体放在左半幅/)
})

test('三张商品图后使用本屏样本，无模特仍可展示相框内的照片', () => {
  const options = { ...settings, products: 3, name: '全家福相框', models: 0 }
  const rows = parseDetailPlan(JSON.stringify(plan), options)
  for (const localType of [true, false]) {
    const [screen] = renderDetails(rows, { ...options, localType })
    assert.match(screen.prompt, /第 4 张是本屏视觉样本/)
    assert.match(screen.prompt, /嵌入同类题材的原创照片/)
    assert.match(screen.prompt, /照片可含人物/)
  }
})

test('参考图的文字区域同时用于底图留白和本地双行排版', () => {
  const study = { ...settings.studies[0], layout: { rows:2, align:'left', area:[0.12,0.13,0.63,0.25] } }
  const options = { ...settings, studies:[study] }
  const rows = parseDetailPlan(JSON.stringify(plan), options)
  const [screen] = renderDetails(rows, options)
  assert.match(screen.prompt, /左起12%，上起13%，宽63%，高25%/)
  assert.match(screen.prompt, /高度 42% 为完整背景/)
  const result = localText({headline:'岁月流转家是港湾',detail:screen.detail},font,'每屏需要文案','中等',study)
  assert.deepEqual(result.area, study.layout.area)
  assert.equal(result.title, '岁月流转\n家是港湾')
})

test('本地排版隔离参考字形和文案，旧 AI 模式仍可恢复', () => {
  const rows = parseDetailPlan(JSON.stringify(plan), settings)
  const [screen] = renderDetails(rows, settings)
  assert.match(screen.prompt, /左上留出/)
  assert.match(screen.prompt, /金红/)
  assert.doesNotMatch(screen.prompt, /旧字体|参考图字形|新春|福气满满|平安/)
  assert.match(screen.prompt, /第 2 张是本屏视觉样本/)
  const item = { headline: screen.title, detail: screen.detail }
  const copy = mode => localText(item, font, mode, '中等')
  assert.equal(copy('每屏需要文案').title, '新春\n好礼')
  assert.equal(copy('每屏需要文案').body, '福气满满\n平安   吉祥')
  assert.equal(copy('每屏可加短标题').body, '')
  assert.equal(copy('每屏只标参数').body, '50cm')
  assert.equal(copy('每屏只标参数').title, '')
  assert.equal(copy('全部无文字'), undefined)
  assert.equal(copy('预留文案区域'), undefined)
  assert.equal(localText(item, undefined, '每屏需要文案', '精简'), undefined)
  assert.equal(textPosition('__proto__'), '上方居中')
  const [original] = renderDetails(rows, { ...settings, localType:false })
  assert.match(original.prompt, /参考图字形/)
  assert.match(original.prompt, /福气满满/)
})

test('在批量节点选字体、标记商用、换位置，缺字不提交，仅绑定的套图附加本屏参考图', async t => {
  const bundle = await build({ configFile:false, define:{ 'process.env.NODE_ENV':'"production"' }, logLevel:'error',
    build:{ write:false, lib:{entry:'tests/canvas-navigation-fixture.js',name:'fonts',formats:['iife']} } })
  const browser = await chromium.launch({ executablePath:chromium.executablePath() })
  t.after(() => browser.close())
  const page = await browser.newPage({viewport:{width:1750,height:1000}})
  page.setDefaultTimeout(5000)
  await page.route('https://canvas.local/**', route => route.fulfill({
    contentType:'text/html', body:'<!doctype html><div id="root" style="height:100vh"></div>',
  }))
  await page.goto('https://canvas.local/')
  await page.evaluate(() => {
    window.testNodes = [{id:'batch',type:'specialistNode',position:{x:120,y:20},data:{
      kind:'batch_gen',title:'批量生图',productName:'春联',screenCount:1,
      slotPaths:{image:['sample.png'],'image:reference':['reference.png']},skuTemplatePath:'template.png',
      skuItems:[{headline:'红色套装',prompt:'红色背景',skuImagePath:'sample.png'}],
    }}]
  })
  for (const item of [bundle].flat()[0].output) {
    if (item.type === 'chunk') await page.addScriptTag({content:item.code})
    else if (item.fileName.endsWith('.css')) await page.addStyleTag({content:item.source})
  }
  await page.addStyleTag({content:'.canvas-view-host,.canvas-fullscreen,.canvas-stage-full{height:100vh}'})
  await page.evaluate(({font, plan}) => {
    window.requests = []
    window.chats = []
    window.api.listCanvasFonts = async () => [font,{family:'Arial',label:'Arial'}]
    window.api.checkCanvasFonts = async () => { if (window.invalidFont) throw new Error('本地字体缺少字符') }
    window.api.createTask = async input => {
      window.requests.push(input)
      return { id:String(window.requests.length), status:'succeeded', resultPaths:[], ...input }
    }
    window.api.runMultimodalChat = async input => {
      window.chats.push(input)
      const data = input.systemPrompt.includes('逐张观察')
        ? {images:[{number:1,composition:'居中',lighting:'侧光',palette:'金红',typography:'原图字体',
            textPosition:'上方居中',layout:{area:[0.1,0.07,0.8,0.21],align:'center',
              titleScale:0.09,bodyRatio:0.35,titleColor:'#68411e',bodyColor:'#fffAE6',barColor:'#633212'}}]}
        : window.chats.length === 3
          ? {...plan, screens:[{...plan.screens[0], title:'商品标题', textPosition:'右上'}]}
          : plan
      return { reply:JSON.stringify(data) }
    }
    window.workbench.setState({refreshTasks:async()=>{},providers:[{
      id:'mock',name:'test',hasKey:true,enabled:true,transport:'http',baseUrl:'https://example.invalid',
      models:['gpt-image-1','gpt-4o'],modelKinds:{'gpt-image-1':'image','gpt-4o':'chat'},
    }]})
  }, {font,plan})
  const button = name => page.getByRole('button',{name,exact:true})
  await button('本地字体').click()
  assert.notEqual(await page.locator('.batch-font-dialog').evaluate(d => getComputedStyle(d).backgroundColor), 'rgba(0, 0, 0, 0)')
  await page.getByLabel('搜索本地字体').fill('YaHei')
  const list = page.getByLabel('本地字体列表')
  await list.getByRole('option',{selected:true}).getByTitle(font.family,{exact:true}).waitFor()
  await page.getByText('我已确认「微软雅黑」商用授权').click()
  await button('应用到整批').click()
  await button('当前本地字体：微软雅黑，点击更换字体').click()
  await page.getByTitle('只看已确认商用授权的字体').click()
  assert.equal(await list.getByRole('option').count(),1)
  await button('应用到整批').click()
  const analysis = page.getByRole('checkbox',{name:/分析参考图/})
  assert.equal(await analysis.isChecked(),true)
  await button('生成分屏提示词').click()
  await button('编辑提示词').click()
  await page.getByLabel('本地排版位置').selectOption('右下')
  await button('完成').click()
  await page.evaluate(() => { window.invalidFont = true })
  const run = page.locator('.canvas-batch-primary-run')
  await run.click()
  await page.getByText('本地字体缺少字符').waitFor()
  assert.equal(await page.evaluate(()=>window.requests.length),0)
  await page.evaluate(() => { window.invalidFont = false })
  await run.click()
  await page.waitForFunction(()=>window.requests.length === 1)
  assert.equal(await page.evaluate(()=>window.chats.length),2)
  assert.equal(await button('主图').count(), 0)
  await analysis.uncheck()
  assert.equal(await page.getByText('重新分析全部参考图').count(),0)
  await button('生成分屏提示词').click()
  await page.waitForFunction(()=>document.querySelector('.canvas-batch-overview-headline')?.value === '商品标题')
  const chats = await page.evaluate(()=>window.chats)
  assert.equal(chats.length,3)
  assert.deepEqual(chats[2].imagePaths,['sample.png'])
  assert.doesNotMatch(chats[2].systemPrompt,/金红|逐张观察/)
  await button('生成').click()
  await page.waitForFunction(()=>window.requests.length === 2)
  await button('批量 SKU').click()
  await run.click()
  await page.waitForFunction(()=>window.requests.length === 3)
  const requests = await page.evaluate(()=>window.requests)
  assert.deepEqual(requests.map(r => r.referencePaths), [
    ['sample.png', 'reference.png'], ['sample.png'], ['sample.png'],
  ])
  assert.match(requests[0].prompt, /第 2 张是本屏视觉样本/)
  for (const request of requests) {
    assert.doesNotMatch(request.prompt,/原图字体|新春|福气满满|商品标题|Microsoft YaHei/)
    assert.match(request.prompt,/摄影底图/)
    assert.equal(request.params.localTypography.family,font.family)
  }
  assert.equal(requests[0].params.localTypography.title,'新春\n好礼')
  assert.equal(requests[0].params.localTypography.align,'right')
  assert.deepEqual(requests[0].params.localTypography.titleColor, [104,65,30])
  assert.deepEqual(requests[0].params.localTypography.bodyColor, [255,250,230])
  assert.deepEqual(requests[0].params.localTypography.barColor, [99,50,18])
  assert.equal(requests[0].params.localTypography.titleScale,0.09)
  assert.equal(requests[0].params.localTypography.bodyRatio,0.35)
  assert.deepEqual(requests[0].params.localTypography.area,[0.14,0.67,0.8,0.28])
  assert.match(requests[0].prompt,/右下留出/)
  assert.equal(requests[1].params.localTypography.title,'商品标题')
  assert.equal(requests[2].params.localTypography.title,'红色套装')
  await button('用 AI').click()
  await page.getByRole('button',{name:/AI 自动排版.*选本地字体/}).waitFor()
})
