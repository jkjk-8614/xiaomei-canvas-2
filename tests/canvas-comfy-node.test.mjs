import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import { build } from 'vite'
import { chromium } from 'playwright-core'

async function openHarness(t) {
  const bundle = await build({
    configFile: false,
    logLevel: 'error',
    define: { 'process.env.NODE_ENV': '"production"' },
    build: {
      write: false,
      lib: {
        entry: 'tests/canvas-comfy-node-fixture.js',
        name: 'comfyNodeTest',
        formats: ['iife'],
      },
    },
  })
  const browser = await chromium.launch({ executablePath: chromium.executablePath() })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1320, height: 920 }, deviceScaleFactor: 2 })
  page.setDefaultTimeout(15000)
  await page.route('http://tauri.localhost/**', route => route.fulfill({
    contentType: 'text/html; charset=utf-8',
    body: '<!doctype html><html lang="zh-CN" data-theme="pink" data-accent="pink"><head><meta charset="utf-8"></head><body style="margin:0"><div id="root"></div></body></html>',
  }))
  await page.goto('http://tauri.localhost/')
  for (const item of [bundle].flat()[0].output) {
    if (item.fileName.endsWith('.css')) await page.addStyleTag({ content: item.source })
    if (item.type === 'chunk') await page.addScriptTag({ content: item.code })
  }
  await page.locator('#card-upscale select.canvas-comfy-workflow-select').waitFor()
  return page
}

test('ComfyUI canvas node prioritizes primary inputs, hides seed in more settings, and keeps single primary button without dead whitespace', async t => {
  const page = await openHarness(t)
  const screenshotDir = process.env.COMFY_SCREENSHOT_DIR
  const upscale = page.locator('#card-upscale')
  const connected = page.locator('#card-connected')
  const complex = page.locator('#card-complex')
  const running = page.locator('#card-running')

  // 1. 零基础排序与去废话校验：常用图片外露，随机编号折进「更多设置」，废话全部移除
  await upscale.getByText('要处理的图片', { exact: true }).waitFor()
  await upscale.getByText('从左侧圆点连入图片', { exact: true }).waitFor()
  await upscale.getByRole('button', { name: '开始生成', exact: true }).waitFor()
  assert.equal(await upscale.locator('button.primary').count(), 1)
  assert.equal(await running.locator('button.primary').count(), 1)
  assert.equal(await upscale.getByText(/参数自动保存|工作流检查通过|核心参数|可选输入|COMFYUI 工作流|可运行/).count(), 0)
  assert.equal(await upscale.getByLabel('随机编号', { exact: true }).isVisible(), false)

  // 紧凑高度校验：不应再有旧版强行拉高到 500px+ 的死留白
  const compactHeight = await upscale.locator('.nx-node').evaluate(el => el.getBoundingClientRect().height)
  assert.ok(compactHeight < 310, `expected compact card height < 310px, got ${compactHeight}`)

  // 选中态下，右下角缩放手柄不应与主按钮重叠
  const overlap = await upscale.evaluate(node => {
    const btn = node.querySelector('button.canvas-comfy-primary-btn').getBoundingClientRect()
    const grip = node.querySelector('.canvas-node-resize-control').getBoundingClientRect()
    return !(btn.right <= grip.left || btn.left >= grip.right || btn.bottom <= grip.top || btn.top >= grip.bottom)
  })
  assert.equal(overlap, false)

  // 删除按钮默认隐藏，悬停时显露
  await page.waitForFunction(() => Number(getComputedStyle(document.querySelector('#card-upscale .node-close')).opacity) === 0)
  const closeIdle = await upscale.locator('.node-close').evaluate(el => Number(getComputedStyle(el).opacity))
  assert.equal(closeIdle, 0)

  if (screenshotDir) {
    await page.waitForTimeout(180)
    await page.screenshot({ path: path.join(screenshotDir, 'comfy-pink-default.png'), fullPage: true })
  }

  // 2. 展开「更多设置」显示随机编号与一键随机
  await upscale.locator('.canvas-comfy-more-summary').click()
  const seedInput = upscale.getByLabel('随机编号', { exact: true })
  await seedInput.waitFor({ state: 'visible' })
  const beforeSeed = await seedInput.inputValue()
  await upscale.getByRole('button', { name: '随机换一个随机编号' }).click()
  const afterSeed = await seedInput.inputValue()
  assert.notEqual(afterSeed, beforeSeed)

  // 3. 复杂工作流：图片与画面描述外露，其余专业参数与随机编号折进「更多设置」
  await complex.getByLabel('画面描述').waitFor({ state: 'visible' })
  assert.equal(await complex.getByLabel('细致程度').isVisible(), false)
  await complex.locator('.canvas-comfy-more-summary').click()
  await complex.getByLabel('细致程度').waitFor({ state: 'visible' })

  // 4. 悬停卡片：顶栏删除按钮显露
  await connected.locator('.nx-node').hover()
  await page.waitForTimeout(180)
  const closeHover = await connected.locator('.node-close').evaluate(el => Number(getComputedStyle(el).opacity))
  assert.equal(closeHover, 1)

  if (screenshotDir) {
    await page.screenshot({ path: path.join(screenshotDir, 'comfy-pink-expanded.png'), fullPage: true })

    await page.evaluate(() => {
      document.documentElement.setAttribute('data-theme', 'light')
      document.documentElement.setAttribute('data-accent', 'teal')
    })
    await page.mouse.move(0, 0)
    await page.waitForTimeout(160)
    await page.screenshot({ path: path.join(screenshotDir, 'comfy-light.png'), fullPage: true })

    await page.evaluate(() => {
      document.documentElement.setAttribute('data-theme', 'dark')
      document.documentElement.setAttribute('data-accent', 'pink')
    })
    await page.waitForTimeout(160)
    await page.screenshot({ path: path.join(screenshotDir, 'comfy-dark.png'), fullPage: true })
  }
})
