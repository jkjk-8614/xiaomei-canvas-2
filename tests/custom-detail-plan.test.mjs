import test from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'vite'
import { chromium } from 'playwright-core'
import { customRows } from '../src/views/ecommerce/customDetailPlan.ts'

test('自定义策划按屏数选场景并保留空文案', () => {
  for (const count of [1, 2, 6, 7, 20]) {
    const rows = customRows({ count, category: '自动识别' }, '外观\n工艺')
    assert.equal(rows.length, count)
    assert.equal(rows[0].detail.scene, '首屏主视觉图')
    if (count > 1) {
      assert.equal(rows.at(-1).detail.scene, '产品信息')
      assert.equal(rows[1].focus, '工艺')
    }
    assert.ok(rows.every(r => r.headline === '' && r.detail.reference === null))
  }
})

test('七屏两张参考图只分配给前两屏', () => {
  const rows = customRows({ count: 7 }, '', '', ['a.png', 'b.png'])
  assert.deepEqual(rows.map(row => row.detail.reference), ['a.png', 'b.png', null, null, null, null, null])
})

test('整套文案保留多行、参数和共同说明，错误分屏不截断', () => {
  const parse = text => customRows({ count: 7 }, text, '', ['ref'])
  const rows = parse('蓝色背景\r\n## 第一屏：外观\r\n【第2屏】\r\n容量；20L\r\n\r\n3mm\n5mm\n8mm')
  assert.deepEqual(rows.map(r => r.prompt), ['蓝色背景\n外观', '蓝色背景\n容量；20L\r\n\r\n3mm\n5mm\n8mm'])
  assert.deepEqual(rows.map(r => r.detail.reference), ['ref', null])
  assert.equal(customRows({ count: 5 }, '', '第1张：商品')[0].prompt, '商品')
  assert.throws(() => parse('【第1屏】\n第2屏：参数'), /没有内容/)
  assert.throws(() => parse('第1屏：商品\n第3屏：参数'), /连续编号/)
  assert.throws(() => parse('第1屏：商品\n第1屏：参数'), /连续编号/)
  assert.throws(() => parse(Array.from({ length: 21 }, (_, i) => '第' + (i + 1) + '屏：商品').join('\n')), /20 屏/)
})

async function customPage(t) {
  const bundle = await build({ configFile: false, logLevel: 'error',
    define: { 'process.env.NODE_ENV': '"production"' },
    build: { write: false, lib: { entry: 'tests/canvas-navigation-fixture.js', name: 'customDetail', formats: ['iife'] } } })
  const browser = await chromium.launch({ executablePath: chromium.executablePath() })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1800, height: 1100 } })
  page.setDefaultTimeout(4500)
  await page.route('https://canvas.local/**', route => route.fulfill({
    contentType: 'text/html', body: '<!doctype html><div id="root" style="height:100vh"></div>',
  }))
  await page.goto('https://canvas.local/')
  await page.evaluate(() => {
    window.testNodes = [{ id: 'batch', type: 'specialistNode', position: { x: 50, y: 30 }, data: {
      kind: 'batch_gen', title: '批量生图', productName: '红包', screenCount: 7,
      slotPaths: { image: ['goods.png'], 'image:reference': Array.from({ length: 11 }, (_, i) => i + '.png') },
    } }]
  })
  for (const item of [bundle].flat()[0].output) {
    if (item.type === 'chunk') await page.addScriptTag({ content: item.code })
    else if (item.fileName.endsWith('.css')) await page.addStyleTag({ content: item.source })
  }
  await page.addStyleTag({ content: '.canvas-view-host,.canvas-fullscreen,.canvas-stage-full{height:100vh}' })
  await page.evaluate(() => {
    window.requests = []
    window.api.runMultimodalChat = async () => { window.requests.push('chat') }
    window.api.createTask = async input => {
      window.requests.push(input)
      return { id: 'test', status: 'succeeded', resultPaths: [], ...input }
    }
    window.workbench.setState({ refreshTasks: async () => {}, providers: [{
      id: 'mock', name: 'test', hasKey: true, enabled: true, transport: 'http', baseUrl: 'https://example.invalid',
      models: ['gpt-image-1'], modelKinds: { 'gpt-image-1': 'image' },
    }] })
  })
  const button = name => page.getByRole('button', { name, exact: true })
  return { page, button, edit: button('编辑提示词') }
}

