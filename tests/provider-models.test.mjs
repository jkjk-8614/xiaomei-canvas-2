import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { extname } from 'node:path'
import test from 'node:test'
import { modelDisplayName } from '../src/providerCapabilities.ts'

test('Dreamina Canvas labels only apply to its own model IDs', () => {
  assert.equal(modelDisplayName('dreamina_canvas', 'seedream_5.0_pro'), 'Seedream 5.0 Pro')
  assert.equal(modelDisplayName('http', '5.0'), '5.0')
})
import { canvasChatOptions, canvasImageEditProviders, canvasImageOptions, canvasVideoProviders, mediaServiceOptions } from '../src/providerCapabilities.ts'

registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('./') && !extname(specifier) && context.parentURL?.endsWith('.ts')) {
      return next(`${specifier}.ts`, context)
    }
    return next(specifier, context)
  },
})

const { api } = await import('../src/api.ts')
const { useWorkbench } = await import('../src/store.ts')
const banana = 'gemini-nano-banana-3'
const provider = {
  id: 'preset-6789api', name: '6789API', baseUrl: 'https://www.6789api.top', transport: 'http', hasKey: true,
  models: ['seedream-5.5', 'gemini-4-neon', 'veo-3'],
  modelKinds: { 'seedream-5.5': 'image', 'gemini-4-neon': 'chat', 'veo-3': 'video' },
}

test('reused tasks submit the displayed image provider and model, including after a catalog change', async t => {
  const create = t.mock.method(api, 'createTask', async input => ({ ...input, id: 'new' }))
  t.mock.method(api, 'listTasks', async () => [])
  useWorkbench.setState({ providers: [provider] })
  const store = useWorkbench.getState()
  store.reuseTaskToDraft({
    kind: 'image2image', providerId: 'deleted', model: 'veo-3', prompt: 'keep the product',
    params: { outputFormat: 'layered_svg' }, referencePaths: ['photo.png'],
  })
  const draft = useWorkbench.getState().draft
  assert.equal(draft.providerId, provider.id)
  assert.equal(draft.model, 'seedream-5.5')
  store.patchDraft({ model: 'gemini-4-neon' })
  await store.submitDraftTask()
  const submitted = create.mock.calls[0].arguments[0]
  assert.equal(submitted.providerId, provider.id)
  assert.equal(submitted.model, draft.model)
  assert.deepEqual(submitted.referencePaths, ['photo.png'])
  assert.equal(submitted.params.outputFormat, undefined)
})

test('custom image models are trimmed and manual video or chat IDs never enter the image queue', async t => {
  const create = t.mock.method(api, 'createTask', async input => input)
  t.mock.method(api, 'listTasks', async () => [])
  useWorkbench.setState({ providers: [{ ...provider, models: [], modelKinds: {} }] })
  const store = useWorkbench.getState()
  for (const model of ['veo-3', 'gpt-4o', '   ']) {
    store.patchDraft({ providerId: provider.id, model })
    assert.equal(await store.submitDraftTask(), null)
  }
  store.patchDraft({ model: '  custom-xyz  ' })
  await store.submitDraftTask()
  assert.equal(create.mock.callCount(), 1)
  assert.equal(create.mock.calls[0].arguments[0].model, 'custom-xyz')
})

test('an accepted paint task is immediately cancellable even if an older history read returns late', async t => {
  const slow = Promise.withResolvers()
  t.mock.method(api, 'listTasks', () => slow.promise)
  useWorkbench.setState({ tasks: [], tasksById: {} })
  const { refreshTasks, trackSubmittedTask } = useWorkbench.getState()
  const pending = refreshTasks()
  const queued = { id: 'paint', status: 'queued', attempts: 0, updatedAt: 1, resultPaths: [] }
  trackSubmittedTask(queued)
  assert.equal(useWorkbench.getState().tasksById.paint, queued)
  slow.resolve([])
  await pending
  assert.deepEqual(useWorkbench.getState().tasks, [queued])
})

