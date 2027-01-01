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
  const personalH3 = yanzuVideoOptions(YANZU_VIDEO, 'yanzu-minimax-h3', 10)
  assert.equal(personalH3.frames, true)
  assert.deepEqual([personalH3.maxImages, personalH3.maxVideos, personalH3.maxAudio, personalH3.maxTotalReferences], [9, 3, 3, 12])
  assert.deepEqual(personalH3.resolutions, ['768P', '2K'])
})

async function settingsPage(t) {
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
        const saved = { ...input, id: String(providers.length), keys: [], hasKey: input.name === '彦祖专用视频', transport: 'http' }
        providers.push(saved)
        return saved
      },
      updateProvider: async (id, input) => providers[id] = { ...providers[id], ...input },
      addProviderKey: async (id, key, label) => {
        if (key !== 'test-standard') throw new Error('测试凭据写入失败')
        const keys = providers[id].keys.map(k => ({ ...k, active: false }))
        keys.push({ id: String(keys.length), label: label || 'Key 1', active: true })
        return providers[id] = { ...providers[id], hasKey: true, keys }
      },
      listProviders: async () => [...providers],
      discoverProviderModels: async id => {
        if (id === '0') return [{ id: 'M-HappyWan', kind: 'video' }, { id: 'Seedream-5.5', kind: 'image' }]
        throw new Error('模型接口返回 401')
      },
    })
    dom.createRoot(document.querySelector('main')).render(react.createElement(SettingsView))
  })
  return page
}

test('推荐 API 只列出两个平台，已配置的其他平台仍可从侧栏管理', async t => {
  const page = await settingsPage(t)
  await page.evaluate(async () => {
    const { api, useWorkbench } = window.fixture
    const provider = await api.createProvider({ name: 'comfly', baseUrl: 'https://ai.comfly.org', models: [] })
    await api.addProviderKey(provider.id, 'test-standard')
    useWorkbench.setState({ providers: await api.listProviders() })
  })
  const saved = page.getByRole('button', { name: /comfly/ })
  await saved.waitFor()
  assert.deepEqual(await page.locator('.api-catalog-platform strong').allTextContents(), ['6789API', '彦祖中转站'])
  await page.getByText('已配置 0 / 2', { exact: true }).waitFor()
  await saved.click()
  assert.equal(await page.getByLabel('请求地址').inputValue(), 'https://ai.comfly.org')
})

test('离开 API 设置要确认放弃草稿，打开历史抽屉不丢失编辑', async t => {
  const page = await settingsPage(t)
  await page.evaluate(() => {
    window.fixture.useWorkbench.getState().setTab('settings')
    window.prompts = 0
    window.confirm = () => { window.prompts++; return false }
  })
  await page.getByText('新增', { exact: true }).click()
  await page.getByText('添加模型', { exact: true }).click()
  const input = page.getByPlaceholder('输入模型 ID')
  await input.fill('qa-manual')
  const state = await page.evaluate(() => {
    const { getState } = window.fixture.useWorkbench
    getState().setTab('settings')
    getState().setTab('history')
    const before = [window.prompts, getState().historyOpen]
    getState().openChatSession('qa')
    getState().setTab('canvas')
    return [...before, window.prompts, getState().tab, getState().pendingChatSessionId]
  })
  assert.deepEqual(state, [0, true, 2, 'settings', undefined])
  assert.equal(await input.inputValue(), 'qa-manual')
  assert.equal(await page.evaluate(() => {
    window.confirm = () => true
    window.fixture.useWorkbench.getState().setTab('canvas')
    return window.fixture.useWorkbench.getState().tab
  }), 'canvas')
})