test('整套粘贴后本地拆屏，保留编辑，提交时逐屏匹配并合并最新视觉要求', async t => {
  const { page, button, edit } = await customPage(t)
  const request = page.getByLabel('提示词 / 产品卖点', { exact: true })
  await request.fill('【第1屏】\n全貌\n【第2屏】\n烫金；细节')
  await page.getByLabel('统一视觉要求', { exact: true }).fill('旧风格')
  await button('自定义策划').click()
  await edit.nth(1).waitFor()
  assert.equal(await edit.count(), 2)
  await edit.first().click()
  const prompt = page.getByLabel('本屏提示词')
  assert.equal(await prompt.inputValue(), '全貌')
  await prompt.fill('正面全貌')
  await button('仅保存参数').click()
  await button('自定义策划').click()
  await page.getByLabel('统一视觉要求', { exact: true }).fill('柔光白底')
  await page.locator('.canvas-batch-primary-run').click()
  await page.waitForFunction(() => window.requests.length >= 2)
  const jobs = await page.evaluate(() => window.requests)
  assert.deepEqual(jobs.map(job => job.referencePaths), [['goods.png', '0.png'], ['goods.png', '1.png']])
  for (const job of jobs) {
    assert.match(job.prompt, /红包/)
    assert.equal(job.prompt.split('柔光白底').length, 2)
    assert.doesNotMatch(job.prompt, /旧风格/)
  }
  assert.match(jobs[0].prompt, /正面全貌/)
  assert.doesNotMatch(jobs[0].prompt, /烫金/)
  assert.match(jobs[1].prompt, /烫金；细节/)
  assert.doesNotMatch(jobs[1].prompt, /全貌/)
  await request.fill('第1屏：新版\n第2屏：背面')
  await button('自定义策划').click()
  await button('替换为自定义策划').click()
  await edit.first().click()
  assert.equal(await prompt.inputValue(), '新版')
})

test('七屏十一图本地策划，第二屏可取消、保存和独立生图', async t => {
  const { page, button, edit } = await customPage(t)
  await button('自定义策划').click()
  await edit.nth(6).waitFor()
  assert.equal(await edit.count(), 7)
  await edit.nth(1).click()
  const drawer = page.getByRole('dialog', { name: '编辑第 2 屏' })
  const reference = drawer.getByLabel('本屏参考图', { exact: true })
  assert.equal(await reference.inputValue(), '1.png')
  assert.equal(await reference.locator('option').count(), 12)
  const title = drawer.getByLabel('主标题', { exact: true })
  await title.fill('草稿取消')
  await drawer.getByRole('button', { name: '关闭' }).click()
  await edit.nth(1).click()
  assert.equal(await title.inputValue(), '')
  await title.fill('烫金迎春')
  await reference.selectOption('2.png')
  await drawer.getByLabel('页面比例').selectOption('1:1')
  await drawer.getByLabel('本屏模特').selectOption('隐藏')
  if (process.env.XM_SHOT) await page.screenshot({ path: process.env.XM_SHOT })
  assert.match(await drawer.getByLabel('本屏提示词').inputValue(), /烫金迎春/)
  await button('仅保存参数').click()
  await button('自定义策划').click()
  await edit.nth(1).click()
  assert.equal(await title.inputValue(), '烫金迎春')
  assert.equal(await reference.inputValue(), '2.png')
  assert.deepEqual(await page.evaluate(() => window.requests), [])
  await title.fill('烫金新春')
  await button('生成本屏').click()
  await page.waitForFunction(() => window.requests.length > 0)
  const requests = await page.evaluate(() => window.requests)
  assert.equal(requests.length, 1)
  assert.deepEqual(requests[0].referencePaths, ['goods.png', '2.png'])
  assert.equal(requests[0].params.size, '1024x1024')
  assert.match(requests[0].prompt, /烫金新春/)
  await page.evaluate(() => {
    window.api.saveCanvasFiles = async (paths, screens) => {
      window.downloaded = { paths, screens }
      return paths.length
    }
    window.workbench.setState({ tasks: [{ id: 'test', status: 'succeeded', resultPaths: ['random.png'] }] })
  })
  await page.getByTitle('批量下载已完成结果图').click()
  assert.deepEqual(await page.evaluate(() => window.downloaded), {
    paths: ['random.png'], screens: [{ number: 2, title: '烫金新春' }],
  })
})
