import type { Provider } from './types'

export function isRunwayProvider(provider: Provider) {
  return provider.transport === 'http' && /^https:\/\/api\.dev\.runwayml\.com(?:\/v1)?\/?$/.test(provider.baseUrl)
}

const VIDEO_MODEL_PATTERN = /video|seedance|minimax|hailuo|kling|sora|veo|luma|wan|i2v|t2v|s2v|gen4|runway|muse-video|happyhorse|inkling/i

export function videoModelsForProvider(provider: Provider): string[] {
  if (isRunwayProvider(provider)) {
    return provider.models.length ? provider.models : ['gen4.5', 'seedance2_5']
  }
  if (provider.transport === 'dreamina') {
    const tagged = provider.models.filter(model =>
      provider.modelKinds?.[model] === 'video' || /seedance|video/i.test(model))
    return tagged.length ? tagged : ['seedance2.0_vip', 'seedance2.0', 'seedance2.0fast', 'seedance2.0mini']
  }
  return provider.models.filter(model =>
    provider.modelKinds?.[model] === 'video' || (!provider.modelKinds?.[model] && VIDEO_MODEL_PATTERN.test(model)))
}

export function canvasVideoProviders(providers: Provider[]) {
  return providers
    .map(provider => ({ provider, models: videoModelsForProvider(provider) }))
    .filter(({ provider, models }) => isRunwayProvider(provider) || provider.transport === 'dreamina' || models.length > 0)
}

export function supportsImageTasks(provider: Provider) {
  return (provider.transport === 'http' && !isRunwayProvider(provider)) || provider.transport === 'dreamina'
}

export function canvasImageEditProviders(providers: Provider[]) {
  return providers.filter(provider => supportsImageTasks(provider) && provider.transport === 'http' && provider.hasKey)
    .map(provider => ({ ...provider, models: provider.models.filter(model =>
      provider.modelKinds?.[model] !== 'chat' && provider.modelKinds?.[model] !== 'video') }))
    .filter(provider => provider.models.length > 0)
}

export function supportsChat(provider: Provider) {
  return provider.transport !== 'dreamina' && !isRunwayProvider(provider)
}

export function canvasChatOptions(providers: Provider[], saved: { providerId?: string; model?: string } = {}) {
  const available = providers.filter(supportsChat).flatMap(provider => {
    const kind = (model: string) => provider.modelKinds?.[model]
    const compatible = (model: string) => kind(model) !== 'image' && kind(model) !== 'video'
    const models = provider.models.filter(compatible)
    const savedModel = saved.providerId === provider.id ? saved.model?.trim() : undefined
    if (provider.models.length && savedModel && compatible(savedModel) && !models.includes(savedModel)) {
      models.push(savedModel)
    }
    if (provider.models.length && !models.length) return []
    const preferred = models.filter(model => kind(model) === 'chat')
    return [{ ...provider, models: [...preferred, ...models.filter(model => kind(model) !== 'chat')] }]
  })
  const provider = available.find(item => item.id === saved.providerId)
    ?? available.find(item => item.models.some(model => item.modelKinds?.[model] === 'chat'))
    ?? available.find(item => item.models.length > 0)
    ?? available[0]
  const models = provider?.models ?? []
  const chosen = provider?.id === saved.providerId ? saved.model?.trim() ?? '' : ''
  const model = models.includes(chosen) ? chosen : models[0] ?? chosen
  return { providers: available, selection: { providerId: provider?.id, model } }
}