test('confirmed cancellation survives a failed refresh and a late running snapshot', async t => {
  const running = { id: 'paint', status: 'running', attempts: 1, resultPaths: [] }
  const cancelled = { ...running, status: 'cancelled' }
  useWorkbench.setState({ tasks: [running], tasksById: { paint: running } })
  const slow = Promise.withResolvers()
  const list = t.mock.method(api, 'listTasks', async () => { throw new Error('offline') })
  list.mock.mockImplementationOnce(() => slow.promise)
  t.mock.method(api, 'cancelTask', async () => cancelled)
  const pending = useWorkbench.getState().refreshTasks()
  await useWorkbench.getState().cancelTask('paint')
  slow.resolve([running])
  await pending
  assert.equal(useWorkbench.getState().tasksById.paint, cancelled)
  assert.deepEqual(useWorkbench.getState().tasks, [cancelled])
})

test('partial log cleanup releases only deleted previews and preserves files for retry', async t => {
  const task = { id: 'paint', status: 'succeeded', resultPaths: ['one.jpg', 'two.png'], svgPaths: ['two.svg'] }
  const remaining = { ...task, resultPaths: ['two.png'] }
  const kept = { url: 'blob:kept' }
  useWorkbench.setState({
    tasks: [task], tasksById: { paint: task },
    imageCache: { 'one.jpg': 'old', 'two.png': 'keep', 'two.svg': 'svg' },
    canvasPreviewCache: { 'one.jpg': { url: 'blob:full', thumbUrl: 'blob:thumb' }, 'two.png': kept },
  })
  const revoke = t.mock.method(URL, 'revokeObjectURL', () => {})
  t.mock.method(api, 'removeCanvasLog', async () => { throw new Error('locked') })
  t.mock.method(api, 'listTasks', async () => [remaining])
  t.mock.method(api, 'listAssets', async () => [])
  await assert.rejects(useWorkbench.getState().removeCanvasLog(task, true), /locked/)
  assert.deepEqual(useWorkbench.getState().imageCache, { 'two.png': 'keep', 'two.svg': 'svg' })
  assert.deepEqual(useWorkbench.getState().canvasPreviewCache, { 'two.png': kept })
  assert.deepEqual(revoke.mock.calls.map(call => call.arguments[0]), ['blob:full', 'blob:thumb'])
})

test('hiding a log preserves media and cleaning it releases PNG and SVG even offline', async t => {
  const task = { id: 'paint', status: 'succeeded', resultPaths: ['one.png'], svgPaths: ['one.svg'] }
  const cache = { 'one.png': 'image', 'one.svg': 'vector' }
  useWorkbench.setState({
    tasks: [task], tasksById: { paint: task }, imageCache: cache,
    canvasPreviewCache: {
      'one.png': { url: 'blob:one', thumbUrl: 'blob:one' },
      'one.svg': { url: 'blob:vector' },
    },
  })
  const revoke = t.mock.method(URL, 'revokeObjectURL', () => {})
  t.mock.method(api, 'removeCanvasLog', async () => {})
  t.mock.method(api, 'listTasks', async () => { throw new Error('offline') })
  const assets = t.mock.method(api, 'listAssets', async () => [])
  const { removeCanvasLog } = useWorkbench.getState()
  await removeCanvasLog(task, false)
  assert.equal(useWorkbench.getState().tasksById.paint.canvasLogHidden, true)
  assert.equal(useWorkbench.getState().imageCache, cache)
  assert.equal(revoke.mock.callCount(), 0)
  assert.equal(assets.mock.callCount(), 0)
  await removeCanvasLog(task, true)
  assert.deepEqual(useWorkbench.getState().tasksById.paint.resultPaths, [])
  assert.deepEqual(useWorkbench.getState().imageCache, {})
  assert.deepEqual(useWorkbench.getState().canvasPreviewCache, {})
  assert.deepEqual(revoke.mock.calls.map(call => call.arguments[0]), ['blob:one', 'blob:vector'])
  assert.equal(assets.mock.callCount(), 1)
})

