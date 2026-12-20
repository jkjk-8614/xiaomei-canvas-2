import assert from 'node:assert/strict'
import test from 'node:test'
import { build } from 'vite'
import { chromium } from 'playwright-core'
import { canvasChatOptions, canvasImageOptions, canvasVideoProviders } from '../src/providerCapabilities.ts'
import { YANZU_API, YANZU_VIDEO, yanzuChannel, yanzuVideoOptions } from '../src/yanzu.ts'

test('彦祖区分常规和专用视频渠道，并按能力筛选原始模型 ID', () => {
  const video = ['M-HappyWan', 'M-MiniMax-H3', 'M-Seedance-2.5-720p-Full', 'seedance-2.6-flash-deal-T']
  const images = ['Seedream-5.5', 'nano-banana-3', 'gemini-3.1-flash-image-preview', 'gpt-image-2.6-sunburst-ad']
  const chat = ['gpt-6.3-astra-stable', 'gemini-4-neon', 'deepseek-v4.1-flash-1214']
  const api = { id: 'standard', name: '彦祖', baseUrl: YANZU_API, transport: 'http',
    models: [...video, ...images, ...chat], hasKey: true }
  const personal = { ...api, id: 'personal', baseUrl: YANZU_VIDEO, models: ['yanzu-minimax-h3', 'yanzu-seedance-2.0'] }
  const providers = [personal, api]
  assert.deepEqual(canvasImageOptions(providers).providers.map(p => p.models), [images])
  assert.deepEqual(canvasChatOptions(providers).providers.map(p => p.models), [chat])
  assert.deepEqual(canvasVideoProviders(providers).map(p => p.models), [personal.models, video])
  assert.deepEqual(canvasChatOptions([{ ...personal, models: [] }]).providers, [])
  assert.equal(yanzuChannel('https://api.yanzuai.xyz.evil.test/v1'), undefined)
  assert.equal(yanzuChannel('https://api.yanzuai.xyz/'), 'standard')
})

test('彦祖视频参数随型号和秒数切换', () => {
  assert.equal(yanzuVideoOptions('https://example.org/v1', 'M-HappyWan', 60), undefined)
  assert.equal(yanzuVideoOptions(YANZU_API, 'M-HappyWan', 60).duration, 45)
  const h3 = yanzuVideoOptions(YANZU_API, 'M-MiniMax-H3', 20)
  assert.deepEqual(h3.resolutions, ['672P'])
  assert.deepEqual(h3.aspects, ['16:9', '9:16'])
  assert.deepEqual(h3.durations.slice(-3), [15, 20, 30])
  assert.equal(h3.frames, false)
  assert.equal(yanzuVideoOptions(YANZU_API, 'seedance-2.6-deal', 10).frames, false)
  assert.deepEqual(yanzuVideoOptions(YANZU_API, 'M-Seedance-2.5-480p-Full', 10).resolutions, ['480P'])
  assert.equal(yanzuVideoOptions(YANZU_VIDEO, 'yanzu-seedance-2.0', 30).duration, 15)
  assert.equal(yanzuVideoOptions(YANZU_VIDEO, 'yanzu-seedance-2.5', 30).duration, 30)
})

test('仅推荐 6789API，手动添加彦祖后可拉取模型并单独配置专用视频', { timeout: 30000 }, async t => {
  const bundle = await build({ configFile: false, define: { 'process.env.NODE_ENV': '"production"' },
    logLevel: 'error', build: { write: false, lib: { entry: 'tests/web-provider-fixture.js', name: 'fixtureApp', formats: ['iife'] } } })
  const browser = await chromium.launch({ executablePath: chromium.executablePath() })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } })
  page.setDefaultTimeout(5000)
  await page.setContent('<!doctype html><main class="main api-settings-main"></main>')
  for (const item of [bundle].flat()[0].output) {
    if (item.type === 'chunk') await page.addScriptTag({ content: item.code })
    else if (item.fileName.endsWith('.css')) await page.addStyleTag({ content: item.source })
  }
  await page.evaluate(() => {
    const { react, dom, SettingsView, api } = window.fixture
    const providers = []
    Object.assign(api, {
      webPlatforms: async () => [],
      createProvider: async input => {
        const saved = { ...input, id: String(providers.length), keys: [], hasKey: true, transport: 'http' }
        providers.push(saved)
        return saved
      },
      listProviders: async () => [...providers],
      discoverProviderModels: async id => {
        if (id === '0') return [{ id: 'M-HappyWan', kind: 'video' }, { id: 'Seedream-5.5', kind: 'image' }]
        throw new Error('模型接口返回 401')
      },
    })
    dom.createRoot(document.querySelector('main')).render(react.createElement(SettingsView))
  })
  const click = name => page.getByRole('button', { name, exact: true }).click()
  const row = page.locator('.api-catalog tr').filter({ hasText: '6789API' })
  await row.waitFor()
  assert.equal(await page.locator('.api-catalog tbody tr').count(), 1)
  assert.deepEqual(await row.locator('.api-model-types span').allTextContents(), ['图像模型', '视频模型', 'LLM模型'])
  await click('新增')
  await page.getByLabel('平台名称').fill('彦祖中转站')
  await page.getByLabel('请求地址').fill(YANZU_API)
  assert.equal(await page.getByLabel('平台名称').inputValue(), '彦祖中转站')
  assert.equal(await page.getByLabel('请求地址').inputValue(), YANZU_API)
  await click('保存')
  await page.getByText('使用环境变量').waitFor()
  await click('拉取模型')
  await page.getByText('M-HappyWan', { exact: true }).first().waitFor()
  await click('配置专用视频')
  assert.equal(await page.getByLabel('请求地址').inputValue(), YANZU_VIDEO)
  await click('保存')
  await click('拉取模型')
  await page.getByText('模型接口返回 401').waitFor()
  await page.getByRole('button', { name: /推荐 API/ }).click()
  await page.locator('.api-settings-sidebar .api-provider-nav').filter({hasText:'彦祖中转站'}).click()
  assert.equal(await page.getByLabel('请求地址').inputValue(), YANZU_API)
  await click('配置专用视频')
  assert.equal(await page.getByLabel('请求地址').inputValue(), YANZU_VIDEO)
  assert.equal(await page.evaluate(() => window.fixture.useWorkbench.getState().providers.length), 2)
})
