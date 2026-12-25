import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../../api'
import { useDialogLightDismiss } from '../../components/dialogLightDismiss'
import { canvasVideoProviders } from '../../providerCapabilities'
import { video6789Options } from '../canvas/video/canvasVideoOptions'
import { yanzuVideoOptions } from '../../yanzu'
import { useWorkbench } from '../../store'
import type { AppPreferences, VideoAssetGroup, VideoWorkbenchJob } from '../../types'
import { PROMPT_TEMPLATES, DURATION_OPTIONS, RATIO_OPTIONS, RESOLUTION_OPTIONS, mergeJobProgress } from './videoPresets'

export function useVideoWorkbenchViewState() {

  const {
    providers,
    canvasPreviewCache,
    imageCache,
    ensureCanvasPreview,
    pickImageFiles,
    runMultimodalChat,
    pushToast,
    setTab,
    videoAssetPublicBaseUrl: savedPublicBaseUrl,
    mediaStorage,
  } = useWorkbench()

  const [groups, setGroups] = useState<VideoAssetGroup[]>([])
  const [jobs, setJobs] = useState<VideoWorkbenchJob[]>([])
  const [selectedGroupIds, setSelectedGroupIds] = useState<string[]>([])
  const [prefs, setPrefs] = useState<Partial<AppPreferences>>({})
  const [publicBaseUrlDraft, setPublicBaseUrlDraft] = useState<string | null>(null)
  const [sourceDraft, setSourceDraft] = useState<AppPreferences['videoReferenceSource']>()
  const source = sourceDraft ?? prefs.videoReferenceSource ?? 'auto'
  const publicBaseUrl = savedPublicBaseUrl ?? prefs.videoAssetPublicBaseUrl ?? ''

  const [activeTemplate, setActiveTemplate] = useState<string>(PROMPT_TEMPLATES[0].id)
  const [prompt, setPrompt] = useState<string>(PROMPT_TEMPLATES[0].prompt)
  const [providerId, setProviderId] = useState('')
  const [model, setModel] = useState('')
  const [selectedDuration, setDuration] = useState(10)
  const [selectedRatio, setRatio] = useState('9:16')
  const [selectedResolution, setResolution] = useState('720P')
  const [category, setCategory] = useState<string>('通用商品')
  const [customCategory, setCustomCategory] = useState('')
  const [optCopyExpert, setOptCopyExpert] = useState(false)
  const [optAddModel, setOptAddModel] = useState(false)
  const [optVoiceover, setOptVoiceover] = useState(false)
  const [optSubtitles, setOptSubtitles] = useState(false)
  const [optAutoRetry, setOptAutoRetry] = useState(false)
  const [retryingJobIds, setRetryingJobIds] = useState<string[]>([])

  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [configOpen, setConfigOpen] = useState(false)
  const [newGroupOpen, setNewGroupOpen] = useState(false)
  const [newGroupName, setNewGroupName] = useState('')
  const [newGroupImages, setNewGroupImages] = useState<string[]>([])
  const [pickerTarget, setPickerTarget] = useState<{
    groupId: string | 'new'
    current: string[]
  } | null>(null)
  const [previewVideoUrl, setPreviewVideoUrl] = useState<{ title: string; url: string } | null>(
    null,
  )

  useEffect(() => {
    const url = previewVideoUrl?.url
    if (!url) return
    return () => {
      URL.revokeObjectURL(url)
      void api.unregisterMainMediaDownload(url).catch(() => {})
    }
  }, [previewVideoUrl?.url])

  const configDialogRef = useRef<HTMLDialogElement>(null)
  const newGroupDialogRef = useRef<HTMLDialogElement>(null)
  const lightDismiss = useDialogLightDismiss()

  const videoProviders = useMemo(
    () => canvasVideoProviders(providers).filter(({ provider }) => provider.transport === 'http'),
    [providers],
  )

  const active = videoProviders.find(({ provider }) => provider.id === providerId)
    ?? videoProviders.find(({ provider }) => provider.hasKey) ?? videoProviders[0]
  const activeProvider = active?.provider
  const availableModels = active?.models ?? []
  const activeModel = availableModels.includes(model) ? model : (availableModels[0] ?? '')
  const yanzu = yanzuVideoOptions(activeProvider?.baseUrl ?? '', activeModel, selectedDuration)
  const video6789 = video6789Options(activeProvider?.baseUrl ?? '', activeModel)
  const durations = video6789 ? Array.from({ length: video6789.maxDuration - video6789.minDuration + 1 }, (_, i) => video6789.minDuration + i)
    : yanzu?.durations ?? DURATION_OPTIONS
  const duration = durations.includes(selectedDuration) ? selectedDuration : (yanzu?.duration ?? 10)
  const ratios = yanzu ? [...RATIO_OPTIONS, { value: 'auto', label: '自动' }]
    .filter(item => yanzu.aspects.includes(item.value)) : video6789
    ? [...RATIO_OPTIONS, { value: '3:2', label: '3:2 横图' }, { value: '2:3', label: '2:3 竖图' }]
      .filter(item => video6789.aspects.includes(item.value))
    : RATIO_OPTIONS
  const ratio = ratios.some(item => item.value === selectedRatio) ? selectedRatio : ratios[0].value
  const resolutions: readonly string[] = video6789?.resolutions ?? yanzu?.resolutions ?? RESOLUTION_OPTIONS
  const defaultRes = video6789?.defaultResolution ?? yanzu?.defaultResolution ?? '720P'
  const resolution = resolutions.includes(selectedResolution) ? selectedResolution : (resolutions.includes(defaultRes) ? defaultRes : resolutions[0])

  useEffect(() => {
    let mounted = true
    const previous = useWorkbench.getState().mediaStorage
    void api.getMediaStorage().catch(() => null).then(result => {
      // 读取期间可能已从资产管理保存了更新的配置。
      if (mounted && useWorkbench.getState().mediaStorage === previous) {
        useWorkbench.setState({ mediaStorage: result })
      }
    })
    return () => { mounted = false }
  }, [])

  const loadAll = useCallback(async () => {
    try {
      const [gList, jList, loadedPrefs] = await Promise.all([
        api.listVideoGroups(),
        api.listVideoJobs(),
        api.getAppPreferences(),
      ])
      setGroups(gList)
      setJobs(jList)
      setPrefs(loadedPrefs)
    } catch {
      // 浏览器预览下保留空列表
    }
  }, [])

  useEffect(() => {
    let active = true
    void Promise.all([
      api.listVideoGroups(),
      api.listVideoJobs(),
      api.getAppPreferences(),
    ])
      .then(([gList, jList, loadedPrefs]) => {
        if (!active) return
        setGroups(gList)
        setJobs(jList)
        setPrefs(loadedPrefs)
      })
      .catch(() => {
        // 浏览器预览下保留空列表
      })
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    for (const g of groups) {
      for (const p of g.imagePaths.slice(0, 6)) void ensureCanvasPreview(p)
    }
    for (const p of newGroupImages) void ensureCanvasPreview(p)
  }, [groups, newGroupImages, ensureCanvasPreview])

  useEffect(() => {
    const el = configDialogRef.current
    if (!el) return
    if (configOpen && !el.open) el.showModal()
    if (!configOpen && el.open) el.close()
  }, [configOpen])

  useEffect(() => {
    const el = newGroupDialogRef.current
    if (!el) return
    if (newGroupOpen && !el.open) el.showModal()
    if (!newGroupOpen && el.open) el.close()
  }, [newGroupOpen])

  const runningJobs = useMemo(
    // Returning during submission can expose a queued row before its remote ID arrives.
    () => jobs.filter((j) => j.status === 'queued' || (j.status === 'running' && j.remoteId)),
    [jobs],
  )

  useEffect(() => {
    if (runningJobs.length === 0) return
    let stopped = false
    const timer = window.setTimeout(async () => {
      const updates = new Map<string, VideoWorkbenchJob>()
      for (const job of runningJobs) {
        if (stopped) return
        const updated = await api.pollVideoWorkbenchJob(job.id).catch(error => ({
          ...job, error: error instanceof Error ? error.message : String(error),
        }))
        updates.set(job.id, updated)
      }
      if (!stopped) setJobs(current => current.map(job => {
        const updated = updates.get(job.id)
        return updated ? mergeJobProgress(job, updated) : job
      }))
    }, 6000)
    return () => {
      stopped = true
      window.clearTimeout(timer)
    }
  }, [runningJobs])

  return {
    setBusy, setError, loadAll, pushToast, newGroupName, groups, newGroupImages, setGroups,
    setSelectedGroupIds, setNewGroupName, setNewGroupImages, setNewGroupOpen, category, customCategory,
    optAddModel, optVoiceover, optSubtitles, optCopyExpert, providers, runMultimodalChat,
    selectedGroupIds, prompt, activeProvider, activeModel, duration, ratio, resolution, yanzu,
    optAutoRetry, setJobs, setRetryingJobIds, source, publicBaseUrlDraft, prefs, setPrefs,
    setConfigOpen, setPreviewVideoUrl, mediaStorage, publicBaseUrl, video6789, busy, error,
    canvasPreviewCache, imageCache, pickImageFiles, setPickerTarget, activeTemplate, setActiveTemplate,
    setPrompt, setProviderId, setModel, videoProviders, availableModels, durations, setDuration,
    setRatio, ratios, setResolution, resolutions, setCategory, setCustomCategory, setOptCopyExpert,
    setOptAddModel, setOptVoiceover, setOptSubtitles, setOptAutoRetry, jobs, retryingJobIds,
    configDialogRef, setSourceDraft, setPublicBaseUrlDraft, lightDismiss, setTab, newGroupDialogRef,
    pickerTarget, previewVideoUrl,
  }
}