test('late image and preview reads cannot restore cleaned canvas media', async t => {
  const path = 'removed.png'
  const task = { id: 'removed', resultPaths: [path] }
  const original = Promise.withResolvers()
  const preview = Promise.withResolvers()
  const revoke = t.mock.method(URL, 'revokeObjectURL', () => {})
  t.mock.method(api, 'readImageDataUrl', () => original.promise)
  t.mock.method(api, 'readCanvasImagePreview', () => preview.promise)
  t.mock.method(api, 'removeCanvasLog', async () => {})
  t.mock.method(api, 'listTasks', async () => [])
  t.mock.method(api, 'listAssets', async () => [])
  const store = useWorkbench.getState()
  const reads = [store.ensureImageUrl(path), store.ensureCanvasPreview(path)]
  await store.removeCanvasLog(task, true)
  original.resolve('old')
  preview.resolve({ dataUrl: 'blob:old-preview' })
  await Promise.all(reads)
  assert.equal(useWorkbench.getState().imageCache[path], undefined)
  assert.equal(useWorkbench.getState().canvasPreviewCache[path], undefined)
  assert.deepEqual(revoke.mock.calls.map(call => call.arguments[0]), ['blob:old-preview'])
})

test('polls avoid overlapping reads and leave unchanged task and canvas state alone', async t => {
  const running = { id: 'task', model: 'demo', status: 'running', attempts: 1, updatedAt: 2, resultPaths: [] }
  const done = { ...running, status: 'succeeded', resultPaths: ['1.png', '2.png'] }
  const tasks = [running]
  useWorkbench.setState({ tasks, tasksById: { task: running }, toasts: [] })
  const slow = Promise.withResolvers()
  const activity = t.mock.method(api, 'taskActivity', async () => [])
  activity.mock.mockImplementationOnce(() => slow.promise)
  const list = t.mock.method(api, 'listTasks', async () => [done])
  const { pollActiveTasks } = useWorkbench.getState()
  const first = pollActiveTasks()
  await pollActiveTasks()
  assert.equal(activity.mock.callCount(), 1)
  slow.resolve([{ id: 'task', status: 'running', attempts: 1, updatedAt: 2, outputCount: 0 }])
  await first
  assert.equal(list.mock.callCount(), 0)
  assert.equal(useWorkbench.getState().tasks, tasks)
  await pollActiveTasks()
  assert.equal(list.mock.callCount(), 1)
  assert.equal(useWorkbench.getState().tasksById.task, done)
  assert.equal(useWorkbench.getState().toasts.length, 1)
})

test('a PNG and SVG arriving in the same second trigger just one task refresh', async t => {
  const running = { id: 'pair', status: 'running', attempts: 1, updatedAt: 2, resultPaths: [] }
  const partial = { ...running, resultPaths: ['pair.png'], svgPaths: ['pair.svg'] }
  useWorkbench.setState({ tasks: [running], tasksById: { pair: running }, toasts: [] })
  t.mock.method(api, 'taskActivity', async () => [{ id: 'pair', status: 'running', attempts: 1, updatedAt: 2, outputCount: 2 }])
  const list = t.mock.method(api, 'listTasks', async () => [partial])
  const { pollActiveTasks } = useWorkbench.getState()
  await pollActiveTasks()
  assert.equal(useWorkbench.getState().tasksById.pair, partial)
  await pollActiveTasks()
  assert.equal(list.mock.callCount(), 1)
  assert.equal(useWorkbench.getState().toasts.length, 0)
})

test('a late poll cannot undo a finished task or fire the completion toast twice', async t => {
  const running = { id: 'task', status: 'running', model: 'demo' }
  const finished = { ...running, status: 'succeeded', resultPaths: ['out.png'] }
  const slow = Promise.withResolvers()
  const list = t.mock.method(api, 'listTasks', async () => [finished])
  list.mock.mockImplementationOnce(() => slow.promise)
  useWorkbench.setState({ tasks: [running], tasksById: { task: running }, toasts: [] })
  const { refreshTasks } = useWorkbench.getState()
  const pending = refreshTasks()
  await refreshTasks()
  slow.resolve([running])
  await pending
  assert.equal(useWorkbench.getState().tasksById.task.status, 'succeeded')
  await refreshTasks()
  assert.equal(useWorkbench.getState().toasts.length, 1)
})

