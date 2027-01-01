import assert from 'node:assert/strict'
import test from 'node:test'
import { build } from 'vite'
import { chromium } from 'playwright-core'

const bundle = await build({
  configFile: false, logLevel: 'error', define: { 'process.env.NODE_ENV': '"production"' },
  build: { write: false, lib: { entry: 'tests/workbench-actions-fixture.js', name: 'workbench', formats: ['iife'] } },
})

async function openWorkbench(t) {
  const browser = await chromium.launch({ executablePath: chromium.executablePath() })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(5000)
  await page.route('http://tauri.localhost/**', route => route.fulfill({
    contentType: 'text/html', body: '<!doctype html><div id="root"></div>',
  }))
  await page.goto('http://tauri.localhost/')
  for (const item of [bundle].flat()[0].output) {
    if (item.type === 'chunk') await page.addScriptTag({ content: item.code })
    if (item.fileName.endsWith('.css')) await page.addStyleTag({ content: item.source })
  }
  return page
}

test('图层素材选择器在分页和预览前排除音视频', async t => {
  const page = await openWorkbench(t)
  await page.evaluate(() => {
    const { api, showLayerPicker } = window.app
    window.previews = []
    api.listAssets = async () => Array.from({ length: 19 }, (_, id) => {
      const path = id === 18 ? '商品.PNG' : id % 2 ? '配音.wav' : '展示.MP4'
      return { id, path, name: path }
    })
    api.readAssetPreview = async id => {
      window.previews.push(id)
      return { dataUrl: '' }
    }
    showLayerPicker()
  })
  await page.locator('.ls-assets button').first().waitFor()
  assert.deepEqual(await page.locator('.ls-assets button').allTextContents(), ['商品.PNG'])
  await page.getByTitle('商品.PNG').click()
  assert.deepEqual(await page.evaluate(() => [window.picked, window.previews]), ['商品.PNG', [18]])
})

test('并发预览只释放被替换的临时图片，保留仍在使用的缩略图和大图', async t => {
  const page = await openWorkbench(t)
  const result = await page.evaluate(async () => {
    const { api, store } = window.app
    const live = new Set()
    const create = URL.createObjectURL.bind(URL)
    const revoke = URL.revokeObjectURL.bind(URL)
    URL.createObjectURL = blob => {
      const url = create(blob)
      live.add(url)
      return url
    }
    URL.revokeObjectURL = url => { live.delete(url); revoke(url) }
    const dataUrl = document.createElement('canvas').toDataURL()
    api.canvasImageSize = async () => [1600, 900]
    api.readImageDataUrl = async () => dataUrl
    const checks = []
    for (const path of ['fallback.png', 'normal.png']) {
      const started = Promise.withResolvers()
      const pending = Promise.withResolvers()
      api.readCanvasImagePreview = async (_, edge) => {
        if (edge === 384) {
          started.resolve()
          await pending.promise
        }
        if (path === 'fallback.png') throw Error('preview unavailable')
        return { dataUrl, width: 1600, height: 900 }
      }
      const { ensureCanvasPreview } = store.getState()
      const thumb = ensureCanvasPreview(path, 'image', { maxEdge: 384 })
      await started.promise
      await ensureCanvasPreview(path)
      pending.resolve()
      await thumb
      const { url, thumbUrl } = store.getState().canvasPreviewCache[path]
      checks.push([live.size, live.has(url), live.has(thumbUrl)])
    }
    return checks
  })
  assert.deepEqual(result, [[1, true, false], [3, true, true]])
})

test('artwork alerts once per run, then separately for a manual retry', async t => {
  const page = await openWorkbench(t)
  const messages = await page.evaluate(async () => {
    const { api, store, tasksStatePatch } = window.app
    const messages = []
    const task = (id, status, attempts = 1) => ({
      id, status, attempts, model: 'image', kind: 'text2image',
      params: { n: 1, artworkBatch: { id: id[0], total: 2 } },
      resultPaths: status === 'succeeded' ? [id + '.png'] : [],
    })
    store.setState({ ...tasksStatePatch([task('a1', 'running')]), pushToast: toast => messages.push(toast.body) })
    const refresh = async (...tasks) => {
      api.listTasks = async () => tasks
      await store.getState().refreshTasks()
    }
    const first = task('a1', 'succeeded')
    await refresh(first)
    await refresh(first, task('a2', 'running'), task('b1', 'running'), task('b2', 'running'))
    if (messages.length) throw Error('early notification')
    const other = [task('b1', 'succeeded'), task('b2', 'succeeded')]
    await refresh(first, task('a2', 'running'), ...other)
    await refresh(first, task('a2', 'failed'), ...other)
    await refresh(first, task('a2', 'running', 2), ...other)
    await refresh(first, task('a2', 'succeeded', 2), ...other)
    return messages
  })
  assert.equal(messages.length, 3)
  assert.match(messages[0], /2\/2/)
  assert.match(messages[1], /1\/2/)
  assert.match(messages[2], /生成 1 张图片/)
})

