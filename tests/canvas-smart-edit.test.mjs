import { test } from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'vite'
import { chromium } from 'playwright-core'

test('智能改图框选层在悬停和按下时不遮挡原图，拖动仍能创建选区', async t => {
  const bundle = await build({
    configFile: false,
    define: { 'process.env.NODE_ENV': '"production"' },
    logLevel: 'error',
    build: {
      write: false,
      lib: { entry: 'tests/canvas-smart-edit-fixture.js', name: 'smartEdit', formats: ['iife'] },
    },
  })
  const browser = await chromium.launch({ executablePath: chromium.executablePath() })
  t.after(() => browser.close())
  const page = await browser.newPage()
  page.setDefaultTimeout(5000)
  await page.route('https://canvas.local/', route => route.fulfill({
    contentType: 'text/html',
    body: '<!doctype html><html data-theme="dark"><body style="margin:0"><div id="root" data-smart-edit-host style="height:100vh"></div></body></html>',
  }))
  await page.goto('https://canvas.local/')
  const { output } = [bundle].flat()[0]
  await page.addStyleTag({ content: output.find(file => file.fileName.endsWith('.css')).source })
  await page.addScriptTag({ content: output.find(file => file.type === 'chunk').code })
  const photo = page.getByAltText('智能改图原图')
  const before = await photo.screenshot()
  // 模拟宿主为普通按钮提供不透明的悬停和按下背景。
  await page.addStyleTag({ content: 'button:is(:hover, :active) { background: #333 }' })
  const surface = page.locator('.smart-edit-surface')
  await surface.hover({ position: { x: 30, y: 30 } })
  assert.ok(before.equals(await photo.screenshot()), '悬停时原图应保持可见')
  await page.mouse.down()
  assert.ok(before.equals(await photo.screenshot()), '按下时原图应保持可见')
  const box = await surface.boundingBox()
  await page.mouse.move(box.x + 150, box.y + 150)
  await page.locator('.smart-edit-mark.is-active').waitFor()
  await page.mouse.up()
  await page.locator('.smart-edit-region-editor').waitFor()
  const confirm = async text => {
    await page.getByLabel('区域修改要求').fill(text)
    await page.getByRole('button', { name: '确认区域修改' }).click()
  }
  await confirm('调整亮度')
  for (const [tool, text] of [['箭头','换成蓝色'], ['圆形','柔化'], ['文字','夏天']]) {
    await page.getByRole('button', { name: tool, exact: true }).click()
    const rect = await surface.boundingBox()
    await page.mouse.move(rect.x + 160, rect.y + 200)
    await page.mouse.down()
    await page.mouse.move(rect.x + 240, rect.y + 280)
    await page.mouse.up()
    await confirm(text)
  }
  await page.getByRole('button', { name: '撤销', exact: true }).click()
  assert.equal(await page.locator('.smart-edit-chip').count(), 3)
  await page.getByLabel('重做选区').click()
  await page.locator('.smart-edit-submit').click()
  const result = await page.evaluate(() => window.edited)
  assert.match(result.prompt, /箭头指向.*换成蓝色/)
  assert.match(result.prompt, /椭圆内.*柔化/)
  assert.match(result.prompt, /排印文字「夏天」/)
  assert.ok(result.mask.length > 4)
})
