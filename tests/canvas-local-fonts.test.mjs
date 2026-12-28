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

test('本地排版隔离参考字形和文案，旧 AI 模式仍可恢复', () => {
  const rows = parseDetailPlan(JSON.stringify(plan), settings)
  const [screen] = renderDetails(rows, settings)
  assert.match(screen.prompt, /左上留出/)
  assert.match(screen.prompt, /金红/)
  assert.doesNotMatch(screen.prompt, /旧字体|参考图字形|新春|福气满满|平安|第 2 张/)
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

test('在批量节点选字体、标记商用、换位置，缺字不提交，单品套图和批量 SKU 都只发商品图', async t => {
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
        ? {images:[{number:1,composition:'居中',lighting:'侧光',palette:'金红',typography:'原图字体'}]}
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
  for (const request of requests) {
    assert.deepEqual(request.referencePaths,['sample.png'])
    assert.doesNotMatch(request.prompt,/原图字体|新春|福气满满|商品标题|Microsoft YaHei/)
    assert.match(request.prompt,/摄影底图/)
    assert.equal(request.params.localTypography.family,font.family)
  }
  assert.equal(requests[0].params.localTypography.title,'新春\n好礼')
  assert.equal(requests[0].params.localTypography.align,'right')
  assert.match(requests[0].prompt,/右下留出/)
  assert.equal(requests[1].params.localTypography.title,'商品标题')
  assert.equal(requests[2].params.localTypography.title,'红色套装')
  await button('用 AI').click()
  await page.getByRole('button',{name:/AI 自动排版.*选本地字体/}).waitFor()
})