test('history removes only confirmed visible rows, keeping failed and running items selected', async t => {
  const page = await openWorkbench(t)
  await page.evaluate(() => {
    const { api, store, show, tasksStatePatch } = window.app
    window.removed = []
    const tasks = ['running', 'cancelled', 'hidden'].map(id => ({
      id, kind: 'text2image', model: 'image', status: id === 'hidden' ? 'failed' : id,
      prompt: id === 'hidden' ? id : 'sample ' + id, resultPaths: [], createdAt: 1,
    }))
    store.setState(tasksStatePatch(tasks))
    api.listTasks = async () => tasks.filter(task => !window.removed.includes(task.id))
    api.deleteTask = async id => { window.removed.push(id) }
    api.listVideoJobs = async () => [{
      id: 'video', groupName: 'sample', imagePaths: [], status: 'failed', model: 'video', prompt: 'clip', createdAt: 2,
    }]
    api.deleteVideoWorkbenchJob = async () => { throw new Error('video busy') }
    api.retryVideoWorkbenchJob = async id => { window.retry = id; return { ...(await api.listVideoJobs())[0], status: 'running' } }
    show('history')
  })
  const drawer = page.locator('.history-card-grid')
  const cancelled = drawer.locator('li').filter({ hasText: 'sample cancelled' })
  assert.equal(await cancelled.getByLabel('质量评价').count(), 0)
  await cancelled.getByLabel('重试任务').waitFor()
  await page.getByText('管理历史', { exact: true }).click()
  const dialog = page.locator('dialog.hm-modal-dialog')
  await dialog.getByText('选择模式', { exact: true }).click()
  await dialog.getByText('全选', { exact: true }).click()
  await dialog.getByRole('searchbox').fill('sample')
  await dialog.getByText('已选 3 个').waitFor()
  page.once('dialog', d => d.accept())
  await dialog.getByText('删除所选').click()
  await dialog.getByRole('alert').filter({ hasText: 'video busy' }).waitFor()
  assert.deepEqual(await page.evaluate(() => window.removed), ['cancelled'])
  assert.equal(await dialog.locator('li.selected').count(), 2)
  await dialog.locator('li').filter({ hasText: 'clip' }).getByLabel('重试任务').click()
  await page.waitForFunction(() => window.retry === 'video')
})

test('confirmed history deletion survives a failed refresh and a late task snapshot', async t => {
  const page = await openWorkbench(t)
  await page.evaluate(() => {
    const { api, store, show, tasksStatePatch } = window.app
    const tasks = ['deleted', 'kept'].map(id => ({
      id, kind: 'text2image', model: 'image', status: 'cancelled',
      prompt: id, resultPaths: [], createdAt: 1,
    }))
    store.setState(tasksStatePatch(tasks))
    api.listTasks = () => new Promise(resolve => { window.finishRead = () => resolve(tasks) })
    window.pendingRead = store.getState().refreshTasks()
    api.deleteTask = async id => { window.deletedId = id }
    api.listTasks = async () => { throw new Error('history offline') }
    show('history')
  })
  const rows = page.locator('.history-card-grid li')
  await rows.filter({ hasText: 'deleted' }).getByLabel('从历史记录移除').click()
  await page.waitForFunction(() => window.deletedId === 'deleted')
  await page.evaluate(async () => { window.finishRead(); await window.pendingRead })
  assert.deepEqual(await page.evaluate(() => Object.keys(window.app.store.getState().tasksById)), ['kept'])
  assert.equal(await rows.count(), 1)
})

