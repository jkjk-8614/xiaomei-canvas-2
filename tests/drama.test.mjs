import test from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { build } from 'vite'
import { dramaDurations, dramaRanges, parseDrama, dramaAssets } from '../src/views/canvas/video/dramaPlan.ts'

test('模型离散秒数、对白停顿和原稿顺序', () => {
  assert.deepEqual(dramaDurations(15,[4,5,8]), [5,5,5])
  assert.deepEqual(dramaDurations(13,[5,6,7,8],undefined,[7]), [7,6])
  assert.deepEqual(dramaRanges([7,6],13.3), [{start:0,end:7},{start:7,end:13.3}])
  assert.throws(() => dramaDurations(61,[5,10]))
  assert.throws(() => dramaDurations(301,[5,10]))
  assert.throws(() => dramaDurations(15,[5,10],'5+5'))
  const script = { shots:[{picture:'镜头一',lineCount:2,dialogue:'模型台词'},{picture:'镜头二',lineCount:0}] }
  const parsed = parseDrama(JSON.stringify(script),[5,10],['甲','乙'],'input')
  assert.equal(parsed.shots[0].dialogue, '甲\n乙')
  assert.throws(() => parseDrama(JSON.stringify(script),[5,10],['甲'],'input'))
  assert.throws(() => parseDrama('错误输出',[5],[],'input'))
  assert.equal(dramaAssets([],['ref.png'],{'ref.png':{role:'商品'}})[0].role,'商品')
})

test('短剧带货与复刻从素材绑定到分段和合片', async t => {
  const bundle = await build({configFile:false, logLevel:'error', define:{'process.env.NODE_ENV':'"production"'},
    build:{write:false,lib:{entry:'tests/drama-fixture.js',name:'dramaFixture',formats:['iife']}}})
  const browser = await chromium.launch({executablePath:chromium.executablePath()})
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport:{ width:1020,height:1300 } })
  page.setDefaultTimeout(3500)
  page.on('pageerror',e=>console.error(e.message))
  await page.route('https://test.invalid/**',r => r.fulfill({contentType:'text/html',body:'<!doctype html><div class="canvas-stage-full"><div id="root" style="display:flex;gap:20px;align-items:start"></div></div>'}))
  await page.goto('https://test.invalid/')
  for (const item of [bundle].flat()[0].output) {
    if (item.type==='chunk') await page.addScriptTag({content:item.code})
    else if (item.fileName.endsWith('.css')) await page.addStyleTag({content:item.source})
  }
  const sell = page.locator('.drama-node').first()
  await sell.locator('.vc-section-head .vc-input-port[data-handleid="image"]').waitFor()
  await sell.getByText('+ 人物').click()
  await sell.getByText('+ 商品').click()
  await sell.getByLabel('图1说明').fill('店主')
  await sell.getByLabel('对白模式').selectOption('full')
  await sell.getByLabel('对白原稿').fill('店主：欢迎。\n店主：看看这款。')
  await sell.getByText('生成全片策划').click()
  await sell.getByLabel('成片对白').fill('欢迎光临')
  await sell.getByText('展开分段视频和时间线').click()
  const first = await page.evaluate(() => window.latest)
  assert.equal(first.nodes.length,3)
  assert.equal(first.nodes[0].data.imageModel.model,'seedance2.5')
  assert.match(first.nodes[0].data.request,/欢迎光临/)
  assert.match(first.nodes[1].data.request,/看看这款/)
  assert.deepEqual(first.nodes[0].data.videoReferences,['ref1.png','ref2.png'])
  assert.equal(await sell.getByLabel('对白原稿').inputValue(),'店主：欢迎。\n店主：看看这款。')
  assert.deepEqual(await page.evaluate(() => window.runs),[])
  await sell.getByLabel('短剧要求').fill('更换场景')
  assert.ok(await sell.getByText('展开分段视频和时间线').isDisabled())
  const remake = page.locator('.drama-node').last()
  await remake.getByText('选择原片').click()
  await remake.getByText('+ 人物').click()
  await remake.getByText('检测对白停顿').click()
  await remake.getByText('推理原片并策划全片').click()
  await remake.getByLabel('全片流程').selectOption('auto')
  await remake.getByText('提交 2 段视频并合片').click()
  assert.deepEqual(await page.evaluate(() => window.runs), ['video','video','video_timeline'])
  assert.equal(await page.evaluate(() => window.latest.nodes[0].data.videoDuration),20)
  assert.deepEqual(await page.evaluate(() => window.calls[1].imagePaths),['ref3.png','frames.jpg'])
  assert.ok(await page.evaluate(() => window.calls.every(r => r.model==='vision-test' && r.providerId==='own')))
  if (process.env.DRAMA_PREVIEW) await page.screenshot({path:process.env.DRAMA_PREVIEW,fullPage:true})
})
