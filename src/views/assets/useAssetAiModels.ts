import { useMemo, useState } from 'react'
import { canvasChatOptions } from '../../providerCapabilities'
import type { useAssetsViewState } from './useAssetsViewState'

interface Inputs {
  assetsViewState: ReturnType<typeof useAssetsViewState>
}

export function useAssetAiModels({ assetsViewState }: Inputs) {
  const { providers } = assetsViewState

  // 批量 AI 处理条
  const chatProviders = useMemo(
    () =>
      canvasChatOptions(providers).providers.filter((p) => p.transport !== 'http' || p.models.length > 0),
    [providers],
  )
  const [aiProviderId, setAiProviderId] = useState('')
  const [aiModel, setAiModel] = useState('')
  const [aiPromptText, setAiPromptText] = useState('')
  const [aiBusy, setAiBusy] = useState(false)

  const activeAiProvider =
    chatProviders.find((p) => p.id === aiProviderId)
    ?? chatProviders.find((p) => p.transport === 'http' && p.hasKey)
    ?? chatProviders[0]
  const activeAiModel =
    activeAiProvider && activeAiProvider.models.includes(aiModel)
      ? aiModel
      : (activeAiProvider?.models[0] ?? '')

  return {
    activeAiProvider, activeAiModel, setAiBusy, aiPromptText, setAiProviderId, chatProviders,
    setAiModel, setAiPromptText, aiBusy,
  }
}