test('history shows an accepted retry even when the following list read fails', async t => {
  const page = await openWorkbench(t)
  await page.evaluate(() => {
    const { api, store, show, tasksStatePatch } = window.app
    const task = { id: 'retry', kind: 'text2image', model: 'image', attempts: 1,
      status: 'failed', prompt: 'retry this', resultPaths: [], createdAt: 1 }
    store.setState(tasksStatePatch([task]))
    api.retryTask = async () => ({ ...task, status: 'queued' })
    api.listTasks = async () => { window.readAfterRetry = true; throw new Error('offline') }
    show('history')
  })
  await page.locator('.history-card-grid').getByLabel('重试任务').click()
  await page.waitForFunction(() => window.readAfterRetry)
  assert.equal(await page.evaluate(() => window.app.store.getState().tasksById.retry.status), 'queued')
})

test('a late history refresh cannot restore deleted chats or undo video retries', async t => {
  const page = await openWorkbench(t)
  await page.evaluate(() => {
    const { api, show } = window.app
    const video = { id: 'v1', groupName: 'demo', imagePaths: [], status: 'failed', model: 'video', prompt: 'clip', createdAt: 2 }
    api.listTasks = async () => []
    api.listChatSessions = async () => [{ id: 'c1', title: 'old chat', groupName: '', model: 'chat', updatedAt: 1, createdAt: 1 }]
    api.listVideoJobs = async () => [video]
    api.deleteChatSession = async () => {}
    api.retryVideoWorkbenchJob = async () => ({ ...video, status: 'running' })
    show('history')
  })
  const rows = page.locator('.history-card-grid li')
  const chat = rows.filter({ hasText: 'old chat' })
  const retry = rows.filter({ hasText: 'clip' }).getByLabel('重试任务')
  await chat.waitFor()
  await page.evaluate(() => {
    window.app.api.getCanvasWorkspace = () => new Promise(resolve => {
      window.finishRefresh = () => resolve({ folders: [], canvases: [] })
    })
  })
  await page.getByTitle('刷新历史记录').click()
  await page.waitForFunction(() => !!window.finishRefresh)
  await chat.getByLabel('从历史记录移除').click()
  await chat.waitFor({ state: 'detached' })
  await retry.click()
  await retry.waitFor({ state: 'detached' })
  await page.evaluate(() => {
    window.finishRefresh()
    return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
  })
  assert.equal(await chat.count(), 0)
  assert.equal(await retry.count(), 0)
})

test('cleanup protects draft and library assets and never proceeds on a failed check or dismissal', async t => {
  const page = await openWorkbench(t)
  await page.evaluate(() => {
    const { api, store, show } = window.app
    const assets = ['draft', 'library', 'used', 'free', 'canvas.png'].map(id => ({ id, path: 'D:/img/' + id, deletedAt: null }))
    window.app.trackOpenCanvas(() => ({ nodes: [{ data: { path: 'd:/img/Canvas.png' } }] }))
    localStorage.setItem('xiaomei-asset-image-library-v1', '["library"]')
    store.setState({ assets })
    store.getState().patchDraft({ referencePaths: ['d:\\IMG\\draft'] })
    api.listUnreferencedAssets = async () => { throw new Error('invalid graph') }
    api.trashUnreferencedAssets = async ids => { window.trashed = ids; return 1 }
    api.listAssets = async () => assets.map(a => a.id === 'free' ? { ...a, deletedAt: 1 } : a)
    show('history')
  })
  await page.getByText('管理历史', { exact: true }).click()
  const clean = page.getByText('清理未引用文件')
  await clean.click()
  await page.getByRole('alert').filter({ hasText: 'invalid graph' }).waitFor()
  await page.evaluate(() => {
    window.app.api.listUnreferencedAssets = async ids => { window.checked = ids; return ['free'] }
  })
  page.once('dialog', d => d.dismiss())
  await clean.click()
  assert.deepEqual(await page.evaluate(() => window.checked), ['used', 'free'])
  assert.equal(await page.evaluate(() => window.trashed), undefined)
  page.once('dialog', d => d.accept())
  await clean.click()
  await page.getByText('已将 1 个文件移入素材回收站').waitFor()
  assert.deepEqual(await page.evaluate(() => window.trashed), ['free'])
})