test('a slow provider refresh does not overwrite a newly saved model list', async t => {
  const slow = Promise.withResolvers()
  const updated = { ...provider, models: [banana], modelKinds: { [banana]: 'image' } }
  t.mock.method(api, 'listProviders', () => slow.promise)
  t.mock.method(api, 'updateProvider', async () => updated)
  useWorkbench.setState({ providers: [provider] })
  const store = useWorkbench.getState()
  const pending = store.refreshProviders()
  await store.updateProvider(provider.id, updated)
  slow.resolve([provider])
  await pending
  assert.equal(useWorkbench.getState().draft.model, banana)
  assert.deepEqual(useWorkbench.getState().providers, [updated])
})

test('video processing services stay available without becoming generation defaults', async () => {
  const { videoChoices, resolveVideoSettings } = await import('../src/views/canvas/video/videoSettings.ts')
  const services = ['video-depth', 'video-depth-anything', 'video-dub', 'video-dubbing']
  const models = [...services, 'veo-3']
  for (const modelKinds of [{}, Object.fromEntries(models.map(id => [id, 'video']))]) {
    const platforms = [{ ...provider, models, modelKinds }]
    const choices = videoChoices(platforms)
    assert.deepEqual(choices.modelsByProvider.get(provider.id), ['veo-3'])
    for (const model of [undefined, ...services]) {
      const imageModel = model && { providerId: provider.id, model }
      assert.equal(resolveVideoSettings({ connected: {}, imageModel }, choices).model, 'veo-3')
    }
    const ids = op => mediaServiceOptions(platforms, op, new Map())[0].options.map(item => item.id)
    assert.deepEqual(ids('depthApi'), services.slice(0, 2))
    assert.deepEqual(ids('dubbing'), services.slice(2))
    assert.deepEqual(canvasVideoProviders([{ ...provider, models: services, modelKinds }]), [])
  }
})

test('other models cannot become image, editing or chat defaults', () => {
  for (const model of ['music-01', 'voice-clone', 'opaque-id', 'custom-image']) {
    const saved = { providerId: provider.id, model }
    const only = { ...provider, models: [model], modelKinds: { [model]: 'other' } }
    assert.deepEqual(canvasImageOptions([only], saved).providers, [])
    assert.deepEqual(canvasImageEditProviders([only]), [])
    assert.deepEqual(canvasChatOptions([only], saved).providers, [])
    const mixed = { ...provider, models: [model, ...provider.models], modelKinds: { ...provider.modelKinds, ...only.modelKinds } }
    assert.equal(canvasImageOptions([mixed], saved).selection.model, 'seedream-5.5')
    assert.equal(canvasChatOptions([mixed], saved).selection.model, 'gemini-4-neon')
    if (model === 'music-01' || model === 'voice-clone') {
      const manual = [{ ...provider, models: [], modelKinds: {} }]
      assert.equal(canvasImageOptions(manual, saved).selection.model, '')
      assert.equal(canvasChatOptions(manual, saved).selection.model, '')
    }
  }
})

test('chat selection skips media-only providers and rejects manual video models', () => {
  const media = { ...provider, id: 'media', models: ['seedream-5.5', 'veo-3'] }
  const chat = canvasChatOptions([media, provider], { providerId: media.id, model: 'veo-3' })
  assert.deepEqual(chat.providers.map(p => p.models), [['gemini-4-neon']])
  assert.deepEqual(chat.selection, { providerId: provider.id, model: 'gemini-4-neon' })
  const manual = [{ ...provider, models: [] }]
  const resolve = model => canvasChatOptions(manual, { providerId: provider.id, model }).selection.model
  assert.equal(resolve('veo-3'), '')
  assert.equal(resolve(' custom-chat '), 'custom-chat')
})

