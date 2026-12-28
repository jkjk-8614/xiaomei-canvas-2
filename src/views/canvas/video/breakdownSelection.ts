import { canvasChatOptions } from '../../../providerCapabilities.ts'
import type { Provider } from '../../../types'
import type { ModelConfig } from '../graph/CanvasNodeTools'

export function pickDefaultBreakdownSelection(
  providers: Provider[],
  saved: ModelConfig | undefined,
): { providers: Provider[]; selection: { providerId?: string; model: string } } {
  const base = canvasChatOptions(providers, saved)
  const httpProviders = base.providers.filter((p) => p.transport === 'http')
  const list = httpProviders.length ? httpProviders : base.providers

  if (saved?.providerId) {
    const exact = list.find((p) => p.id === saved.providerId)
    if (exact) {
      const chosen = saved.model?.trim() ?? ''
      const model = exact.models.includes(chosen) ? chosen : (exact.models[0] ?? '')
      return { providers: list, selection: { providerId: exact.id, model } }
    }
  }

  for (const provider of list) {
    const geminiModel = provider.models.find((m) => m.toLowerCase().includes('gemini'))
    if (geminiModel) {
      return { providers: list, selection: { providerId: provider.id, model: geminiModel } }
    }
  }

  const fallback = list.find(provider => provider.models.length > 0) ?? list[0]
  return {
    providers: list,
    selection: { providerId: fallback?.id, model: fallback?.models[0] ?? '' },
  }
}