test('day selection includes later pages without rendering all cards at once', async t => {
  const page = await openWorkbench(t)
  await page.evaluate(() => {
    const { store, show, tasksStatePatch } = window.app
    store.setState(tasksStatePatch(Array.from({ length: 34 }, (_, id) => ({
      id, kind: 'text2image', model: 'image', status: 'cancelled',
      prompt: 'same day', resultPaths: [], createdAt: 100,
    }))))
    show('history')
  })
  await page.getByText('管理历史', { exact: true }).click()
  const dialog = page.locator('dialog.hm-modal-dialog')
  await dialog.getByText('日期分组', { exact: true }).click()
  await dialog.getByText('选择本日', { exact: true }).click()
  await dialog.getByText('已选 34 个').waitFor()
  assert.equal(await dialog.locator('li.selected').count(), 30)
})

test('history copies the original, and a failed asset import never marks the item as saved', async t => {
  const page = await openWorkbench(t)
  await page.evaluate(() => {
    const { api, store, show, tasksStatePatch } = window.app
    function png(size) {
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = size
      return canvas.toDataURL()
    }
    Object.defineProperty(navigator, 'clipboard', { value: {
      async write([item]) {
        const bitmap = await createImageBitmap(await item.getType('image/png'))
        window.imageWidth = bitmap.width
        bitmap.close()
      },
    } })
    store.setState({
      ...tasksStatePatch([{ id: 'saved', kind: 'text2image', model: 'image', status: 'succeeded',
        prompt: 'test', resultPaths: ['demo.png'], createdAt: 1 }]),
      canvasPreviewCache: { 'demo.png': { url: png(10) } },
    })
    api.readImageDataUrl = async () => png(120)
    api.importAsset = async () => { throw new Error('file missing') }
    show('history')
  })
  await page.getByText('管理历史', { exact: true }).click()
  const dialog = page.locator('dialog.hm-modal-dialog')
  await dialog.getByLabel('复制图片', { exact: true }).click()
  await page.waitForFunction(() => window.imageWidth === 120)
  await dialog.getByLabel('收藏到灵感库').click()
  await dialog.getByRole('alert').filter({ hasText: 'file missing' }).waitFor()
  assert.equal(await page.evaluate(() => localStorage.getItem('xiaomei-history-bookmarked-ids-v1')), null)
})

test('custom model input stays editable through the whole ID and submits the displayed selection', async t => {
  const page = await openWorkbench(t)
  await page.evaluate(() => {
    const { api, store, show } = window.app
    store.setState({ providers: [{ id: 'manual', name: 'manual', transport: 'http', models: [], modelKinds: {}, hasKey: true }] })
    store.getState().patchDraft({ providerId: 'manual', prompt: 'test', size: '2048x1536' })
    api.createTask = async input => { window.submitted = input; return input }
    api.listTasks = async () => []
    show('generate')
  })
  const field = page.getByPlaceholder('请先在设置页为该平台添加或拉取模型')
  await field.pressSequentially('custom-image')
  assert.equal(await field.inputValue(), 'custom-image')
  assert.equal(await page.getByLabel('尺寸').inputValue(), '2048x1536')
  await page.getByText('加入生成队列').click()
  assert.equal(await page.evaluate(() => window.submitted.model), 'custom-image')
})

test('folder tree selects nested assets and reflects saved empty folders, errors and removals', async t => {
  const page = await openWorkbench(t)
  await page.evaluate(() => {
    const { api, store, show } = window.app
    const assets = ['样片/商品', '样片备份'].map((folder, i) => ({
      id: String(i), folder: '本地素材/' + folder, name: i + '.png', path: i + '.png', size: 1, deletedAt: null,
    }))
    const names = new Set()
    store.setState({ assets })
    api.listAssetFolders = async () => [...names]
    api.listAssets = async () => assets.slice()
    api.saveAssetFolder = async (name, previous) => {
      if (names.has(name)) throw new Error('已有同名文件夹')
      names.delete(previous)
      names.add(name)
    }
    api.trashAssetFolder = async (name, ids) => { names.delete(name); window.trash = { name, ids } }
    show('assets')
  })
  await page.getByTitle('样片', { exact: true }).click()
  assert.equal(await page.locator('.am-asset-card').count(), 1)
  await page.getByLabel('收起文件夹 样片').click()
  assert.equal(await page.locator('.am-tree-branch').getByText('商品', { exact: true }).count(), 0)
  const add = page.getByTitle('新建文件夹')
  page.once('dialog', d => d.accept('自定义'))
  await add.click()
  await page.getByTitle('自定义', { exact: true }).waitFor()
  page.once('dialog', d => d.accept('自定义'))
  await add.click()
  await page.waitForFunction(() => window.app.store.getState().toasts.at(-1)?.tone === 'error')
  page.once('dialog', d => d.accept('改名'))
  await page.getByTitle('重命名当前文件夹').click()
  await page.getByTitle('改名', { exact: true }).waitFor()
  page.once('dialog', d => d.accept())
  await page.getByTitle('将当前文件夹移入回收站').click()
  await page.getByTitle('改名', { exact: true }).waitFor({ state: 'detached' })
  assert.deepEqual(await page.evaluate(() => window.trash), { name: '本地素材\\改名', ids: [] })
})