test('a saved provider model is available for retouch immediately', async (t) => {
  const newImageModel = 'provider-model-v1'
  const updated = {
    ...provider,
    models: [...provider.models, banana, newImageModel],
    modelKinds: { ...provider.modelKinds, [banana]: 'image', [newImageModel]: 'image' },
  }
  t.mock.method(api, 'updateProvider', async () => updated)
  const list = t.mock.method(api, 'listProviders', async () => { throw new Error('Catalog unavailable') })
  useWorkbench.setState({ providers: [provider] })

  const { name, baseUrl, models, modelKinds } = updated
  const saved = await useWorkbench.getState().updateProvider(provider.id, { name, baseUrl, models, modelKinds })
  assert.equal(saved, updated)
  assert.equal(list.mock.callCount(), 0)
  const editing = canvasImageEditProviders(useWorkbench.getState().providers, { includeDreamina: true })
  const { providers, selection } = canvasImageOptions(editing, { providerId: provider.id, model: banana })
  assert.deepEqual(providers[0].models, ['seedream-5.5', banana, newImageModel])
  assert.deepEqual(selection, { providerId: provider.id, model: banana })
})

test('retouch excludes models without a configured provider and corrects a saved chat model', () => {
  const noKey = { ...provider, id: 'missing-key', hasKey: false, models: [banana], modelKinds: { [banana]: 'image' } }
  const dreamina = { ...provider, id: 'dreamina_canvas', transport: 'dreamina_canvas', models: ['seedream_5.5'], modelKinds: { 'seedream_5.5': 'image' } }
  const editing = canvasImageEditProviders([noKey, provider, dreamina], { includeDreamina: true })
  assert.deepEqual(editing.map(({ id }) => id), [provider.id, dreamina.id])
  const { selection } = canvasImageOptions(editing, { providerId: provider.id, model: 'gemini-4-neon' })
  assert.deepEqual(selection, { providerId: provider.id, model: 'seedream-5.5' })
})

test('a historical image model stays out of the chat options after it is removed', () => {
  const chat = { ...provider, models: ['gemini-4-neon'], modelKinds: { 'gemini-4-neon': 'chat' } }
  const stale = { providerId: chat.id, model: 'gpt-image-1' }
  assert.deepEqual(canvasChatOptions([chat], stale).providers[0].models, ['gemini-4-neon'])
  assert.equal(canvasChatOptions([chat], stale).selection.model, 'gemini-4-neon')
  assert.equal(canvasChatOptions([{ ...chat, models: [], modelKinds: {} }], stale).selection.model, '')
})

test('Imagen versions stay in image pickers while standalone Gen versions stay in video', () => {
  const images = ['google/imagen-3.0-fast-generate-001', 'Imagen-4', 'imagen4.0']
  const videos = ['gen-3-alpha', 'custom_gen-4.5', 'gen4.5']
  const mixed = [{ ...provider, models: [...videos, ...images], modelKinds: {} }]
  assert.deepEqual(canvasImageOptions(mixed).providers[0].models, images)
  assert.deepEqual(canvasImageEditProviders(mixed)[0].models, images)
  assert.deepEqual(canvasVideoProviders(mixed)[0].models, videos)
  assert.deepEqual(canvasChatOptions(mixed).providers, [])
})

test('manual video models are trimmed and deduplicated before checking kinds and media services', () => {
  const mixed = {
    ...provider,
    models: [' veo-3 ', 'veo-3', ' veo-chat ', 'video-embedding', 'video-transcribe', 'video-dub'],
    modelKinds: { 'veo-chat': 'chat' },
  }
  assert.deepEqual(canvasVideoProviders([mixed])[0].models, ['veo-3'])
  assert.deepEqual(canvasChatOptions([mixed]).selection.model, 'veo-chat')
})

