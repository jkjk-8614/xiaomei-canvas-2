import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { extname } from 'node:path'
import test from 'node:test'
import { modelDisplayName } from '../src/providerCapabilities.ts'

test('Dreamina Canvas labels only apply to its own model IDs', () => {
  assert.equal(modelDisplayName('dreamina_canvas', 'seedream_5.0_pro'), 'Seedream 5.0 Pro')
  assert.equal(modelDisplayName('http', '5.0'), '5.0')
})
import { canvasChatOptions, canvasImageEditProviders, canvasImageOptions, canvasVideoProviders } from '../src/providerCapabilities.ts'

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
