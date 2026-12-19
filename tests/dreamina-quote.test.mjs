import test from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'vite'
import { chromium } from 'playwright-core'

test('即梦每个任务单独确认，显示总报价，Esc 取消，零积分也等待点击', async t => {
  const bundle = await build({
    configFile: false, logLevel: 'error', define: { 'process.env.NODE_ENV': '"production"' },
    build: { write: false, lib: { entry: 'tests/web-provider-fixture.js', name: 'fixtureApp', formats: ['iife'] } },
  })
  const browser = await chromium.launch({ executablePath: chromium.executablePath() })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 390, height: 600 } })
  page.setDefaultTimeout(5000)
  await page.setContent('<!doctype html><main></main>')
  for (const item of [bundle].flat()[0].output) {
    if (item.type === 'chunk') await page.addScriptTag({ content: item.code })
    else if (item.fileName.endsWith('.css')) await page.addStyleTag({ content: item.source })
  }
  await page.evaluate(() => {
    const { react, dom, api, DreaminaQuoteDialog } = window.fixture
    const quotes = [
      { taskId: 'one', id: 'first', credits: 4, resolution: '1.5K' },
      { taskId: 'two', id: 'second', credits: 0, resolution: '2K', team: '设计' },
      { taskId: 'three', id: 'third', credits: 8, resolution: '3K' },
    ]
    const tasks = quotes.map(({ taskId }, index) => ({
      id: taskId, status: 'running', model: 'seedream_5.5', prompt: '商品图' + index,
      params: { n: 2 }, referencePaths: ['a', 'b'],
    }))
    window.answers = []
    api.dreaminaPendingQuote = async () => quotes[0] ?? null
    api.answerDreaminaQuote = async (id, approved) => {
      window.answers.push([id, approved])
      quotes.shift()
    }
    dom.createRoot(document.querySelector('main')).render(react.createElement(DreaminaQuoteDialog, { tasks }))
  })
  const dialog = page.getByRole('dialog')
  await dialog.getByText('4 积分', { exact: true }).waitFor()
  assert.match(await dialog.innerText(), /Seedream 5.5 · 1.5K · 2 张 · 2 张参考图/)
  assert.equal(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth), true)
  assert.deepEqual(await page.evaluate(() => window.answers), [])
  await page.keyboard.press('Escape')
  await dialog.getByText('0 积分', { exact: true }).waitFor()
  assert.match(await dialog.innerText(), /团队「设计」/)
  await dialog.getByRole('button', {name:'取消'}).click()
  await dialog.getByText('8 积分', { exact: true }).waitFor()
  await dialog.getByRole('button', {name:'确认生成'}).click()
  await dialog.waitFor({ state: 'hidden' })
  assert.deepEqual(await page.evaluate(() => window.answers), [['first',false],['second',false],['third',true]])
})