test('video options respect the configured model kind, including for Runway', () => {
  const chat = { ...provider, models: ['veo-chat'], modelKinds: { 'veo-chat': 'chat' } }
  const runway = { ...chat, baseUrl: 'https://api.dev.runwayml.com/v1' }
  assert.deepEqual(canvasVideoProviders([chat, runway]), [])
  assert.deepEqual(canvasVideoProviders([provider])[0].models, ['veo-3'])
})

test('Flow separates image and video models and excludes chat and mask editing', () => {
  const flow = {
    id: 'flow', name: 'Google Flow', transport: 'flow', hasKey: false,
    models: ['Nano Banana 3', 'Nano Banana 2.1'],
    modelKinds: { 'Nano Banana 3': 'image', 'Nano Banana 2.1': 'image' },
  }
  const options = canvasImageOptions([flow], { providerId: 'flow', model: 'veo-3' })
  assert.equal(options.selection.model, 'Nano Banana 3')
  const dirty = { ...flow, models: [...flow.models, 'Omni 1.2 Flash'], modelKinds: { ...flow.modelKinds, 'Omni 1.2 Flash': 'image' } }
  assert.deepEqual(canvasImageOptions([dirty]).providers[0].models, flow.models)
  assert.deepEqual(canvasChatOptions([flow]).providers, [])
  assert.deepEqual(canvasVideoProviders([flow]).map(item => item.models), [['Omni 1.2 Flash']])
  assert.deepEqual(canvasImageOptions([flow], { providerId: flow.id, model: 'Omni 1.2 Flash' }).providers[0].models, flow.models)
  assert.deepEqual(canvasImageEditProviders([flow], { includeDreamina: true }), [])
})

test('Dreamina Canvas uses the refreshed image catalog and never supplies chat or video', async () => {
  const { rememberDreaminaCatalog, dreaminaOptions } = await import('../src/providerCapabilities.ts')
  const id = 'seedream_5.5'
  const empty = { ...provider, transport: 'dreamina_canvas', id: 'dreamina_canvas', models: [], modelKinds: {} }
  const enabled = { ...empty, models: [id], modelKinds: { [id]: 'image' } }
  rememberDreaminaCatalog([{ id, specs: { displayName: 'Seedream 5.5', modes: [{ name: 't2i', vipResolutions: ['2K', '3K'],
    flags: [{ flag: '--resolution', values: ['1.5K', '2K', '3K'], defaultValue: '1.5K' }] }] } }])
  assert.equal(modelDisplayName(enabled.transport, id), 'Seedream 5.5')
  assert.equal(dreaminaOptions(id).defaultResolution, '1.5K')
  assert.deepEqual(dreaminaOptions(id).vip, ['2K', '3K'])
  assert.equal(canvasImageOptions([empty], { providerId: empty.id, model: id }).providers.length, 0)
  const options = canvasImageOptions([empty, provider], { providerId: empty.id, model: id })
  assert.equal(options.selection.providerId, provider.id)
  assert.deepEqual(options.pickerProviders.map(item => item.id), [provider.id, empty.id])
  assert.deepEqual(canvasImageOptions([enabled]).pickerProviders.map(item => item.id), [enabled.id])
  assert.equal(canvasImageOptions([enabled]).selection.model, id)
  assert.equal(canvasChatOptions([enabled]).providers.length, 0)
  assert.equal(canvasVideoProviders([enabled]).length, 0)
  assert.equal(canvasImageEditProviders([enabled], { includeDreamina: true }).length, 1)
})


for (const [field, refresh, list] of [
  ['prompts', 'refreshPrompts', 'listPromptTemplates'],
  ['skills', 'refreshSkills', 'listSkills'],
]) {
  test(`late ${field} reads cannot restore deleted items or obsolete errors`, async t => {
    const old = Promise.withResolvers()
    const failed = Promise.withResolvers()
    const read = t.mock.method(api, list, async () => [])
    read.mock.mockImplementationOnce(() => old.promise)
    read.mock.mockImplementationOnce(() => failed.promise)
    useWorkbench.setState({ bannerError: null })
    const reload = useWorkbench.getState()[refresh]
    const pending = [reload(), reload()]
    await reload()
    old.resolve([{ id: 'deleted' }])
    failed.reject(new Error('obsolete'))
    await Promise.all(pending)
    assert.deepEqual(useWorkbench.getState()[field], [])
    assert.equal(useWorkbench.getState().bannerError, null)
  })
}