test('推荐 API 可添加彦祖、拉取模型并单独配置专用视频', { timeout: 30000 }, async t => {
  const page = await settingsPage(t)
  const click = name => page.getByRole('button', { name, exact: true }).click()
  const row = page.locator('.api-catalog tr').filter({ hasText: '彦祖中转站' })
  assert.deepEqual(await row.locator('.api-model-types span').allTextContents(), ['图像模型', '视频模型', 'LLM模型'])
  await row.getByText('添加平台').click()
  assert.equal(await page.getByLabel('平台名称').inputValue(), '彦祖中转站')
  assert.equal(await page.getByLabel('请求地址').inputValue(), YANZU_API)
  const keyInput = page.getByLabel('API Key', { exact: true })
  assert.equal(await keyInput.getAttribute('type'), 'password')
  await keyInput.fill('  test-standard  ')
  await click('配置专用视频')
  assert.equal(await keyInput.inputValue(), '  test-standard  ')
  await click('保存')
  await page.getByText('已配置 1 个', { exact: true }).waitFor()
  assert.equal(await keyInput.count(), 0)
  await click('拉取模型')
  await page.getByText('M-HappyWan', { exact: true }).first().waitFor()
  await click('配置专用视频')
  assert.equal(await page.getByLabel('请求地址').inputValue(), YANZU_VIDEO)
  assert.equal(await keyInput.inputValue(), '')
  await click('保存')
  await page.getByText('使用环境变量').waitFor()
  await click('拉取模型')
  await page.getByText('模型接口返回 401').waitFor()
  await page.getByRole('button', { name: /推荐 API/ }).click()
  await row.getByText('管理配置').click()
  assert.equal(await page.getByLabel('请求地址').inputValue(), YANZU_API)
  await click('配置专用视频')
  assert.equal(await page.getByLabel('请求地址').inputValue(), YANZU_VIDEO)
  assert.equal(await page.evaluate(() => window.fixture.useWorkbench.getState().providers.length), 2)
})

test('推荐平台可重试失败的 Key，已有平台顶部保存会启用新 Key', async t => {
  const page = await settingsPage(t)
  const click = name => page.getByRole('button', { name, exact: true }).click()
  const row = page.locator('.api-catalog tr').filter({ hasText: '6789API' })
  const input = page.getByLabel('API Key', { exact: true })
  await row.getByText('添加平台').click()
  await input.fill('fail')
  await click('保存')
  await page.getByText(/平台已创建，Key 保存失败/).waitFor()
  assert.equal(await input.inputValue(), '')
  await page.getByRole('button', { name: /推荐 API/ }).click()
  await row.getByText(/待配置/).waitFor()
  await row.getByText('管理配置').click()
  await click('添加 Key')
  await input.fill('test-standard')
  await click('保存 Key')
  await page.getByText('已配置 1 个', { exact: true }).waitFor()
  await click('添加 Key')
  await page.getByLabel('Key 名称').fill('第二把')
  await input.fill('test-standard')
  for (const name of ['验证连接', '拉取模型', '拉取平台模型']) {
    assert.ok(await page.getByRole('button', { name, exact: true }).isDisabled())
  }
  await click('保存')
  await page.getByText('已配置 2 个', { exact: true }).waitFor()
  await page.locator('.api-key-trigger').getByText('第二把').waitFor()
  await click('验证连接')
  await page.getByText('请求地址和 API Key 验证通过。').waitFor()
  assert.equal(await page.evaluate(() => window.fixture.useWorkbench.getState().providers.length), 1)
})

test('6789API 新增和管理配置均打开邀请链接，不改变接口地址或其他平台链接', async t => {
  const page = await settingsPage(t)
  await page.evaluate(() => {
    window.openedUrls = []
    window.fixture.api.openExternalUrl = async url => window.openedUrls.push(url)
  })
  const button = page.getByRole('button', { name: '获取 Key', exact: true })
  const address = page.getByLabel('请求地址')
  await page.locator('.api-catalog tr').filter({ hasText: '6789API' }).getByText('添加平台').click()
  await button.click()
  assert.equal(await address.inputValue(), 'https://www.6789api.top')
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await page.getByRole('button', { name: '添加 Key', exact: true }).waitFor()
  await button.click()
  await address.fill('https://6789api.top/v1/')
  await button.click()
  await address.fill('https://www.6789api.top.example.org/v1')
  assert.equal(await button.count(), 0)
  await address.fill(YANZU_API)
  await button.click()
  const invite = 'https://www.6789api.top/sign-up?aff=T8qq'
  assert.deepEqual(await page.evaluate(() => window.openedUrls), [invite, invite, invite, 'https://api.yanzuai.xyz/sign-up?aff=sn0G'])
})

test('所有推荐平台和自定义平台均可直接输入 Key', async t => {
  const page = await settingsPage(t)
  const rows = page.locator('.api-catalog tbody tr')
  await rows.first().waitFor()
  const count = await rows.count()
  const input = page.getByLabel('API Key', { exact: true })
  for (let i = 0; i < count; i++) {
    await rows.nth(i).getByText('添加平台').click()
    assert.equal(await input.getAttribute('type'), 'password')
    await page.getByRole('button', { name: '取消', exact: true }).click()
  }
  await page.locator('.api-add').click()
  await page.getByLabel('平台名称').fill('自定义')
  await page.getByLabel('请求地址').fill('https://example.org/v1')
  await input.fill('test-standard')
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await page.getByText('已配置 1 个', { exact: true }).waitFor()
})
