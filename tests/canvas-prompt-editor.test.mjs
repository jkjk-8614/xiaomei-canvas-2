import { test } from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'vite'
import { chromium } from 'playwright-core'

const PROMPT_110 =
  '将图1中的白色地毯替换到图2场景中，图2不要出现文字和图标（保留道具摆件上的文字和图标），将图2中的人物改为图3中的人物（保持原图2中人物的动作，低头看书，不要看镜头，人物不用展示全，保持），人物要光脚，将右边的鞋子去除'

let cachedBundle
async function getBundle() {
  if (!cachedBundle) {
    cachedBundle = await build({
      configFile: false,
      define: { 'process.env.NODE_ENV': '"production"' },
      logLevel: 'error',
      build: {
        write: false,
        lib: {
          entry: 'tests/canvas-navigation-fixture.js',
          name: 'promptEditor',
          formats: ['iife'],
        },
      },
    })
  }
  return [cachedBundle].flat()[0].output
}

async function openPaintPromptPage(t, { nodes, simulateNoFieldSizing = false }) {
  const output = await getBundle()
  const browser = await chromium.launch({ executablePath: chromium.executablePath() })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } })
  page.setDefaultTimeout(5000)
  await page.route('https://canvas.local/**', route => route.fulfill({
    contentType: 'text/html',
    body: '<!doctype html><div id="root" style="height:100vh"></div>',
  }))
  await page.goto('https://canvas.local/')
  await page.evaluate(options => { Object.assign(window, options) }, { testNodes: nodes, testEdges: [], testZoom: 1 })
  for (const item of output) {
    if (!item.fileName.endsWith('.css')) continue
    let css = String(item.source)
    if (simulateNoFieldSizing) {
      css = css
        .replaceAll('field-sizing:content', 'field-sizing:fixed')
        .replaceAll('@supports not (field-sizing:fixed)', '@supports (display:grid)')
        .replaceAll('@supports not (field-sizing: fixed)', '@supports (display:grid)')
    }
    await page.addStyleTag({ content: css })
  }
  await page.addStyleTag({ content: '.canvas-view-host, .canvas-fullscreen, .canvas-stage-full { height: 100vh }' })
  for (const item of output) {
    if (item.type === 'chunk') await page.addScriptTag({ content: item.code })
  }
  return page
}

test('110 字跨到 111 字（按 b）在结果节点与占位节点下均不会突跳拉长，且失焦仍可正常折叠', async t => {
  assert.equal(PROMPT_110.length, 110)
  const nodes = [
    {
      id: 'paint-result',
      type: 'paintNode',
      selected: true,
      position: { x: 240, y: 80 },
      data: { resultPath: 'sample.png', extraPrompt: PROMPT_110 },
    },
    {
      id: 'paint-placeholder',
      type: 'paintNode',
      selected: false,
      position: { x: 900, y: 80 },
      data: { extraPrompt: PROMPT_110 },
    },
  ]
  const page = await openPaintPromptPage(t, { nodes })

  // 1) 结果图节点：110 字聚焦并输入 b 变 111 字，高度不跳变
  const textarea = page.locator('.paint-composer textarea[aria-label="绘画提示词"]')
  await textarea.waitFor()
  await textarea.click()
  const h110Result = await textarea.evaluate(el => el.getBoundingClientRect().height)
  await page.keyboard.type('b')
  assert.equal((await textarea.inputValue()).length, 111)
  const h111Result = await textarea.evaluate(el => el.getBoundingClientRect().height)
  assert.equal(Math.round(h111Result), Math.round(h110Result))
  assert.ok(h111Result <= 120, `结果节点 3 行文本不应被异常拉长，实际 ${h111Result}px`)

  // IME 组合期间按 Escape（keyCode 229）不误折叠
  await textarea.evaluate(el => {
    const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    Object.defineProperty(event, 'isComposing', { value: true })
    el.dispatchEvent(event)
  })
  assert.equal(await textarea.count(), 1)

  // 非组合态按 Escape 正常折叠为摘要卡片，点击展开仍贴合实际内容高度
  await page.keyboard.press('Escape')
  const collapsed = page.locator('.composer-prompt-collapsed')
  await collapsed.waitFor()
  await collapsed.getByRole('button', { name: '展开' }).click()
  await textarea.waitFor()
  const hReopened = await textarea.evaluate(el => el.getBoundingClientRect().height)
  assert.equal(Math.round(hReopened), Math.round(h110Result))

  // 2) 空白占位绘画节点：同样在 110 -> 111 字时不从 92px 跳到 168px
  await page.locator('[data-id="paint-placeholder"]').click()
  await textarea.waitFor()
  await textarea.click()
  const h110Placeholder = await textarea.evaluate(el => el.getBoundingClientRect().height)
  await page.keyboard.type('b')
  assert.equal((await textarea.inputValue()).length, 111)
  const h111Placeholder = await textarea.evaluate(el => el.getBoundingClientRect().height)
  assert.equal(Math.round(h111Placeholder), Math.round(h110Placeholder))
  assert.ok(h111Placeholder <= 120, `占位节点 111 字不应跳高，实际 ${h111Placeholder}px`)
})

test('不支持 field-sizing: content 的兼容降级路径按内容平滑增高且封顶 460px，不再 112px -> 360px 跳变', async t => {
  const nodes = [
    {
      id: 'paint-fallback',
      type: 'paintNode',
      selected: true,
      position: { x: 240, y: 80 },
      data: { resultPath: 'sample.png', extraPrompt: PROMPT_110 },
    },
  ]
  const page = await openPaintPromptPage(t, { nodes, simulateNoFieldSizing: true })
  const textarea = page.locator('.paint-composer textarea[aria-label="绘画提示词"]')
  await textarea.waitFor()
  await textarea.click()

  // 110 字 -> 111 字，高度不跳变（彻底消除 112px -> 360px）
  const h110 = await textarea.evaluate(el => el.getBoundingClientRect().height)
  assert.ok(h110 >= 90 && h110 <= 120, `110 字应贴合 3~4 行高度，实际 ${h110}px`)
  await page.keyboard.type('b')
  const h111 = await textarea.evaluate(el => el.getBoundingClientRect().height)
  assert.equal(Math.round(h111), Math.round(h110))

  // 多行长文本平滑撑开（高于 180px 且低于 460px）
  const twelveLines = Array.from({ length: 12 }, (_, i) => `第 ${i + 1} 行：精细刻画自然光影与布料纹理`).join('\n')
  await textarea.fill(twelveLines)
  const h12Lines = await textarea.evaluate(el => el.getBoundingClientRect().height)
  assert.ok(h12Lines > 200 && h12Lines < 460, `12 行文本应平滑自适应高度，实际 ${h12Lines}px`)

  // 超长 40 行文本封顶 460px 且支持内部垂直滚动
  const fortyLines = Array.from({ length: 40 }, (_, i) => `第 ${i + 1} 行：超长提示词滚动边界验证`).join('\n')
  await textarea.fill(fortyLines)
  const overflowMetrics = await textarea.evaluate(el => ({
    height: el.getBoundingClientRect().height,
    scrollHeight: el.scrollHeight,
    clientHeight: el.clientHeight,
  }))
  assert.ok(overflowMetrics.height >= 458 && overflowMetrics.height <= 462,
    `超长文本应封顶 460px，实际 ${overflowMetrics.height}px`)
  assert.ok(overflowMetrics.scrollHeight > overflowMetrics.clientHeight,
    '封顶 460px 后应允许垂直滚动')
})