for (const [field, list, save, remove] of [
  ['skills', 'listSkills', 'updateSkill', 'deleteSkill'],
  ['prompts', 'listPromptTemplates', 'updatePromptTemplate', 'deletePromptTemplate'],
  ['assets', 'listAssets', 'updateAsset', 'purgeAsset'],
  ['providers', 'listProviders', 'clearProviderKey', 'deleteProvider'],
]) {
  test(`${field} keep confirmed changes if the next list read fails`, async t => {
    const old = { ...provider, id: 'edited' }
    const updated = { ...old, name: 'new name', hasKey: false }
    const kept = { ...provider, id: 'kept' }
    t.mock.method(api, list, async () => { throw new Error('refresh failed') })
    t.mock.method(api, save, async () => updated)
    t.mock.method(api, remove, async () => {})
    useWorkbench.setState({ [field]: [old, kept], bannerError: null })
    const store = useWorkbench.getState()
    await store[save](old.id, {})
    assert.deepEqual(useWorkbench.getState()[field], [updated, kept])
    assert.equal(useWorkbench.getState().bannerError, 'refresh failed')
    await store[remove](old.id)
    assert.deepEqual(useWorkbench.getState()[field], [kept])
  })
}

test('asset import, trash and restore use confirmed results without guessing failed writes', async t => {
  const asset = { id: 'one', path: 'one.png', deletedAt: null }
  const trashed = { ...asset, deletedAt: 42 }
  t.mock.method(api, 'listAssets', async () => { throw new Error('refresh failed') })
  t.mock.method(api, 'importAsset', async () => asset)
  t.mock.method(api, 'trashAsset', async () => trashed)
  t.mock.method(api, 'restoreAsset', async () => asset)
  t.mock.method(api, 'purgeAsset', async () => { throw new Error('rejected') })
  useWorkbench.setState({ assets: [] })
  const store = useWorkbench.getState()
  await store.importAsset({ path: asset.path })
  await store.importAsset({ path: asset.path })
  assert.deepEqual(useWorkbench.getState().assets, [asset])
  await store.trashAsset(asset.id)
  assert.deepEqual(useWorkbench.getState().assets, [trashed])
  await store.purgeAsset(asset.id)
  assert.deepEqual(useWorkbench.getState().assets, [trashed])
  assert.equal(useWorkbench.getState().bannerError, 'rejected')
  await store.restoreAsset(asset.id)
  assert.deepEqual(useWorkbench.getState().assets, [asset])
})

for (const retry of [false, true]) {
  test(`a queued ${retry ? 'retry' : 'draft'} remains observable when history fails`, async t => {
    const queued = { id: 'draft', status: 'queued', attempts: retry ? 1 : 0, resultPaths: [] }
    const previous = { ...queued, status: 'failed' }
    t.mock.method(api, retry ? 'retryTask' : 'createTask', async () => queued)
    t.mock.method(api, 'listTasks', async () => { throw new Error('history unavailable') })
    useWorkbench.setState({ providers: [provider], tasks: retry ? [previous] : [], tasksById: retry ? { draft: previous } : {} })
    const store = useWorkbench.getState()
    store.patchDraft({ providerId: provider.id, model: 'seedream-5.5' })
    if (retry) await store.retryTask(queued.id)
    else await store.submitDraftTask()
    assert.deepEqual(useWorkbench.getState().tasks, [queued])
    assert.equal(useWorkbench.getState().tasksById.draft, queued)
    assert.equal(useWorkbench.getState().bannerError, 'history unavailable')
  })
}
