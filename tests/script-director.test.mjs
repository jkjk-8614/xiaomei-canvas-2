import { test } from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'vite'
import { chromium } from 'playwright-core'
import { canvasPortMatches, linkedGalleryPaths } from '../src/views/canvas/graph/canvasNodePorts.ts'

test('表格同一输入端口支持脚本与多图，合集只取图片', () => {
  for (const handle of ['prompt', 'file', 'image', 'image:portrait', 'mixed'])
    assert.ok(canvasPortMatches(handle, 'table'))
  assert.equal(canvasPortMatches('video', 'table'), false)
  const data = { uploadImages: ['product.png', 'clip.mp4', 'person.jpg'].map(path => ({ path, label: path })) }
  for (const type of ['uploadNode', 'assetNode'])
    assert.deepEqual(linkedGalleryPaths({ type, data }, { data: { kind: 'multi_table' } }), ['product.png', 'person.jpg'])
})

test('拆镜等待上游和模型期间都能取消，旧请求不影响重试，按提纲分批预览后一次替换', async t => {
  const bundle = await build({
    configFile: false, define: { 'process.env.NODE_ENV': '"production"' }, logLevel: 'error',
    build: { write: false, lib: { entry: 'tests/script-director-fixture.js', name: 'director', formats: ['iife'] } },
  })
  const browser = await chromium.launch({ executablePath: chromium.executablePath() })
  t.after(() => browser.close())
  const page = await browser.newPage()
  page.setDefaultTimeout(5000)
  page.on('pageerror', error => t.diagnostic(error.message))
  await page.route('https://canvas.local/**', route => route.fulfill({
    contentType: 'text/html', body: '<div id="root" style="width:810px;height:500px"></div>',
  }))
  await page.goto('https://canvas.local/')
  for (const item of [bundle].flat()[0].output) {
    if (item.fileName.endsWith('.css')) await page.addStyleTag({ content: item.source })
    if (item.type === 'chunk') await page.addScriptTag({ content: item.code })
  }
  const start = page.getByText('开始拆镜', { exact: true })
  const cancel = page.getByText('取消拆镜', { exact: true })
  await page.getByRole('button', { name: 'AI 拆镜' }).click()
  await start.click()
  await page.locator('.mt-ai-progress progress').waitFor()
  await cancel.click()
  await start.waitFor()
  await page.evaluate(() => { window.ready = true; window.release() })
  await start.click()
  await page.waitForFunction(() => window.requests.length > 0)
  assert.deepEqual(await page.evaluate(() => window.requests[0].imagePaths), [])
  assert.doesNotMatch(await page.evaluate(() => window.requests[0].systemPrompt), /张参考图/)
  await page.getByText('已用 0:01').waitFor()
  await cancel.click()
  assert.ok(await page.evaluate(() => window.cancelled === window.requests[0].runId))
  await start.click()
  await page.waitForFunction(() => window.requests.length === 2)
  await page.evaluate(() => {
    const reply = JSON.stringify({ sections: [{ shots: [{ visual: '日出', seconds: 2 }] }] })
    window.requests[0].resolve({ reply })
    window.dispatchEvent(new CustomEvent('xiaomei:canvas-chat-stream', {
      detail: { kind: 'delta', text: reply, runId: window.requests[1].runId },
    }))
  })
  await page.getByText(/已识别 1 镜/).waitFor()
  assert.equal(await page.evaluate(() => window.patches.length), 0)
  await cancel.click()
  await start.waitFor()

  await page.evaluate(() => {
    window.directorData.request = '3分钟'
    window.directorData.imagePaths = ['product.png', 'person.jpg']
    window.directorData.connected.image = window.directorData.imagePaths
    window.directorData.upstreamText = '时长：3分钟\n比例：9:16\n### 镜头01｜00:00—00:12\n### 镜头02｜00:12—00:25\n### 镜头03｜00:25—00:40\n### 镜头04｜00:40—00:55'
  })
  await start.click()
  await page.waitForFunction(() => window.requests.length === 3)
  assert.match(await page.evaluate(() => window.requests.at(-1).userPrompt), /55–180 秒，共 125 秒/)
  await page.evaluate(() => {
    const shots = Array.from({ length: 12 }, (_, j) => ({ visual: '提纲' + j, seconds: j === 11 ? 15 : 10 }))
    window.requests.at(-1).resolve({ reply: JSON.stringify({ shots }) })
  })
  for (let i = 0; i < 2; i++) {
    await page.waitForFunction(n => window.requests.length === n, i + 4)
    const prompt = await page.evaluate(index => {
      const req = window.requests.at(-1)
      const shots = Array.from({ length: index ? 12 : 4 }, (_, j) => ({ visual: '画面' + (12 * index + j), audio: j ? '风声' : '口播：天亮了。', seconds: 2.5 }))
      req.resolve({ reply: JSON.stringify({ sections: [{ shots }] }) })
      return req.userPrompt
    }, i)
    assert.ok(prompt.includes(i ? '55–180 秒' : '0–55 秒'))
    if (i) assert.ok(prompt.includes('镜头05，10秒 提纲0'))
  }
  await page.getByText(/已补齐 55–180 秒/).waitFor()
  const batches = await page.evaluate(() => window.requests.slice(2).map(({ imagePaths, systemPrompt }) => ({ imagePaths, systemPrompt })))
  assert.equal(batches.length, 3)
  for (const batch of batches) {
    assert.deepEqual(batch.imagePaths, ['product.png', 'person.jpg'])
    assert.match(batch.systemPrompt, /2 张参考图/)
  }
  assert.equal(await page.evaluate(() => window.patches.length), 0)
  await page.getByText('替换原表', { exact: true }).click()
  const table = await page.evaluate(() => window.patches.at(-1).table)
  assert.deepEqual(table.sections.map(s => s.start), Array.from({ length: 16 }, (_, i) => i))
  assert.equal(table.rows.length, 16)
  assert.ok(table.rows.every((row, i) => row[0] === String(i + 1).padStart(2, '0') && Number.isInteger(Number(row[5]))))
  assert.deepEqual(table.rows.slice(0, 4).map(row => row[5]), ['12','13','15','15'])
  assert.equal(table.rows.reduce((sum, row) => sum + Number(row[5]), 0), 180)

  await page.evaluate(() => {
    window.directorData.request = ''
    window.directorData.upstreamText = '时长：3分钟\n# 第一幕：出发\n### 镜头01｜00:00—00:12\n### 镜头02｜00:12—00:25\n# 第二幕：到达\n### 镜头03｜00:25—00:55'
  })
  await page.getByRole('button', { name: 'AI 拆镜' }).click()
  await page.getByText(/参考图 2 张/).waitFor()
  assert.equal(await page.locator('.mt-ai-references > span').count(), 2)
  await start.click()
  for (const n of [2, 1]) {
    await page.waitForFunction(count => window.requests.length === count, 8 - n)
    const prompt = await page.evaluate(count => {
      const req = window.requests.at(-1)
      const sections = Array.from({ length: count }, () => ({ shots: [{ visual: '车站', audio: '口播：到站了。', seconds: 3 }] }))
      req.resolve({ reply: JSON.stringify({ sections }) })
      return req.userPrompt
    }, n)
    assert.ok(prompt.includes(n === 2 ? '只输出「第一幕：出发」' : '只输出「第二幕：到达」'))
  }
  await page.getByText(/原稿分镜合计 55 秒/).waitFor()
  await page.getByText(/2 幕 · 3 镜/).first().waitFor()
  assert.deepEqual(await page.locator('.mt-script-section strong').allTextContents(), ['2 镜', '1 镜'])
  await page.getByText('替换原表', { exact: true }).click()
  assert.deepEqual(await page.evaluate(() => window.patches.at(-1).table.sections),
    [{ start: 0, title: '第一幕：出发' }, { start: 2, title: '第二幕：到达' }])
  await page.evaluate(() => { window.directorData.upstreamText = '' })
  await page.getByRole('button', { name: 'AI 拆镜' }).click()
  await start.click()
  await page.getByText(/请连接提示词、智能对话或脚本文件/).first().waitFor()
  assert.equal(await page.evaluate(() => window.requests.length), 7)
})
