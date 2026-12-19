import test from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'vite'
import { chromium } from 'playwright-core'

test('绘画菜单可从空目录启用即梦，拉取失败可重试且不会提交任务', async t => {
  const bundle = await build({
    configFile: false, logLevel: 'error', define: { 'process.env.NODE_ENV': '"production"' },
    build: { write: false, lib: { entry: 'tests/web-provider-fixture.js', name: 'fixtureApp', formats: ['iife'] } },
  })
  const browser = await chromium.launch({ executablePath: chromium.executablePath() })
  t.after(() => browser.close())
  const page = await browser.newPage()
  page.setDefaultTimeout(5000)
  await page.setContent('<!doctype html><div id="picker"></div>')
  for (const item of [bundle].flat()[0].output) {
    if (item.type === 'chunk') await page.addScriptTag({ content: item.code })
    else if (item.fileName.endsWith('.css')) await page.addStyleTag({ content: item.source })
  }
  await page.evaluate(() => {
    const { api, useWorkbench, canvasImageOptions, dom, react, CanvasPaintModel } = window.fixture
    const empty = { transport: 'dreamina_canvas', id: 'dreamina_canvas', name: '即梦画布 CLI', baseUrl: '', models: [], modelKinds: {} }
    const flow = { id: 'flow', name: 'Flow', transport: 'flow', models: ['Nano Banana 3'] }
    useWorkbench.setState({ providers: [flow, empty] })
    let first = true
    window.calls = []
    api.discoverProviderModels = async () => {
      if (first) { first = false; throw new Error('请先登录') }
      return [{ kind: 'image', id: 'seedream_5.5' }, { kind: 'video', id: 'video' }]
    }
    api.updateProvider = async (id, input) => {
      window.calls.push(input.models)
      return { ...empty, ...input, id }
    }
    api.createTask = () => window.calls.push('unexpected task')
    function Picker() {
      const { pickerProviders } = canvasImageOptions(useWorkbench(s => s.providers))
      return react.createElement(CanvasPaintModel, {
        providers: pickerProviders, activeProvider: flow, model: 'Nano Banana 3',
        onSelect: (...args) => window.calls.push(args),
      })
    }
    dom.createRoot(document.getElementById('picker')).render(react.createElement(Picker))
  })
  const click = name => page.getByRole('button', { name, exact: true }).click()
  await click('生图模型与平台')
  await click('即梦画布 CLI')
  await click('拉取并启用全部图片模型')
  await page.getByText('请先登录').waitFor()
  await click('拉取并启用全部图片模型')
  await click('Seedream 5.5')
  assert.deepEqual(await page.evaluate(() => window.calls), [['seedream_5.5'], ['dreamina_canvas', 'seedream_5.5']])
})