test('history matches all outputs to projects and reports failed downloads only', async t => {
  const page = await openWorkbench(t)
  await page.evaluate(() => {
    const { api, store, tasksStatePatch, show } = window.app
    const tasks = [
      ['multi', 'text2image', ['D:/one.png', 'D:/two.png', 'D:/three.png']],
      ['movie', 'video', ['D:/clip.mp4']],
      ['other', 'video', ['D:/other.mp4']],
    ].map(([id, kind, resultPaths]) => ({
      id, kind, model: 'model', prompt: id, status: 'succeeded', createdAt: 1, resultPaths,
    }))
    store.setState({ ...tasksStatePatch(tasks), imageCache: { 'D:/one.png': 'data:,' } })
    api.getCanvasWorkspace = async () => ({
      folders: [{ id: 'p', title: 'Demo', deletedAt: null }],
      canvases: [{ id: 'c', folderId: 'p', deletedAt: null, graphJson: JSON.stringify({
        nodes: ['d:/TWO.png', 'D:/three.png', 'D:/clip.mp4'].map(path => ({ data: { path } })),
      }) }],
    })
    api.listVideoJobs = async () => [{
      id: 'job', groupName: 'video', prompt: 'export', model: 'model', status: 'succeeded',
      createdAt: 1, imagePaths: ['D:/one.png'], resultPath: 'D:/clip.mp4',
    }]
    api.saveCanvasFiles = async () => 0
    show('history')
  })
  await page.getByText('管理历史', { exact: true }).click()
  const dialog = page.locator('dialog.hm-modal-dialog')
  const project = dialog.locator('.hm-side-item').filter({ hasText: 'Demo' })
  await project.click()
  assert.equal(await project.locator('.hm-side-count').textContent(), '3')
  const titles = dialog.locator('.history-visual-title')
  assert.deepEqual((await titles.allTextContents()).sort(), ['movie', 'multi', 'video · export'])
  const download = dialog.getByLabel('下载', { exact: true }).first()
  await download.click()
  assert.equal(await dialog.getByRole('alert').count(), 0)
  await page.evaluate(() => {
    window.app.api.saveCanvasFiles = async () => { throw Error('missing file') }
  })
  await download.click()
  await dialog.getByRole('alert').filter({ hasText: 'missing file' }).waitFor()
  await dialog.getByText('未归属项目').click()
  assert.deepEqual(await titles.allTextContents(), ['other'])
})

test('history copies the last user prompt and opens the selected older chat', async t => {
  const page = await openWorkbench(t)
  await page.evaluate(() => {
    const { api, show } = window.app
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async text => { window.copied = text } } })
    api.listChatSessions = async () => ['recent', 'older'].map(id => ({
      id, title: id, groupName: '', model: 'chat', updatedAt: 1, createdAt: 1,
    }))
    api.chatSessionUsage = async () => ({ promptTokens: 0, completionTokens: 0, totalTokens: 0 })
    api.listChatMessages = async id => id === 'recent' ? [] :
      ['first prompt', 'second prompt', 'reply'].map((content, i) => ({
        id: String(i), sessionId: id, role: i === 2 ? 'assistant' : 'user', content,
        attachments: [], status: 'done', createdAt: 1, usage: { totalTokens: 0 },
      }))
    show('history')
  })
  const card = title => page.locator('.history-card-grid li').filter({ hasText: title })
  await card('older').getByLabel('复制提示词').click()
  await page.waitForFunction(() => window.copied === 'second prompt')
  await card('recent').getByLabel('复制提示词').click()
  await page.waitForFunction(() => window.app.store.getState().toasts.at(-1)?.title === '没有可复制的提示词')
  assert.equal(await page.evaluate(() => window.copied), 'second prompt')
  await card('older').getByLabel('预览').click()
  assert.equal(await page.evaluate(() => window.app.store.getState().tab), 'deepseek')
  await page.evaluate(() => window.app.show('deepseek'))
  await page.getByText('second prompt', { exact: true }).waitFor()
  await page.waitForFunction(() => !window.app.store.getState().pendingChatSessionId)
  await page.evaluate(() => window.app.store.getState().openChatSession('recent'))
  await page.getByText('second prompt', { exact: true }).waitFor({ state: 'detached' })
  await page.locator('.ds-mode-chip').click()
  await page.locator('.ds-mode-chip').waitFor({ state: 'detached' })
  await page.evaluate(() => window.app.store.getState().openChatSession('older'))
  await page.getByText('second prompt', { exact: true }).waitFor()
})

