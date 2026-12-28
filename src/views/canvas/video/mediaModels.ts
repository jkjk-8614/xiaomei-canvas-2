import { api } from '../../../api'
import { mediaServiceOptions, type MediaModel, type MediaOperation } from '../../../providerCapabilities'
import { useWorkbench } from '../../../store'
import type { Provider } from '../../../types'
import type { Service } from './dub'

const cache = new Map<string, { at: number; request: Promise<MediaModel[]> }>()
export function discover(p: Provider, operation: MediaOperation, refresh: boolean) {
  const key = [p.id, p.updatedAt, p.baseUrl, p.baseUrl.startsWith('https://openrouter.ai/') ? operation : 'models'].join('|')
  const saved = cache.get(key)
  if (!refresh && saved && Date.now() - saved.at < 600000) return saved.request
  const request = api.canvasMediaModels(p.id, operation)
  cache.set(key, { at: Date.now(), request })
  request.catch(() => { if (cache.get(key)?.request === request) cache.delete(key) })
  return request
}

export async function validateMediaChoice(operation: MediaOperation, service: Service) {
  const provider = useWorkbench.getState().providers.find(p => p.id === service.providerId)
  if (!provider?.hasKey) throw Error('请选择已保存密钥的平台')
  const catalog = await discover(provider, operation, false)
  const model = mediaServiceOptions([provider], operation, new Map([[provider.id, catalog]]))[0]?.options.find(m => m.id === service.model)
  if (!model) throw Error('当前模型不再可用，请刷新并重新选择')
  return model
}
