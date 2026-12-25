import { useEffect, useMemo, useState, type RefObject } from 'react'
import { api } from '../../api'
import { useDialogLightDismiss } from '../../components/dialogLightDismiss'
import {
  IconCheck,
  IconFolder,
  IconImage,
  IconLink,
  IconSliders,
  IconTrash,
  IconX,
} from '../../components/NavIcons'
import { useWorkbench } from '../../store'
import type { AppPreferences, Asset } from '../../types'
import { MediaStorageSettings } from './MediaStorageSettings'
import { ProjectImport } from '../settings/ProjectImport'
import './AssetSettingsDialog.css'

type SettingsTab = 'preferences' | 'materials' | 'mediaStorage' | 'projects'
type BucketTab = 'generated' | 'uploaded' | 'local'

const DEFAULT_PREFS: AppPreferences = {
  outputDir: '',
  autoIndexOutputs: true,
  comfyServerUrl: 'http://127.0.0.1:8188',
  comfyInstallDir: '',
  comfyTimeoutSecs: 180,
  themeMode: 'light',
  uiFont: 'system',
  uiScale: 16,
  interfaceScale: 100,
  accentColor: 'teal',
  canvasGridStyle: 'dots',
  assetStorageMode: 'local',
  reversePromptTemplate: '',
  smartClassifyPrompt: '',
}

const DEFAULT_REVERSE_HINT =
  '分析画面主体、材质纹理、光影构图、机位镜头与色彩氛围，输出可直接用于 AI 生图的精细中文提示词。'

const DEFAULT_CLASSIFY_HINT =
  '根据图片内容归类到合适目录（如主图、详情页、商品白底、场景参考、质感细节）。'

function joinSubdir(root: string, leaf: string): string {
  const trimmed = root.trim().replace(/[\\/]+$/, '')
  if (!trimmed) return leaf
  const sep = trimmed.includes('\\') ? '\\' : '/'
  return `${trimmed}${sep}${leaf}`
}

