import { api } from '../../api'
import type { Asset } from '../../types'
import { detectMediaKind } from './assetWorkspaceIndex'
import { BUCKET_META } from './assetCollections'
import type { useAssetsViewState } from './useAssetsViewState'
import type { useAssetAiModels } from './useAssetAiModels'
import type { useAssetDialogs } from './useAssetDialogs'
import type { useAssetFilters } from './useAssetFilters'
import type { useAssetActions } from './useAssetActions'

interface Inputs {
  assetsViewState: ReturnType<typeof useAssetsViewState>
  assetAiModels: ReturnType<typeof useAssetAiModels>
  assetDialogs: ReturnType<typeof useAssetDialogs>
  assetFilters: ReturnType<typeof useAssetFilters>
  assetActions: ReturnType<typeof useAssetActions>
}

export function useAssetAnalysis({ assetsViewState, assetAiModels, assetDialogs, assetFilters, assetActions }: Inputs) {
  const { pushToast, runMultimodalChat, importAsset } = assetsViewState
  const { activeAiProvider, activeAiModel, setAiBusy, aiPromptText } = assetAiModels
  const { setReverseBusy, setReverseDraftState } = assetDialogs
  const { selected, bucket } = assetFilters
  const { updateMetaForAsset } = assetActions

  async function runReversePrompt(targetAssets: Asset[], customHint?: string) {
    const imgs = targetAssets.filter((a) => detectMediaKind(a.path) === 'image')
    if (!imgs.length) {
      pushToast({ title: '请先选择图片素材', body: '', tone: 'error' })
      return
    }
    if (!activeAiProvider || !activeAiModel) {
      pushToast({ title: '尚未配置可用视觉对话模型', body: '请先在 API 设置中配置支持识图的模型平台', tone: 'error' })
      return
    }
    const batch = imgs.slice(0, 6)
    let completed = 0
    setReverseBusy(true)
    setAiBusy(true)
    try {
      for (const img of batch) {
        const res = await runMultimodalChat({
          providerId: activeAiProvider.id,
          model: activeAiModel,
          systemPrompt: '你是资深商业摄影与 AI 生图提示词专家。请根据图片精准反推中文生图提示词，涵盖主体、构图、材质、光影与镜头语言。',
          userPrompt: customHint?.trim() || '请直接输出这张图片的完整中文生图提示词，不要寒暄。',
          imagePaths: [img.path],
        }, { reversePrompt: true })
        if (res?.reply.trim()) {
          completed++
          updateMetaForAsset(img.id, { reversePrompt: res.reply.trim() })
          if (selected?.id === img.id) setReverseDraftState({ assetId: img.id, text: res.reply.trim() })
        }
      }
      pushToast({
        title: completed === batch.length ? '提示词反推完成' : completed ? '部分图片反推失败' : '提示词反推失败',
        body: `成功 ${completed} / ${batch.length} 张图片`,
        tone: completed === batch.length ? 'success' : 'error',
      })
    } finally {
      setReverseBusy(false)
      setAiBusy(false)
    }
  }

  async function runSmartClassify(targetAssets: Asset[]) {
    const imgs = targetAssets.filter((a) => detectMediaKind(a.path) === 'image')
    if (!imgs.length) {
      pushToast({ title: '请先选择图片素材', body: '', tone: 'error' })
      return
    }
    if (!activeAiProvider || !activeAiModel) {
      pushToast({ title: '尚未配置可用视觉模型', body: '请先在 API 设置中配置模型平台', tone: 'error' })
      return
    }
    setAiBusy(true)
    try {
      for (const img of imgs.slice(0, 6)) {
        const res = await runMultimodalChat({
          providerId: activeAiProvider.id,
          model: activeAiModel,
          systemPrompt: '你是电商视觉素材分类助手。请严格输出 JSON：{"tone":"主色调(2-4字)","style":"画面风格(2-6字)","tags":["标签1","标签2","标签3"]}，不要输出多余文字。',
          userPrompt: aiPromptText.trim() || '请识别主色调、画面风格和 3 个关键词标签。',
          imagePaths: [img.path],
        })
        if (res?.reply) {
          const match = res.reply.match(/\{[\s\S]*\}/)
          if (match) {
            try {
              const parsed = JSON.parse(match[0]) as { tone?: string; style?: string; tags?: string[] }
              updateMetaForAsset(img.id, {
                tone: parsed.tone?.trim() || '',
                style: parsed.style?.trim() || '',
                tags: Array.isArray(parsed.tags) ? parsed.tags.map(String) : [],
              })
            } catch {
              // fallback to raw snippet
            }
          }
        }
      }
      pushToast({ title: '智能分类完成', body: `已更新 ${Math.min(imgs.length, 6)} 张图片分类标签`, tone: 'success' })
    } finally {
      setAiBusy(false)
    }
  }

  async function runBatchCutout(targetAssets: Asset[]) {
    const imgs = targetAssets.filter((a) => detectMediaKind(a.path) === 'image')
    if (!imgs.length) {
      pushToast({ title: '请先选择图片素材', body: '', tone: 'error' })
      return
    }
    setAiBusy(true)
    let done = 0
    try {
      for (const img of imgs.slice(0, 8)) {
        const outPath = await api.removeCanvasBackground(img.path).catch(() => null)
        if (outPath) {
          await importAsset({ path: outPath, folder: `${BUCKET_META[bucket].label}\\去背景` })
          done += 1
        }
      }
      pushToast({
        title: done > 0 ? '批量去背景完成' : '去背景未产生输出',
        body: done > 0 ? `已生成 ${done} 张透明底素材并存入素材库` : '请检查本地去背景模型状态',
        tone: done > 0 ? 'success' : 'error',
      })
    } finally {
      setAiBusy(false)
    }
  }

  return { runSmartClassify, runReversePrompt, runBatchCutout }
}