test('chat ignores repeated Enter while creating a session and preserves edits on failure', async t => {
  const page = await openWorkbench(t)
  await page.evaluate(() => {
    const { api, store, show } = window.app
    store.setState({ providers: [{ id: 'test', name: 'Test', transport: 'http', hasKey: true,
      models: ['gpt-4o'], modelKinds: { 'gpt-4o': 'chat' } }] })
    window.creations = 0
    window.created = Promise.withResolvers()
    window.sent = Promise.withResolvers()
    api.createChatSession = async () => { window.creations++; return window.created.promise }
    api.listChatMessages = async () => []
    api.chatSessionUsage = async () => ({ totalTokens: 0 })
    api.sendChatMessage = async input => { window.request = input; return window.sent.promise }
    show('deepseek')
  })
  const input = page.getByLabel('输入消息')
  await input.fill('first')
  await input.press('Enter')
  await input.press('Enter')
  assert.equal(await page.evaluate(() => window.creations), 1)
  await page.evaluate(() => window.created.resolve({ id: 'new', title: 'new', model: 'gpt-4o', providerId: 'test' }))
  await page.waitForFunction(() => window.request?.content === 'first')
  await input.fill('next draft')
  await page.evaluate(() => window.sent.reject(Error('offline')))
  await page.waitForFunction(() => window.app.store.getState().toasts.at(-1)?.title === '发送失败')
  assert.equal(await input.inputValue(), 'next draft')
  assert.equal(await page.getByLabel('发送消息').isEnabled(), true)
  await page.evaluate(() => {
    window.sent = Promise.withResolvers()
    window.request = null
    window.app.api.listChatSessions = async () => [await window.created.promise]
  })
  await input.press('Enter')
  await page.waitForFunction(() => window.request?.content === 'next draft')
  await page.evaluate(() => window.sent.resolve({
    id: 'reply', sessionId: 'new', seq: 2, role: 'assistant', status: 'streaming',
    content: '', attachments: [], usage: { totalTokens: 0 }, createdAt: 1,
  }))
  await page.locator('.ds-messages').getByText('next draft', { exact: true }).waitFor()
  assert.equal(await input.inputValue(), '')
  assert.equal(await page.evaluate(() => window.creations), 1)
})

test('图生图只列出未删除的图片，并拒绝手动添加视频', async t => {
  const page = await openWorkbench(t)
  await page.evaluate(() => {
    const { store, show } = window.app
    store.setState({
      providers: [{ id: 'manual', name: 'manual', transport: 'http', models: [], modelKinds: {}, hasKey: true }],
      assets: ['商品.JPG', '片段.mp4', '音乐.wav', '说明.txt', '删除.png'].map((path, i) =>
        ({ id: String(i), path, name: path, deletedAt: i === 4 ? 'deleted' : null })),
    })
    store.getState().patchDraft({ kind: 'image2image', providerId: 'manual', referencePaths: [] })
    show('generate')
  })
  const select = page.locator('select').filter({ hasText: '从素材库选取参考图' })
  await select.waitFor()
  assert.deepEqual(await select.locator('option').evaluateAll(options => options.map(o => o.value)), ['', '商品.JPG'])
  await select.selectOption('商品.JPG')
  await page.getByPlaceholder(/商品原图/).fill('片段.mp4')
  await page.getByRole('button', { name: '添加', exact: true }).click()
  assert.deepEqual(await page.evaluate(() => window.app.store.getState().draft.referencePaths), ['商品.JPG'])
})
