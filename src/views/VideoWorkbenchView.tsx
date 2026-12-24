import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../api'
import { useDialogLightDismiss } from '../components/dialogLightDismiss'
import { ProviderSelectOptions } from '../components/ProviderSelectOptions'
import {
  IconDownload,
  IconFilm,
  IconFolder,
  IconGear,
  IconImage,
  IconPlay,
  IconPlus,
  IconRefresh,
  IconTrash,
  IconX,
} from '../components/NavIcons'
import { canvasChatOptions, canvasVideoProviders } from '../providerCapabilities'
import { video6789Options } from './canvasVideoOptions'
import { yanzuVideoOptions } from '../yanzu'
import { useWorkbench } from '../store'
import { videoStorageStatus } from './videoStorage'
import type { AppPreferences, VideoAssetGroup, VideoWorkbenchJob } from '../types'
import { AssetPickerModal } from './ecommerceHelpers'
import './VideoWorkbenchView.css'

const PROMPT_TEMPLATES = [
  {
    id: 'multi-shot',
    label: '多镜头实拍',
    prompt:
      '基于参考图拍摄一段真实自然光影的商品展示短片，包含 4–6 个平滑衔接镜头：先以中景展现商品整体陈列与空间氛围，再缓慢推近至结构与材质表面细节，全程保持商品外形、比例、颜色一致，镜头运动稳重自然。',
  },
  {
    id: 'macro-detail',
    label: '细节特写种草',
    prompt:
      '聚焦参考商品的纹理、边角做工与光泽变化，采用微距慢推与轻柔环绕运镜，凸显实用质感与细节工艺，搭配干净真实的桌面背景与柔光层次，呈现真实开箱体验。',
  },
  {
    id: 'scene-roam',
    label: '空间场景漫游',
    prompt:
      '以第一人称自然移动视角在居家/商业场景中缓慢游走，将参考商品自然置入真实生活环境并作为视觉中心，光影过渡柔和、景深清晰自然，展现沉浸式使用氛围。',
  },
] as const

const DURATION_QUICK = [5, 10, 15, 30] as const
const DURATION_OPTIONS = Array.from({ length: 27 }, (_, i) => i + 4)

const RATIO_OPTIONS = [
  { value: '9:16', label: '9:16 竖屏' },
  { value: '16:9', label: '16:9 横屏' },
  { value: '1:1', label: '1:1 方形' },
  { value: '3:4', label: '3:4 竖图' },
  { value: '4:3', label: '4:3 横图' },
  { value: '21:9', label: '21:9 宽屏' },
] as const

const RESOLUTION_OPTIONS = ['480P', '720P', '1080P'] as const

const CATEGORY_OPTIONS = [
  '通用商品',
  '家居百货',
  '服饰鞋包',
  '美妆个护',
  '数码家电',
  '食品饮料',
  '母婴玩具',
  '自定义品类',
] as const

const STATUS_TEXT: Record<VideoWorkbenchJob['status'], string> = {
  queued: '排队中',
  running: '生成中',
  succeeded: '已完成',
  failed: '失败',
  cancelled: '已取消',
}

function mergeJobProgress(previous: VideoWorkbenchJob, incoming: VideoWorkbenchJob) {
  if (incoming.attempts > previous.attempts) return incoming
  if (incoming.attempts < previous.attempts) return previous
  if (['cancelled', 'succeeded', 'failed'].includes(previous.status)) return previous
  if (previous.status === 'running' && incoming.status === 'queued') return previous
  return incoming
}