function classifyBucket(asset: Asset): BucketTab {
  const folder = asset.folder.toLowerCase()
  const path = asset.path.toLowerCase()
  if (folder.includes('上传') || path.includes('上传素材') || path.includes('upload')) {
    return 'uploaded'
  }
  if (folder.includes('本地') || path.includes('本地素材') || path.includes('local')) {
    return 'local'
  }
  return 'generated'
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function AssetSettingsDialog({
  dialogRef,
}: {
  dialogRef: RefObject<HTMLDialogElement | null>
}) {
  const assets = useWorkbench((s) => s.assets)
  const assetScan = useWorkbench((s) => s.assetScan)
  const scanAssets = useWorkbench((s) => s.scanAssets)
  const trashAsset = useWorkbench((s) => s.trashAsset)
  const pushToast = useWorkbench((s) => s.pushToast)
  const savedPublicBaseUrl = useWorkbench((s) => s.videoAssetPublicBaseUrl)

  const [activeTab, setActiveTab] = useState<SettingsTab>('materials')
  const [bucket, setBucket] = useState<BucketTab>('generated')
  const [prefs, setPrefs] = useState<AppPreferences>(DEFAULT_PREFS)
  const [publicBaseUrlDraft, setPublicBaseUrlDraft] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [prefNotice, setPrefNotice] = useState('')
  const [dirNotice, setDirNotice] = useState('')
  const [error, setError] = useState('')
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [thumbs, setThumbs] = useState<Record<string, string>>({})
  const lightDismiss = useDialogLightDismiss()

  useEffect(() => {
    let cancelled = false
    void api
      .getAppPreferences()
      .then((loaded) => {
        if (!cancelled) setPrefs({ ...DEFAULT_PREFS, ...loaded })
      })
      .catch(() => {
        // 浏览器非 Tauri 预览模式下保留默认状态，避免阻塞弹窗渲染
      })
    return () => {
      cancelled = true
    }
  }, [])

  const activeAssets = useMemo(
    () => assets.filter((item) => item.deletedAt === null),
    [assets],
  )

  const bucketAssets = useMemo(
    () => activeAssets.filter((item) => classifyBucket(item) === bucket),
    [activeAssets, bucket],
  )

  useEffect(() => {
    let cancelled = false
    const visible = bucketAssets.slice(0, 36)
    void (async () => {
      for (const item of visible) {
        if (cancelled) return
        if (thumbs[item.id]) continue
        const preview = await api.readAssetPreview(item.id, true).catch(() => null)
        if (!cancelled && preview) {
          setThumbs((curr) => ({ ...curr, [item.id]: preview.dataUrl }))
        }
      }
    })()
    return () => {
      cancelled = true
    }
  }, [bucketAssets, thumbs])

  async function savePreferencesOnly() {
    setSaving(true)
    setError('')
    setPrefNotice('')
    try {
      const publicBaseUrl = prefs.assetStorageMode === 'cloud' ? publicBaseUrlDraft?.trim() : undefined
      const saved = await api.saveAppPreferences({
        assetStorageMode: prefs.assetStorageMode ?? 'local',
        autoIndexOutputs: prefs.autoIndexOutputs,
        reversePromptTemplate: prefs.reversePromptTemplate ?? '',
        smartClassifyPrompt: prefs.smartClassifyPrompt ?? '',
        ...(publicBaseUrl !== undefined && { videoAssetPublicBaseUrl: publicBaseUrl }),
      })
      if (publicBaseUrl !== undefined) {
        useWorkbench.setState({ videoAssetPublicBaseUrl: saved.videoAssetPublicBaseUrl ?? '' })
      }
      setPrefs({ ...DEFAULT_PREFS, ...saved })
      setPublicBaseUrlDraft(null)
      setPrefNotice('已保存偏好设置')
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  async function saveRootDirectory() {
    if (!prefs.outputDir.trim()) {
      setError('资产管理根目录不能为空')
      return
    }
    setSaving(true)
    setError('')
    setDirNotice('')
    try {
      const saved = await api.saveAppPreferences({
        outputDir: prefs.outputDir.trim(),
        autoIndexOutputs: prefs.autoIndexOutputs,
      })
      setPrefs({ ...DEFAULT_PREFS, ...saved })
      await scanAssets(true)
      const latest = useWorkbench.getState().assetScan
      if (latest.state === 'complete') {
        setDirNotice(
          `已保存，新增 ${latest.added} 张图片${latest.skipped ? `，${latest.skipped} 项无法读取` : ''}`,
        )
      } else if (latest.state === 'failed') {
        setError(`已保存，但扫描目录失败：${latest.message}。请检查目录后重试。`)
      } else {
        setDirNotice('已保存资产管理设置')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  function toggleSelect(id: string) {
    setSelectedIds((curr) =>
      curr.includes(id) ? curr.filter((x) => x !== id) : [...curr, id],
    )
  }

  function toggleSelectAll() {
    if (bucketAssets.length === 0) return
    const allSelected = bucketAssets.every((item) => selectedIds.includes(item.id))
    if (allSelected) {
      setSelectedIds((curr) => curr.filter((id) => !bucketAssets.some((item) => item.id === id)))
    } else {
      setSelectedIds((curr) => [...new Set([...curr, ...bucketAssets.map((item) => item.id)])])
    }
  }

  async function moveSelectedToTrash() {
    if (selectedIds.length === 0) return
    setSaving(true)
    setError('')
    try {
      const count = selectedIds.length
      for (const id of selectedIds) {
        await trashAsset(id)
      }
      setSelectedIds([])
      pushToast({
        title: '已移入回收站',
        body: `已将 ${count} 项素材移入资产回收站`,
        tone: 'success',
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  const allBucketSelected =
    bucketAssets.length > 0 && bucketAssets.every((item) => selectedIds.includes(item.id))

  return (
    <dialog
      ref={dialogRef}
      className="asset-settings-dialog"
      aria-labelledby="asset-settings-dialog-title"
      {...({ closedby: 'any' } as Record<string, string>)}
      onClose={() => {
        setPublicBaseUrlDraft(null)
        if (activeTab === 'mediaStorage') setActiveTab('preferences')
      }}
      onPointerDown={lightDismiss.onPointerDown}
      onPointerUp={lightDismiss.onPointerUp}
    >
      <header className="asset-settings-header">
        <div>
          <h1 id="asset-settings-dialog-title">资产管理</h1>
          <p className="muted">统一管理上传素材、生成素材和本地素材。</p>
        </div>
        <button
          type="button"
          className="asset-settings-close"
          aria-label="关闭资产管理设置"
          onClick={() => dialogRef.current?.close()}
        >
          <IconX size={16} />
        </button>
      </header>

      <div className="asset-settings-tabs" role="tablist" aria-label="资产管理设置分类">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'preferences'}
          className={activeTab === 'preferences' ? 'active' : ''}
          onClick={() => setActiveTab('preferences')}
        >
          <IconSliders size={15} /> 偏好设置
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'materials'}
          className={activeTab === 'materials' ? 'active' : ''}
          onClick={() => setActiveTab('materials')}
        >
          <IconImage size={15} /> 素材管理
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'mediaStorage'}
          className={activeTab === 'mediaStorage' ? 'active' : ''}
          onClick={() => setActiveTab('mediaStorage')}
        >
          <IconLink size={15} /> 图床 / 媒体存储
        </button>
        <button type="button" role="tab" aria-selected={activeTab === 'projects'}
          className={activeTab === 'projects' ? 'active' : ''} onClick={() => setActiveTab('projects')}>
          <IconFolder size={15} /> 导入 1.0 项目
        </button>
      </div>

      {error && (
        <div className="asset-settings-alert" role="alert">
          {error}
        </div>
      )}

      <div className="asset-settings-body">
        <div hidden={activeTab !== 'projects'}><ProjectImport active={activeTab === 'projects'} /></div>
        {activeTab === 'projects' ? null : activeTab === 'mediaStorage' ? (
          <MediaStorageSettings currentPrefix={savedPublicBaseUrl ?? prefs.videoAssetPublicBaseUrl ?? ''} />
        ) : activeTab === 'preferences' ? (
          <form className="asset-pref-stack" onSubmit={(event) => {
            event.preventDefault()
            if (!saving) void savePreferencesOnly()
          }}>
            <section className="asset-pref-card">
              <h2>图片存储位置</h2>
              <p className="muted">设置生图结果和上传参考图的默认归档方式。</p>
              <div className="asset-storage-options">
                <label className={`asset-storage-choice ${(prefs.assetStorageMode ?? 'local') === 'local' ? 'active' : ''}`}>
                  <input
                    type="radio"
                    name="asset-storage-mode"
                    value="local"
                    checked={(prefs.assetStorageMode ?? 'local') === 'local'}
                    onChange={() => setPrefs((curr) => ({ ...curr, assetStorageMode: 'local' }))}
                  />
                  <div>
                    <strong>本地存储</strong>
                    <span className="muted">保存至本机资产目录，离线可用，加载更快</span>
                  </div>
                </label>
                <label className={`asset-storage-choice ${prefs.assetStorageMode === 'cloud' ? 'active' : ''}`}>
                  <input
                    type="radio"
                    name="asset-storage-mode"
                    value="cloud"
                    checked={prefs.assetStorageMode === 'cloud'}
                    onChange={() => setPrefs((curr) => ({ ...curr, assetStorageMode: 'cloud' }))}
                  />
                  <div>
                    <strong>云端存储</strong>
                    <span className="muted">保留本地副本，可使用图床提供公网地址</span>
                  </div>
                </label>
              </div>
              {prefs.assetStorageMode === 'cloud' && (
                <div className="row">
                  <button type="button" className="btn small" onClick={() => setActiveTab('mediaStorage')}>
                    配置图床
                  </button>
                </div>
              )}
              {prefs.assetStorageMode === 'cloud' && (
                <div className="field">
                  <label htmlFor="asset-public-base-url"><span>素材公网地址前缀（可选）</span></label>
                  <input
                    id="asset-public-base-url"
                    name="videoAssetPublicBaseUrl"
                    type="url"
                    pattern="[Hh][Tt][Tt][Pp][Ss]?://.+"
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    aria-describedby="asset-public-base-url-help"
                    value={publicBaseUrlDraft ?? savedPublicBaseUrl ?? prefs.videoAssetPublicBaseUrl ?? ''}
                    placeholder="https://cdn.example.com/video-assets"
                    onChange={(event) => setPublicBaseUrlDraft(event.target.value)}
                  />
                  <small id="asset-public-base-url-help" className="muted">
                    填写以 HTTP 或 HTTPS 开头的公开地址，可带文件夹路径。视频工作台会按文件名读取已上传的图片。
                  </small>
                </div>
              )}
              <label className="asset-checkbox-row">
                <input
                  type="checkbox"
                  checked={prefs.autoIndexOutputs}
                  onChange={(event) =>
                    setPrefs((curr) => ({ ...curr, autoIndexOutputs: event.target.checked }))
                  }
                />
                <span>生图完成后自动登记到资产管理素材库</span>
              </label>
            </section>

            <section className="asset-pref-card">
              <label className="field">
                <span>反推提示词模板</span>
                <textarea
                  rows={4}
                  value={prefs.reversePromptTemplate ?? ''}
                  placeholder={DEFAULT_REVERSE_HINT}
                  onChange={(event) =>
                    setPrefs((curr) => ({ ...curr, reversePromptTemplate: event.target.value }))
                  }
                />
              </label>
              <label className="field">
                <span>智能分类提示词</span>
                <textarea
                  rows={3}
                  value={prefs.smartClassifyPrompt ?? ''}
                  placeholder={DEFAULT_CLASSIFY_HINT}
                  onChange={(event) =>
                    setPrefs((curr) => ({ ...curr, smartClassifyPrompt: event.target.value }))
                  }
                />
              </label>
              <div className="row between">
                <span className="muted" role="status">
                  {prefNotice}
                </span>
                <button
                  type="submit"
                  className="btn dark-run"
                  disabled={saving}
                >
                  {saving ? '保存中…' : '保存存储与偏好设置'}
                </button>
              </div>
            </section>
          </form>
        ) : (
          <div className="asset-mat-stack">
            <section className="asset-dir-section">
              <div className="asset-dir-label">
                <IconFolder size={15} />
                <strong>资产管理</strong>
              </div>
              <label className="field">
                <span>资产管理根目录</span>
                <div className="row">
                  <input
                    style={{ flex: 1 }}
                    value={prefs.outputDir}
                    disabled={saving}
                    placeholder="例如：F:\图片空间"
                    onChange={(event) =>
                      setPrefs((curr) => ({ ...curr, outputDir: event.target.value }))
                    }
                  />
                  <button
                    type="button"
                    className="btn"
                    disabled={saving}
                    onClick={async () => {
                      const picked = await api.pickFolder().catch(() => null)
                      if (picked) setPrefs((curr) => ({ ...curr, outputDir: picked }))
                    }}
                  >
                    <IconFolder size={14} /> 选择
                  </button>
                </div>
              </label>
              <p className="muted asset-dir-hint">
                资产管理包含以下三个文件夹：上传素材、生成素材、本地素材。更换根目录不会自动删除已有旧文件。
              </p>
              <div className="asset-subdir-grid">
                <label className="field">
                  <span>上传素材</span>
                  <input readOnly value={joinSubdir(prefs.outputDir, '上传素材')} />
                </label>
                <label className="field">
                  <span>生成素材</span>
                  <input readOnly value={joinSubdir(prefs.outputDir, '生成素材')} />
                </label>
                <label className="field">
                  <span>本地素材</span>
                  <input readOnly value={joinSubdir(prefs.outputDir, '本地素材')} />
                </label>
              </div>
              <div className="row between">
                <span className="muted" role="status">
                  {dirNotice ||
                    (assetScan.state === 'scanning' ? '正在扫描目录图片…' : '')}
                </span>
                <button
                  type="button"
                  className="btn dark-run"
                  disabled={saving || !prefs.outputDir.trim()}
                  onClick={() => void saveRootDirectory()}
                >
                  {saving ? '保存中…' : '保存资产管理设置'}
                </button>
              </div>
            </section>

            <section className="asset-browser-section">
              <div className="row between asset-browser-bar">
                <div className="segmented" role="tablist" aria-label="素材分区">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={bucket === 'generated'}
                    className={bucket === 'generated' ? 'active' : ''}
                    onClick={() => setBucket('generated')}
                  >
                    生成素材
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={bucket === 'uploaded'}
                    className={bucket === 'uploaded' ? 'active' : ''}
                    onClick={() => setBucket('uploaded')}
                  >
                    上传素材
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={bucket === 'local'}
                    className={bucket === 'local' ? 'active' : ''}
                    onClick={() => setBucket('local')}
                  >
                    本地素材
                  </button>
                </div>

                <div className="row">
                  <button
                    type="button"
                    className="btn small"
                    disabled={bucketAssets.length === 0}
                    onClick={toggleSelectAll}
                  >
                    <IconCheck size={14} /> {allBucketSelected ? '取消全选' : '全选'}
                  </button>
                  <button
                    type="button"
                    className="btn small danger"
                    disabled={saving || selectedIds.length === 0}
                    onClick={() => void moveSelectedToTrash()}
                  >
                    <IconTrash size={14} /> 移入回收站{selectedIds.length ? ` (${selectedIds.length})` : ''}
                  </button>
                </div>
              </div>

              {bucketAssets.length === 0 ? (
                <div className="asset-browser-empty">
                  <IconImage size={26} />
                  <span>当前分区暂无已登记素材</span>
                </div>
              ) : (
                <div className="asset-browser-grid">
                  {bucketAssets.slice(0, 36).map((item) => {
                    const checked = selectedIds.includes(item.id)
                    return (
                      <label
                        key={item.id}
                        className={`asset-mini-card ${checked ? 'selected' : ''}`}
                      >
                        <input
                          type="checkbox"
                          className="asset-mini-check"
                          checked={checked}
                          onChange={() => toggleSelect(item.id)}
                        />
                        <span className="asset-mini-thumb">
                          {thumbs[item.id] ? (
                            <img src={thumbs[item.id]} alt={item.name} loading="lazy" />
                          ) : (
                            <IconImage size={22} />
                          )}
                        </span>
                        <strong title={item.name}>{item.name}</strong>
                        <small>
                          图片 · {formatBytes(item.size)}
                          {item.width && item.height ? ` · ${item.width}×${item.height}` : ''}
                        </small>
                      </label>
                    )
                  })}
                </div>
              )}
            </section>
          </div>
        )}
      </div>
    </dialog>
  )
}
