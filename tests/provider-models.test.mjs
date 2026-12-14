import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { extname } from 'node:path'
import test from 'node:test'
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
  const dreamina = { ...provider, id: 'dreamina', transport: 'dreamina', models: ['jimeng-3.0'], modelKinds: { 'jimeng-3.0': 'image' } }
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