export function VideoWorkbenchView() {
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

  async function refreshFromFolder() {
    setBusy(true)
    setError('')
    try {
      const added = await api.scanVideoGroups()
      await loadAll()
      pushToast({
        title: '已刷新视频素材',
        body: added > 0 ? `从本地目录同步了 ${added} 个素材组` : '素材组列表已是最新',
        tone: 'success',
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  async function handleCreateGroup() {
    const name = newGroupName.trim() || `商品素材组 ${groups.length + 1}`
    setBusy(true)
    setError('')
    try {
      const created = await api.createVideoGroup({ name, imagePaths: newGroupImages })
      setGroups((curr) => [created, ...curr])
      setSelectedGroupIds((curr) => [...new Set([...curr, created.id])])
      setNewGroupName('')
      setNewGroupImages([])
      setNewGroupOpen(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  async function updateGroupImages(group: VideoAssetGroup, nextPaths: string[]) {
    try {
      const updated = await api.updateVideoGroup(group.id, {
        name: group.name,
        imagePaths: nextPaths,
      })
      setGroups((curr) => curr.map((item) => (item.id === group.id ? updated : item)))
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  async function renameGroup(group: VideoAssetGroup, nextName: string) {
    const trimmed = nextName.trim()
    if (!trimmed || trimmed === group.name) return
    try {
      const updated = await api.updateVideoGroup(group.id, {
        name: trimmed,
        imagePaths: group.imagePaths,
      })
      setGroups((curr) => curr.map((item) => (item.id === group.id ? updated : item)))
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  async function removeGroup(id: string) {
    try {
      await api.deleteVideoGroup(id)
      setGroups((curr) => curr.filter((g) => g.id !== id))
      setSelectedGroupIds((curr) => curr.filter((x) => x !== id))
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  async function buildFinalPrompt(basePrompt: string, group: VideoAssetGroup): Promise<string> {
    const resolvedCategory = category === '自定义品类' ? customCategory.trim() || '商品' : category
    const modifiers = [
      `商品品类：${resolvedCategory}`,
      optAddModel ? '画面自然融入真人模特手持或使用示范。' : '',
      optVoiceover ? '镜头节奏预留清晰的人声口播配音停顿与起承转合。' : '',
      optSubtitles ? '构图底部保留清晰安全的画面字幕留白区域。' : '',
    ].filter(Boolean)

    const composed = `${basePrompt.trim()}\n${modifiers.join(' ')}`.trim()
    if (!optCopyExpert) return composed

    const { providerId: chatProviderId, model: chatModel } =
      canvasChatOptions(providers.filter(p => p.hasKey || p.transport !== 'http')).selection
    if (!chatProviderId || !chatModel) return composed

    const reply = await runMultimodalChat({
      providerId: chatProviderId,
      model: chatModel,
      systemPrompt:
        '你是商业短视频分镜导演。请把用户的商品视频要求扩写为紧凑、可直接用于图生视频模型的单段分镜提示词，不输出多余解释。',
      userPrompt: `素材组：${group.name}\n原始要求：${composed}`,
      imagePaths: group.imagePaths.slice(0, 3),
    })
    return reply?.reply.trim() || composed
  }

  async function submitSelectedGroups() {
    setError('')
    const targets = groups.filter((g) => selectedGroupIds.includes(g.id))
    if (targets.length === 0) {
      setError('请先在上方「素材库」中勾选至少 1 个素材组')
      return
    }
    if (!prompt.trim()) {
      setError('请先填写视频提示词')
      return
    }
    if (!activeProvider?.hasKey || !activeModel) {
      setError('请先在「API 设置」中配置可用的视频 API 平台与模型')
      return
    }

    setBusy(true)
    try {
      let submitted = 0
      const failures: string[] = []
      for (const group of targets) {
        const finalPrompt = await buildFinalPrompt(prompt, group)
        const created = await api.submitVideoWorkbenchJob({
          groupId: group.id,
          groupName: group.name,
          imagePaths: group.imagePaths,
          providerId: activeProvider.id,
          model: activeModel,
          prompt: finalPrompt,
          params: {
            duration,
            ratio,
            resolution,
            category: category === '自定义品类' ? customCategory.trim() || '自定义品类' : category,
            copyExpert: optCopyExpert,
            addModel: optAddModel,
            voiceover: optVoiceover,
            subtitles: optSubtitles,
            autoRetry: !yanzu && optAutoRetry,
          },
        })
        setJobs((curr) => [created, ...curr.filter((j) => j.id !== created.id)])
        if (created.status === 'failed') {
          failures.push(`「${group.name}」${created.error || '视频生成失败'}`)
        } else if (created.status !== 'cancelled') {
          submitted += 1
        }
      }
      if (failures.length) setError(failures.join('\n'))
      if (submitted > 0) {
        pushToast({
          title: '已提交视频生成任务',
          body: `共提交 ${submitted} 个素材组，可在下方生成队列查看进度`,
          tone: 'success',
        })
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  async function updateVideoJob(id: string, update: (id: string) => Promise<VideoWorkbenchJob>) {
    setError('')
    try {
      const updated = await update(id)
      setJobs(current => current.map(job => job.id === id ? mergeJobProgress(job, updated) : job))
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error))
    }
  }

  async function retryVideoJob(id: string) {
    setRetryingJobIds(current => [...current, id])
    try {
      await updateVideoJob(id, api.retryVideoWorkbenchJob)
    } finally {
      setRetryingJobIds(current => current.filter(jobId => jobId !== id))
    }
  }

  async function saveVideoConfig() {
    setBusy(true)
    setError('')
    try {
      const saved = await api.saveAppPreferences({
        videoReferenceSource: source,
        ...(publicBaseUrlDraft !== null && { videoAssetPublicBaseUrl: publicBaseUrlDraft.trim() }),
        videoAssetDir: prefs.videoAssetDir ?? '',
        videoOutputDir: prefs.videoOutputDir ?? '',
      })
      if (publicBaseUrlDraft !== null) {
        useWorkbench.setState({ videoAssetPublicBaseUrl: saved.videoAssetPublicBaseUrl ?? '' })
      }
      setPrefs(saved)
      setConfigOpen(false)
      pushToast({ title: '已保存视频工作台配置', body: '新配置已立即生效', tone: 'success' })
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  async function previewJobVideo(job: VideoWorkbenchJob) {
    if (!job.resultPath) return
    try {
      const buf = await api.readCanvasMedia(job.resultPath)
      const blob = new Blob([buf], { type: 'video/mp4' })
      const url = URL.createObjectURL(blob)
      setPreviewVideoUrl({ title: job.groupName, url })
    } catch (err) {
      setError(`读取视频文件失败：${String(err)}`)
    }
  }

  const normalStorage = videoStorageStatus(mediaStorage, publicBaseUrl, prefs.videoReferenceSource)
  const storage = yanzu?.personal ? { label: '参考素材直接上传至彦祖', uploading: false, blocked: false }
    : (yanzu || video6789) && !normalStorage.uploading && !publicBaseUrl.trim().startsWith('https://')
      ? { label: '参考素材需配置图床或 HTTPS 公网地址', uploading: false, blocked: true }
      : normalStorage
  const draftStorage = videoStorageStatus(mediaStorage, publicBaseUrlDraft ?? publicBaseUrl, source)
  const videoStatus = !activeProvider ? '请配置视频 API 平台和模型'
    : !activeProvider.hasKey ? '请配置视频 API 密钥'
    : !activeModel ? '请选择视频模型' : '视频模型已配置'
  const isConfigReady = Boolean(activeProvider?.hasKey && activeModel && (yanzu?.personal || (mediaStorage
    && !storage.blocked)))
  const assetDirDisplay = prefs.videoAssetDir || '默认应用数据目录\\video_workbench\\assets'
  const outputDirDisplay = prefs.videoOutputDir || '默认应用数据目录\\video_workbench\\outputs'

  return (
    <div className="vw-page">
      <header className="vw-topbar">
        <div className="vw-title-block">
          <div className="vw-title-row">
            <h1>视频工作台</h1>
            <span className="vw-count-badge">素材组 {groups.length}</span>
            <span className="vw-count-badge">已选 {selectedGroupIds.length}</span>
          </div>
          <p className="muted">批量管理商品素材组、编排提示词并在线预览成片</p>
        </div>

        <div className="row">
          <button
            type="button"
            className="vw-config-pill"
            onClick={() => setConfigOpen(true)}
          >
            <span className={`vw-dot ${isConfigReady ? 'ok' : 'warn'}`} />
            <span>
              {[videoStatus, storage.label].filter(Boolean).join(' · ')}
            </span>
            <IconGear size={14} />
          </button>
          <button
            type="button"
            className="btn small"
            disabled={busy}
            onClick={() => void refreshFromFolder()}
          >
            <IconRefresh size={14} /> 刷新素材
          </button>
        </div>
      </header>

      {error && (
        <div className="vw-error" role="alert">
          <span>{error}</span>
          <button type="button" className="btn small" onClick={() => setError('')}>
            关闭
          </button>
        </div>
      )}

      <div className="vw-scroll">
        {/* 1. 素材库 */}
        <section className="card vw-card">
          <div className="row between vw-card-head">
            <div className="row">
              <h2>素材库</h2>
              <span className="vw-count-badge">{groups.length}</span>
            </div>
            <div className="row">
              <button
                type="button"
                className="btn small primary"
                onClick={() => {
                  setNewGroupName(`素材组 ${groups.length + 1}`)
                  setNewGroupImages([])
                  setNewGroupOpen(true)
                }}
              >
                <IconPlus size={14} /> 新建素材组
              </button>
              <button
                type="button"
                className="btn small"
                disabled={groups.length === 0}
                onClick={() => setSelectedGroupIds(groups.map((g) => g.id))}
              >
                全选
              </button>
              <button
                type="button"
                className="btn small"
                disabled={selectedGroupIds.length === 0}
                onClick={() => setSelectedGroupIds([])}
              >
                清除选择
              </button>
              <button
                type="button"
                className="btn small"
                onClick={() => {
                  if (prefs.videoAssetDir) {
                    void api.openFolder(prefs.videoAssetDir).catch((e) => setError(String(e)))
                  } else {
                    setConfigOpen(true)
                  }
                }}
              >
                <IconFolder size={14} /> 打开本地素材目录
              </button>
            </div>
          </div>

          {groups.length === 0 ? (
            <div className="vw-empty-drop">
              <IconImage size={26} />
              <strong>还没有素材组</strong>
              <span className="muted">
                点击下方按钮新建第一个商品素材组，或把图片按子文件夹放入本地素材目录后点击「刷新素材」。
              </span>
              <div className="row">
                <button
                  type="button"
                  className="btn primary"
                  onClick={() => {
                    setNewGroupName('商品素材组 1')
                    setNewGroupImages([])
                    setNewGroupOpen(true)
                  }}
                >
                  <IconPlus size={14} /> 新建素材组
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    if (prefs.videoAssetDir) {
                      void api.openFolder(prefs.videoAssetDir).catch((e) => setError(String(e)))
                    } else {
                      setConfigOpen(true)
                    }
                  }}
                >
                  打开本地素材目录
                </button>
              </div>
            </div>
          ) : (
            <div className="vw-group-grid">
              {groups.map((group) => {
                const checked = selectedGroupIds.includes(group.id)
                return (
                  <article
                    key={group.id}
                    className={`vw-group-card ${checked ? 'selected' : ''}`}
                  >
                    <div className="row between">
                      <label className="vw-group-check">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setSelectedGroupIds((curr) =>
                              curr.includes(group.id)
                                ? curr.filter((x) => x !== group.id)
                                : [...curr, group.id],
                            )
                          }
                        />
                        <input
                          className="vw-group-name-input"
                          defaultValue={group.name}
                          aria-label="素材组名称"
                          onBlur={(e) => void renameGroup(group, e.target.value)}
                        />
                      </label>
                      <button
                        type="button"
                        className="btn small"
                        aria-label="删除素材组"
                        onClick={() => void removeGroup(group.id)}
                      >
                        <IconTrash size={13} />
                      </button>
                    </div>

                    <div className="vw-group-thumbs">
                      {group.imagePaths.map((p) => {
                        const thumb = canvasPreviewCache[p]?.url ?? imageCache[p]
                        return (
                          <div key={p} className="vw-mini-thumb">
                            {thumb ? <img src={thumb} alt="" /> : <IconImage size={16} />}
                            <button
                              type="button"
                              aria-label="移除参考图"
                              onClick={() =>
                                void updateGroupImages(
                                  group,
                                  group.imagePaths.filter((x) => x !== p),
                                )
                              }
                            >
                              <IconX size={10} />
                            </button>
                          </div>
                        )
                      })}
                      <button
                        type="button"
                        className="vw-mini-add"
                        title="从本机添加图片"
                        onClick={async () => {
                          const picked = await pickImageFiles(true)
                          if (picked.length) {
                            await updateGroupImages(group, [
                              ...new Set([...group.imagePaths, ...picked]),
                            ])
                          }
                        }}
                      >
                        <IconPlus size={14} />
                      </button>
                      <button
                        type="button"
                        className="vw-mini-add"
                        title="从素材库选择"
                        onClick={() =>
                          setPickerTarget({ groupId: group.id, current: group.imagePaths })
                        }
                      >
                        <IconFolder size={13} />
                      </button>
                    </div>
                    <small className="muted">共 {group.imagePaths.length} 张参考图</small>
                  </article>
                )
              })}
            </div>
          )}
        </section>

        {/* 2. 生成设置 */}
        <section className="card vw-card">
          <div className="row between vw-card-head">
            <h2>生成设置</h2>
            <div className="row vw-templates">
              <span className="muted">快捷模板：</span>
              {PROMPT_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  className={`vw-tpl-chip ${activeTemplate === tpl.id ? 'active' : ''}`}
                  onClick={() => {
                    setActiveTemplate(tpl.id)
                    setPrompt(tpl.prompt)
                  }}
                >
                  {tpl.label}
                </button>
              ))}
            </div>
          </div>

          <div className="vw-settings-grid">
            <label className="field">
              <span>视频提示词</span>
              <textarea
                rows={5}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder="描述商品镜头调度、细节特写与光影节奏…"
              />
            </label>

            <div className="vw-right-params">
              <div className="vw-model-row">
                <label className="field">
                  <span>API 平台</span>
                  <select
                    value={activeProvider?.id ?? ''}
                    onChange={(e) => {
                      setProviderId(e.target.value)
                      setModel('')
                    }}
                  >
                    {videoProviders.length === 0 && <option value="">请先配置视频 API 平台</option>}
                    <ProviderSelectOptions providers={videoProviders.map(({ provider }) => provider)} />
                  </select>
                </label>
                <label className="field">
                  <span>视频模型</span>
                  <select value={activeModel} onChange={(e) => setModel(e.target.value)}>
                    {availableModels.length === 0 && <option value="">暂无视频模型</option>}
                    {availableModels.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="vw-subparam-row">
                <div className="field">
                  <span>时长</span>
                  <div className="vw-duration-bar">
                    {DURATION_QUICK.filter(sec => durations.includes(sec)).map((sec) => (
                      <button
                        key={sec}
                        type="button"
                        className={`vw-sec-btn ${duration === sec ? 'active' : ''}`}
                        onClick={() => setDuration(sec)}
                      >
                        {sec}s
                      </button>
                    ))}
                    <select
                      aria-label="精确秒数"
                      value={duration}
                      onChange={(e) => setDuration(Number(e.target.value))}
                    >
                      {durations.map((sec) => (
                        <option key={sec} value={sec}>
                          {sec} 秒
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <label className="field">
                  <span>比例</span>
                  <select value={ratio} onChange={(e) => setRatio(e.target.value)}>
                    {ratios.map((item) => (
                      <option key={item.value} value={item.value}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="field">
                  <span>分辨率</span>
                  <select
                    value={resolution}
                    onChange={(e) => setResolution(e.target.value)}
                  >
                    {resolutions.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </div>
          </div>

          <div className="vw-enhance-row">
            <label className="vw-cat-field">
              <span>商品分类</span>
              <select value={category} onChange={(e) => setCategory(e.target.value)}>
                {CATEGORY_OPTIONS.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
            {category === '自定义品类' && (
              <input
                className="vw-custom-cat"
                value={customCategory}
                onChange={(e) => setCustomCategory(e.target.value)}
                placeholder="输入商品品类名称"
              />
            )}
            <label className="vw-check-pill">
              <input
                type="checkbox"
                checked={optCopyExpert}
                onChange={(e) => setOptCopyExpert(e.target.checked)}
              />
              <span>文案专家</span>
            </label>
            <label className="vw-check-pill">
              <input
                type="checkbox"
                checked={optAddModel}
                onChange={(e) => setOptAddModel(e.target.checked)}
              />
              <span>添加模特</span>
            </label>
            <label className="vw-check-pill">
              <input
                type="checkbox"
                checked={optVoiceover}
                onChange={(e) => setOptVoiceover(e.target.checked)}
              />
              <span>人声口播</span>
            </label>
            <label className="vw-check-pill">
              <input
                type="checkbox"
                checked={optSubtitles}
                onChange={(e) => setOptSubtitles(e.target.checked)}
              />
              <span>画面字幕</span>
            </label>
          </div>

          <div className="row between vw-submit-bar">
            {yanzu ? <small className="muted">提交中断后按原请求号查询</small> : <label className="row" style={{ cursor: 'pointer' }} title="平台明确返回生成失败或限流时，自动重试一次">
              <input
                type="checkbox"
                checked={optAutoRetry}
                onChange={(e) => setOptAutoRetry(e.target.checked)}
              />
              <span>全局失败自动重试</span>
            </label>}
            <button
              type="button"
              className="btn primary vw-run-btn"
              disabled={busy}
              onClick={() => void submitSelectedGroups()}
            >
              <IconPlay size={15} />
              <span>
                {busy
                  ? '正在提交视频任务…'
                  : `生成所选素材组${selectedGroupIds.length ? ` (${selectedGroupIds.length})` : ''}`}
              </span>
            </button>
          </div>
        </section>

        {/* 3. 生成队列 */}
        <section className="card vw-card">
          <div className="row between vw-card-head">
            <div className="row">
              <h2>生成队列</h2>
              <span className="vw-count-badge">{jobs.length}</span>
            </div>
            <button
              type="button"
              className="btn small"
              disabled={jobs.every((j) => j.status === 'queued' || j.status === 'running')}
              onClick={async () => {
                await api.clearFinishedVideoJobs().catch(() => {})
                await loadAll()
              }}
            >
              清理已结束任务
            </button>
          </div>

          {jobs.length === 0 ? (
            <div className="vw-queue-empty">
              <IconFilm size={26} />
              <strong>暂无视频任务</strong>
              <span className="muted">
                选中上方素材组并点击「生成所选素材组」，任务进度与成片预览会显示在这里。
              </span>
            </div>
          ) : (
            <div className="vw-table-wrap">
              <table className="vw-table">
                <thead>
                  <tr>
                    <th>素材组 / 成片</th>
                    <th>参考图</th>
                    <th>参数</th>
                    <th>提交日期</th>
                    <th>状态</th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {jobs.map((job) => (
                    <tr key={job.id}>
                      <td>
                        <strong>{job.groupName}</strong>
                        <div className="muted vw-prompt-snippet" title={job.prompt}>
                          {job.prompt}
                        </div>
                        {job.error && <div className="error-line">{job.error}</div>}
                      </td>
                      <td className="mono">{job.imagePaths.length} 张</td>
                      <td className="mono">
                        {job.model} · {String(job.params.duration ?? 10)}s ·{' '}
                        {String(job.params.ratio ?? '9:16')} ·{' '}
                        {String(job.params.resolution ?? '720P')}
                      </td>
                      <td className="mono muted">
                        {new Date(job.createdAt * 1000).toLocaleString('zh-CN', { hour12: false })}
                      </td>
                      <td>
                        <span className={`badge status-${job.status}`}>
                          {STATUS_TEXT[job.status]}
                        </span>
                      </td>
                      <td>
                        <div className="row">
                          {job.status === 'running' && job.remoteId && (
                            <button
                              type="button"
                              className="btn small"
                              onClick={() => void updateVideoJob(job.id, api.pollVideoWorkbenchJob)}
                            >
                              查进度
                            </button>
                          )}
                          {(job.status === 'queued' || job.status === 'running') && (
                            <button
                              type="button"
                              className="btn small"
                              onClick={() => void updateVideoJob(job.id, api.cancelVideoWorkbenchJob)}
                            >
                              取消
                            </button>
                          )}
                          {job.status === 'failed' && (
                            <button type="button" className="btn small" disabled={retryingJobIds.includes(job.id)}
                              onClick={() => void retryVideoJob(job.id)}>
                              {retryingJobIds.includes(job.id) ? '重试中…' : '重试'}
                            </button>
                          )}
                          {job.resultPath && (
                            <>
                              <button
                                type="button"
                                className="btn small primary"
                                onClick={() => void previewJobVideo(job)}
                              >
                                预览
                              </button>
                              <button
                                type="button"
                                className="btn small"
                                onClick={() => void api.saveCanvasFiles([job.resultPath!])}
                              >
                                <IconDownload size={13} /> 下载
                              </button>
                            </>
                          )}
                          {job.status !== 'running' && job.status !== 'queued' && (
                            <button
                              type="button"
                              className="btn small danger"
                              disabled={retryingJobIds.includes(job.id)}
                              onClick={async () => {
                                try {
                                  await api.deleteVideoWorkbenchJob(job.id)
                                  setJobs(current => current.filter(item => item.id !== job.id))
                                } catch (error) {
                                  setError(error instanceof Error ? error.message : String(error))
                                }
                              }}
                            >
                              删除
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <footer className="vw-footer">
          <div className="vw-path-item">
            <span className="muted">素材目录：</span>
            <span className="mono">{assetDirDisplay}</span>
            <button
              type="button"
              className="vw-link-btn"
              onClick={() => {
                if (prefs.videoAssetDir) {
                  void api.openFolder(prefs.videoAssetDir).catch((e) => setError(String(e)))
                } else {
                  setConfigOpen(true)
                }
              }}
            >
              打开目录
            </button>
          </div>
          <div className="vw-path-item">
            <span className="muted">输出目录：</span>
            <span className="mono">{outputDirDisplay}</span>
            <button
              type="button"
              className="vw-link-btn"
              onClick={() => {
                if (prefs.videoOutputDir) {
                  void api.openFolder(prefs.videoOutputDir).catch((e) => setError(String(e)))
                } else {
                  setConfigOpen(true)
                }
              }}
            >
              打开目录
            </button>
          </div>
        </footer>
      </div>

      {/* 配置弹窗 */}
      <dialog
        ref={configDialogRef}
        className="ec-modal-dialog"
        aria-labelledby="vw-config-title"
        {...({ closedby: 'any' } as Record<string, string>)}
        onClose={() => {
          setSourceDraft(undefined)
          setPublicBaseUrlDraft(null)
          setConfigOpen(false)
        }}
        onPointerDown={lightDismiss.onPointerDown}
        onPointerUp={lightDismiss.onPointerUp}
      >
        <header className="ec-picker-head">
          <h2 id="vw-config-title">视频工作台配置</h2>
          <button type="button" className="btn small" onClick={() => setConfigOpen(false)}>
            <IconX size={15} />
          </button>
        </header>
        <div className="ec-modal-body">
          <div className="field">
            <label htmlFor="video-reference-source">视频参考图发送方式</label>
            <select id="video-reference-source" value={source} disabled={busy}
              onChange={event => setSourceDraft(event.target.value as AppPreferences['videoReferenceSource'])}>
              <option value="auto">沿用资产管理设置</option>
              <option value="temp6789">6789 临时图床（无需自有公网）</option>
              <option value="publicUrl">自有公网（使用已上传的图片）</option>
            </select>
            <small className="muted" aria-live="polite" style={{ overflowWrap: 'anywhere' }}>{draftStorage.detail}</small>
            {(source === 'publicUrl' || (source === 'auto' && !draftStorage.uploading)) && (
              <label className="field">
                <span>{source === 'publicUrl' ? '自有公网地址前缀' : '素材公网地址前缀（可选）'}</span>
                <input
                  value={publicBaseUrlDraft ?? publicBaseUrl}
                  placeholder="例如：https://cdn.example.com/video-assets"
                  onChange={(event) => setPublicBaseUrlDraft(event.target.value)}
                />
              </label>
            )}
          </div>
          <label className="field">
            <span>本地素材目录</span>
            <div className="row">
              <input
                style={{ flex: 1 }}
                value={prefs.videoAssetDir ?? ''}
                onChange={(e) => setPrefs((curr) => ({ ...curr, videoAssetDir: e.target.value }))}
              />
              <button
                type="button"
                className="btn small"
                onClick={async () => {
                  const dir = await api.pickFolder().catch(() => null)
                  if (dir) setPrefs((curr) => ({ ...curr, videoAssetDir: dir }))
                }}
              >
                选择
              </button>
            </div>
          </label>
          <label className="field">
            <span>成片输出目录</span>
            <div className="row">
              <input
                style={{ flex: 1 }}
                value={prefs.videoOutputDir ?? ''}
                onChange={(e) => setPrefs((curr) => ({ ...curr, videoOutputDir: e.target.value }))}
              />
              <button
                type="button"
                className="btn small"
                onClick={async () => {
                  const dir = await api.pickFolder().catch(() => null)
                  if (dir) setPrefs((curr) => ({ ...curr, videoOutputDir: dir }))
                }}
              >
                选择
              </button>
            </div>
          </label>
          <div className="row between">
            <button
              type="button"
              className="btn small"
              onClick={() => {
                setConfigOpen(false)
                setTab('settings')
              }}
            >
              前往 API 设置管理视频模型
            </button>
            <div className="row">
              <button type="button" className="btn" onClick={() => setConfigOpen(false)}>
                取消
              </button>
              <button
                type="button"
                className="btn primary"
                disabled={busy || draftStorage.blocked || (source === 'temp6789' && !mediaStorage)}
                onClick={() => void saveVideoConfig()}
              >
                保存配置
              </button>
            </div>
          </div>
        </div>
      </dialog>

      {/* 新建素材组弹窗 */}
      <dialog
        ref={newGroupDialogRef}
        className="ec-modal-dialog"
        aria-labelledby="vw-new-group-title"
        {...({ closedby: 'any' } as Record<string, string>)}
        onClose={() => setNewGroupOpen(false)}
        onPointerDown={lightDismiss.onPointerDown}
        onPointerUp={lightDismiss.onPointerUp}
      >
        <header className="ec-picker-head">
          <h2 id="vw-new-group-title">新建商品素材组</h2>
          <button type="button" className="btn small" onClick={() => setNewGroupOpen(false)}>
            <IconX size={15} />
          </button>
        </header>
        <div className="ec-modal-body">
          <label className="field">
            <span>素材组名称</span>
            <input
              value={newGroupName}
              onChange={(e) => setNewGroupName(e.target.value)}
              placeholder="例如：秋季新品摆台相框"
            />
          </label>
          <div className="row">
            <button
              type="button"
              className="btn small"
              onClick={async () => {
                const picked = await pickImageFiles(true)
                if (picked.length) setNewGroupImages((curr) => [...new Set([...curr, ...picked])])
              }}
            >
              <IconPlus size={13} /> 选择本机图片
            </button>
            <button
              type="button"
              className="btn small"
              onClick={() => setPickerTarget({ groupId: 'new', current: newGroupImages })}
            >
              <IconFolder size={13} /> 从素材库选择
            </button>
            <span className="muted">已选 {newGroupImages.length} 张</span>
          </div>
          {newGroupImages.length > 0 && (
            <div className="vw-group-thumbs">
              {newGroupImages.map((p) => {
                const thumb = canvasPreviewCache[p]?.url ?? imageCache[p]
                return (
                  <div key={p} className="vw-mini-thumb">
                    {thumb ? <img src={thumb} alt="" /> : <IconImage size={16} />}
                    <button
                      type="button"
                      aria-label="移除图片"
                      onClick={() => setNewGroupImages((curr) => curr.filter((x) => x !== p))}
                    >
                      <IconX size={10} />
                    </button>
                  </div>
                )
              })}
            </div>
          )}
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn" onClick={() => setNewGroupOpen(false)}>
              取消
            </button>
            <button
              type="button"
              className="btn primary"
              disabled={busy}
              onClick={() => void handleCreateGroup()}
            >
              创建素材组
            </button>
          </div>
        </div>
      </dialog>

      {/* 素材库选择弹窗 */}
      {pickerTarget && (
        <AssetPickerModal
          key={`${pickerTarget.groupId}-${pickerTarget.current.join('|')}`}
          open
          initialSelected={pickerTarget.current}
          onConfirm={(paths) => {
            if (pickerTarget.groupId === 'new') {
              setNewGroupImages(paths)
            } else {
              const target = groups.find((g) => g.id === pickerTarget.groupId)
              if (target) void updateGroupImages(target, paths)
            }
          }}
          onClose={() => setPickerTarget(null)}
        />
      )}

      {/* 成片预览灯箱 */}
      {previewVideoUrl && (
        <div
          className="lightbox"
          onClick={() => {
            URL.revokeObjectURL(previewVideoUrl.url)
            setPreviewVideoUrl(null)
          }}
        >
          <div className="lightbox-inner" onClick={(e) => e.stopPropagation()}>
            <video src={previewVideoUrl.url} controls autoPlay style={{ maxHeight: '72vh', maxWidth: '80vw' }} />
            <div className="row between">
              <strong>{previewVideoUrl.title}</strong>
              <button
                type="button"
                className="btn small"
                onClick={() => {
                  URL.revokeObjectURL(previewVideoUrl.url)
                  setPreviewVideoUrl(null)
                }}
              >
                关闭
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
