import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../api'
import { useDialogLightDismiss } from '../components/dialogLightDismiss'
import { ProviderSelectOptions } from '../components/ProviderSelectOptions'
import {
  IconBookmark,
  IconCheck,
  IconChevronDown,
  IconChevronRight,
  IconDownload,
  IconEdit,
  IconFilm,
  IconFilter,
  IconFolder,
  IconFolderAdd,
  IconFolderMove,
  IconImage,
  IconImageTool,
  IconLibrary,
  IconLink,
  IconMusic,
  IconRefresh,
  IconSearch,
  IconSparkle,
  IconStar,
  IconTasks,
  IconTrash,
  IconUpload,
  IconX,
} from '../components/NavIcons'
import { supportsChat } from '../providerCapabilities'
import { useWorkbench } from '../store'
import type { Asset, CanvasWorkspace } from '../types'
import {
  buildCanvasWorkspaceIndex,
  indexSliceProjects,
  buildFolderTree,
  classifyAssetBucket,
  copyImageDataUrlToClipboard,
  detectMediaKind,
  detectOrientation,
  formatAssetSize as formatSize,
  mediaKindLabel,
  normalizeFsPath,
  stripBucketFolderPrefix,
  type AssetBucket,
  type FolderTreeNode,
  type MediaKind,
  type OrientationKind,
} from './assetWorkspaceIndex'
import { MediaStorageGallery } from './MediaStorageGallery'
import './AssetHubPanels.css'

const ASSETS_PER_PAGE = 48
const COLLECTIONS_KEY = 'xiaomei-asset-smart-collections-v2'
const META_KEY = 'xiaomei-asset-extra-meta-v1'
const LIBRARY_IDS_KEY = 'xiaomei-asset-image-library-v1'
const GRID_DENSITY_KEY = 'xiaomei-asset-grid-density-v1'

type GridDensity = 'small' | 'medium' | 'large'

interface SmartCollection {
  id: string
  name: string
  bucket: AssetBucket
  mediaKind: 'all' | MediaKind
  orientation: 'all' | Exclude<OrientationKind, 'unknown'>
  tone: string
  style: string
  folder: string | null
  projectId: string | null
  canvasId: string | null
  query: string
  favoritesOnly: boolean
  libraryOnly: boolean
  allScopes: boolean
}

interface AssetExtraMeta {
  tags?: string[]
  tone?: string
  style?: string
  reversePrompt?: string
}

type NavScope =
  | { kind: 'all' }
  | { kind: 'favorites' }
  | { kind: 'library' }
  | { kind: 'type'; mediaKind: MediaKind }
  | { kind: 'project'; projectId: string; canvasId?: string }
  | { kind: 'unassigned' }
  | { kind: 'folder'; folderKey: string; folderFull: string }
  | { kind: 'trash' }

const BUCKET_META: Record<AssetBucket, { label: string; allLabel: string; uploadTitle: string; uploadHint: string; detailTitle: string }> = {
  uploaded: {
    label: '上传素材',
    allLabel: '全部上传',
    uploadTitle: '上传到此项目/画布',
    uploadHint: '拖入文件或点击上传',
    detailTitle: '素材详情',
  },
  generated: {
    label: '生成素材',
    allLabel: '全部生成',
    uploadTitle: '上传到生成素材',
    uploadHint: '拖入图片、视频或音频',
    detailTitle: '素材详情',
  },
  local: {
    label: '本地素材',
    allLabel: '全部本地素材',
    uploadTitle: '上传本地素材',
    uploadHint: '拖入文件或点击上传',
    detailTitle: '素材预览',
  },
}

function formatDateTime(ts: number): string {
  if (!ts) return '—'
  const d = new Date(ts * 1000)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  const h = String(d.getHours()).padStart(2, '0')
  const mi = String(d.getMinutes()).padStart(2, '0')
  return `${y}/${m}/${day} ${h}:${mi}`
}

function loadJsonStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

function saveJsonStorage(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // ignore storage quota errors
  }
}

function AssetCardGrid({
  assets,
  bucket,
  density,
  selectedId,
  manageMode,
  checkedIds,
  showUploadSlot,
  pathToProjectLabel,
  onUpload,
  onSelect,
  onToggleCheck,
  onToggleFavorite,
  onPreview,
  onDownload,
  onMove,
}: {
  assets: Asset[]
  bucket: AssetBucket
  density: GridDensity
  selectedId: string
  manageMode: boolean
  checkedIds: string[]
  showUploadSlot: boolean
  pathToProjectLabel: (asset: Asset) => string
  onUpload: () => void
  onSelect: (asset: Asset) => void
  onToggleCheck: (id: string) => void
  onToggleFavorite: (asset: Asset) => void
  onPreview: (asset: Asset) => void
  onDownload: (asset: Asset) => void
  onMove: (asset: Asset) => void
}) {
  const [thumbnails, setThumbnails] = useState<Record<string, string>>({})

  useEffect(() => {
    let cancelled = false
    const imageAssets = assets.filter((asset) => detectMediaKind(asset.path || asset.name) === 'image')
    let cursor = 0
    const concurrency = 6

    async function worker() {
      while (!cancelled) {
        const currentIndex = cursor++
        if (currentIndex >= imageAssets.length) return
        const asset = imageAssets[currentIndex]
        const preview = await api.readAssetPreview(asset.id, true).catch(() => null)
        if (!cancelled && preview) {
          setThumbnails((current) => ({ ...current, [asset.id]: preview.dataUrl }))
        }
      }
    }

    const workers = Array.from({ length: Math.min(concurrency, imageAssets.length) }, () => worker())
    void Promise.all(workers)
    return () => {
      cancelled = true
    }
  }, [assets])

  const meta = BUCKET_META[bucket]

  return (
    <div className={`am-card-grid density-${density}`}>
      {showUploadSlot && (
        <button
          type="button"
          className="am-upload-slot-card"
          onClick={onUpload}
        >
          <span className="am-upload-slot-media">
            <IconUpload size={density === 'small' ? 20 : 22} />
          </span>
          <span className="am-upload-slot-body">
            <strong>{meta.uploadTitle}</strong>
            <small>{meta.uploadHint}</small>
          </span>
        </button>
      )}

      {assets.map((asset, index) => {
        const checked = checkedIds.includes(asset.id)
        const active = manageMode ? checked : asset.id === selectedId
        const mediaKind = detectMediaKind(asset.path || asset.name)
        const thumbUrl = thumbnails[asset.id]
        const projectOrFolder = pathToProjectLabel(asset)
        const deferClass = index >= 18 ? 'am-card-deferred' : ''

        return (
          <article
            key={asset.id}
            className={`am-asset-card ${active ? 'is-selected' : ''} ${deferClass}`}
            onClick={() => (manageMode ? onToggleCheck(asset.id) : onSelect(asset))}
          >
            <div className={`am-asset-card-media kind-${mediaKind}`}>
              {manageMode && (
                <label
                  className="am-card-checkbox"
                  onClick={(e) => e.stopPropagation()}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    aria-label={`选择 ${asset.name}`}
                    onChange={() => onToggleCheck(asset.id)}
                  />
                </label>
              )}

              {asset.deletedAt === null && (
                <button
                  type="button"
                  className={`am-card-star ${asset.favorite ? 'is-fav' : ''}`}
                  aria-label={asset.favorite ? '取消收藏' : '收藏'}
                  title={asset.favorite ? '取消收藏' : '收藏'}
                  onClick={(e) => {
                    e.stopPropagation()
                    onToggleFavorite(asset)
                  }}
                >
                  <IconStar size={12} filled={Boolean(asset.favorite)} />
                </button>
              )}

              <div className="am-asset-card-media-actions">
                <button
                  type="button"
                  className="am-card-mini-btn"
                  title="放大预览"
                  aria-label={`预览 ${asset.name}`}
                  onClick={(e) => {
                    e.stopPropagation()
                    onPreview(asset)
                  }}
                >
                  <IconImageTool tool="expand" size={12} />
                </button>
                <button
                  type="button"
                  className="am-card-mini-btn"
                  title="下载"
                  aria-label={`下载 ${asset.name}`}
                  onClick={(e) => {
                    e.stopPropagation()
                    onDownload(asset)
                  }}
                >
                  <IconDownload size={12} />
                </button>
              </div>

              {mediaKind === 'image' ? (
                thumbUrl ? (
                  <img
                    src={thumbUrl}
                    alt={asset.name}
                    decoding="async"
                    title="双击放大预览"
                    onDoubleClick={() => onPreview(asset)}
                  />
                ) : (
                  <span className="am-media-placeholder"><IconImage size={20} /></span>
                )
              ) : mediaKind === 'video' ? (
                <span className="am-media-placeholder is-video">
                  <span className="am-video-play-circle">▶</span>
                  <small>视频</small>
                </span>
              ) : (
                <span className="am-media-placeholder is-audio">
                  <IconMusic size={20} />
                  <small>音频</small>
                </span>
              )}
            </div>

            <div className="am-asset-card-body">
              <strong title={asset.name}>{asset.name}</strong>
              {density !== 'small' && (
                <div className="am-asset-card-sub">
                  <span>{formatSize(asset.size)}</span>
                  <span className="am-asset-card-origin" title={projectOrFolder}>{projectOrFolder}</span>
                </div>
              )}
              {bucket === 'local' && asset.deletedAt === null && density !== 'small' && (
                <button
                  type="button"
                  className="am-card-move-row"
                  onClick={(e) => {
                    e.stopPropagation()
                    onMove(asset)
                  }}
                >
                  <IconFolderMove size={11} /> 移动
                </button>
              )}
            </div>
          </article>
        )
      })}
    </div>
  )
}

function FolderTreeBranch({
  nodes,
  depth,
  selectedKey,
  expandedKeys,
  onToggleExpand,
  onSelect,
}: {
  nodes: FolderTreeNode[]
  depth: number
  selectedKey: string | null
  expandedKeys: Set<string>
  onToggleExpand: (key: string) => void
  onSelect: (node: FolderTreeNode) => void
}) {
  return (
    <>
      {nodes.map((node) => {
        const hasChildren = node.children.length > 0
        const expanded = expandedKeys.has(node.key)
        const active = selectedKey === node.key
        return (
          <div key={node.key} className="am-tree-branch">
            <div
              className={`am-tree-row ${active ? 'is-active' : ''}`}
              style={{ paddingLeft: `${0.5 + depth * 0.85}rem` }}
            >
              {hasChildren ? (
                <button
                  type="button"
                  className="am-tree-caret"
                  aria-label={expanded ? `收起 ${node.label}` : `展开 ${node.label}`}
                  onClick={(e) => {
                    e.stopPropagation()
                    onToggleExpand(node.key)
                  }}
                >
                  {expanded ? <IconChevronDown size={12} /> : <IconChevronRight size={12} />}
                </button>
              ) : (
                <span className="am-tree-caret-spacer" aria-hidden="true">
                  {depth > 0 ? '—' : ''}
                </span>
              )}
              <button
                type="button"
                className="am-tree-item-btn"
                onClick={() => onSelect(node)}
              >
                <IconFolder size={13} />
                <span className="am-tree-label" title={node.label}>{node.label}</span>
                <span className={`am-tree-badge ${active ? 'is-active' : ''}`}>{node.totalCount}</span>
              </button>
            </div>
            {hasChildren && expanded && (
              <FolderTreeBranch
                nodes={node.children}
                depth={depth + 1}
                selectedKey={selectedKey}
                expandedKeys={expandedKeys}
                onToggleExpand={onToggleExpand}
                onSelect={onSelect}
              />
            )}
          </div>
        )
      })}
    </>
  )
}

export function AssetsView() {
  const {
    assets,
    assetScan,
    providers,
    importAsset,
    updateAsset,
    trashAsset,
    restoreAsset,
    purgeAsset,
    clearError,
    attachAssetAsReference,
    pickImageFiles,
    scanAssets,
    pushToast,
    runMultimodalChat,
  } = useWorkbench()

  const [bucketOverride, setBucketOverride] = useState<AssetBucket | null>(null)
  const [showMediaGallery, setShowMediaGallery] = useState(false)
  const [navScope, setNavScope] = useState<NavScope>({ kind: 'all' })
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const [selectedId, setSelectedId] = useState('')
  const [manageMode, setManageMode] = useState(false)
  const [checkedIds, setCheckedIds] = useState<string[]>([])
  const [customFolders, setCustomFolders] = useState<string[]>([])
  const [gridDensity, setGridDensity] = useState<GridDensity>(() => {
    try {
      const raw = localStorage.getItem(GRID_DENSITY_KEY)
      if (raw === 'small' || raw === 'medium' || raw === 'large') return raw
    } catch {
      // ignore storage error
    }
    return 'medium'
  })
  const updateGridDensity = (next: GridDensity) => {
    setGridDensity(next)
    try {
      localStorage.setItem(GRID_DENSITY_KEY, next)
    } catch {
      // ignore storage error
    }
  }
  const [workspace, setWorkspace] = useState<CanvasWorkspace | null>(null)

  // 目录树折叠状态
  const [typeTreeOpen, setTypeTreeOpen] = useState(true)
  const [projectTreeOpen, setProjectTreeOpen] = useState(true)
  const [folderTreeOpen, setFolderTreeOpen] = useState(true)
  const [expandedProjects, setExpandedProjects] = useState<Set<string>>(() => new Set())
  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(() => new Set())

  // 筛选展开栏
  const [filterOpen, setFilterOpen] = useState(false)
  const [draftType, setDraftType] = useState<'all' | MediaKind>('all')
  const [draftOrientation, setDraftOrientation] = useState<'all' | Exclude<OrientationKind, 'unknown'>>('all')
  const [draftTone, setDraftTone] = useState('')
  const [draftStyle, setDraftStyle] = useState('')
  const [draftAllScopes, setDraftAllScopes] = useState(false)

  const [appliedType, setAppliedType] = useState<'all' | MediaKind>('all')
  const [appliedOrientation, setAppliedOrientation] = useState<'all' | Exclude<OrientationKind, 'unknown'>>('all')
  const [appliedTone, setAppliedTone] = useState('')
  const [appliedStyle, setAppliedStyle] = useState('')
  const [appliedAllScopes, setAppliedAllScopes] = useState(false)

  // 批量 AI 处理条
  const chatProviders = useMemo(
    () =>
      providers
        .filter(supportsChat)
        .map((p) => ({
          ...p,
          models:
            p.transport === 'http'
              ? p.models.filter((m) => !/^(?:[^/]+\/)?(?:gpt-image-|dall-e-|flux-)/i.test(m))
              : p.models,
        }))
        .filter((p) => p.transport !== 'http' || p.models.length > 0),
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

  // 扩展元数据、图片资产库、智能合集（localStorage 持久化）
  const [extraMeta, setExtraMeta] = useState<Record<string, AssetExtraMeta>>(() =>
    loadJsonStorage<Record<string, AssetExtraMeta>>(META_KEY, {}),
  )
  const [libraryIds, setLibraryIds] = useState<string[]>(() =>
    loadJsonStorage<string[]>(LIBRARY_IDS_KEY, []),
  )
  const [collections, setCollections] = useState<SmartCollection[]>(() =>
    loadJsonStorage<SmartCollection[]>(COLLECTIONS_KEY, []),
  )

  // 按路径导入
  const [showImport, setShowImport] = useState(false)
  const [pathInput, setPathInput] = useState('')
  const [nameInput, setNameInput] = useState('')
  const [folderInput, setFolderInput] = useState('')

  // 重命名 / 移动 / 标签编辑弹窗
  const [editing, setEditing] = useState<Asset | null>(null)
  const [editMode, setEditMode] = useState<'rename' | 'move' | 'tags'>('rename')
  const [editName, setEditName] = useState('')
  const [editFolder, setEditFolder] = useState('')
  const [editTagsText, setEditTagsText] = useState('')
  const [editToneText, setEditToneText] = useState('')
  const [editStyleText, setEditStyleText] = useState('')
  const [editError, setEditError] = useState('')
  const [savingEdit, setSavingEdit] = useState(false)

  // 大图预览灯箱（原生 <dialog closedby="any">）
  const [lightboxAsset, setLightboxAsset] = useState<Asset | null>(null)
  const [zoomed, setZoomed] = useState(false)
  const centerZoomedImage = useCallback((image: HTMLImageElement | null) => {
    image?.scrollIntoView({ block: 'center', inline: 'center' })
  }, [])
  const [detailPreviewState, setDetailPreviewState] = useState<{
    assetId: string
    preview: Awaited<ReturnType<typeof api.readAssetPreview>> | null
  } | null>(null)
  const [reverseBusy, setReverseBusy] = useState(false)
  const [reverseDraftState, setReverseDraftState] = useState<{ assetId: string; text: string } | null>(null)

  const editDialog = useRef<HTMLDialogElement>(null)
  const lightboxDialog = useRef<HTMLDialogElement>(null)
  const resultsBody = useRef<HTMLDivElement>(null)
  const lightDismiss = useDialogLightDismiss()
  const lightboxDismiss = useDialogLightDismiss()

  const workspaceRequest = useRef(0)
  const refreshWorkspace = useCallback(() => {
    const request = ++workspaceRequest.current
    void api.getCanvasWorkspace().then(next => {
      if (request === workspaceRequest.current) setWorkspace(next)
    }).catch(() => {})
  }, [])

  useEffect(() => {
    void scanAssets()
    void api.listAssetFolders().then(setCustomFolders).catch(() => {})
    window.addEventListener('xiaomei:canvas-graph-saved', refreshWorkspace)
    refreshWorkspace()
    return () => window.removeEventListener('xiaomei:canvas-graph-saved', refreshWorkspace)
  }, [scanAssets, refreshWorkspace])

  const references = useMemo(() => buildCanvasWorkspaceIndex(workspace), [workspace])
  const workspaceIndex = useMemo(() => indexSliceProjects(references, assets), [references, assets])

  const activeAssets = useMemo(() => assets.filter((a) => a.deletedAt === null), [assets])
  const trashedAssets = useMemo(() => assets.filter((a) => a.deletedAt !== null), [assets])

  const bucket: AssetBucket = useMemo(() => {
    if (bucketOverride) return bucketOverride
    if (activeAssets.length === 0 || activeAssets.some((a) => classifyAssetBucket(a) === 'uploaded')) {
      return 'uploaded'
    }
    return activeAssets.some((a) => classifyAssetBucket(a) === 'generated') ? 'generated' : 'local'
  }, [bucketOverride, activeAssets])

  const bucketAssets = useMemo(
    () => activeAssets.filter((a) => classifyAssetBucket(a) === bucket),
    [activeAssets, bucket],
  )

  const bucketCounts = useMemo(() => {
    const counts = { image: 0, video: 0, audio: 0, favorites: 0, library: 0 }
    const libSet = new Set(libraryIds)
    for (const a of bucketAssets) {
      const k = detectMediaKind(a.path || a.name)
      counts[k] += 1
      if (a.favorite) counts.favorites += 1
      if (libSet.has(a.id)) counts.library += 1
    }
    return counts
  }, [bucketAssets, libraryIds])

  // 项目统计（当前分区内属于各项目的素材数）
  const projectMetrics = useMemo(() => {
    const bucketPathSet = new Map<string, number>()
    for (const a of bucketAssets) {
      const norm = normalizeFsPath(a.path)
      bucketPathSet.set(norm, (bucketPathSet.get(norm) ?? 0) + 1)
    }
    const items = workspaceIndex.projects.map((proj) => {
      let total = 0
      const canvasCounts = proj.canvases.map((c) => {
        let count = 0
        for (const p of c.paths) {
          count += bucketPathSet.get(p) ?? 0
        }
        return { ...c, count }
      })
      for (const p of proj.paths) {
        total += bucketPathSet.get(p) ?? 0
      }
      return { ...proj, count: total, canvases: canvasCounts }
    })
    let unassignedCount = 0
    for (const a of bucketAssets) {
      if (!workspaceIndex.allReferencedPaths.has(normalizeFsPath(a.path))) {
        unassignedCount += 1
      }
    }
    return { items, unassignedCount }
  }, [bucketAssets, workspaceIndex])

  // 文件夹树（仅当前分区，避免长路径脏数据）
  const folderTree = useMemo(() => {
    const counts = new Map<string, number>()
    for (const f of customFolders) {
      const trimmed = f.trim()
      if (!trimmed) continue
      const bucketHit = classifyAssetBucket({ folder: trimmed, path: '' }) === bucket
      if (bucketHit || (!trimmed.includes('上传') && !trimmed.includes('生成') && !trimmed.includes('本地') && bucket === 'local')) {
        counts.set(trimmed, 0)
      }
    }
    for (const a of bucketAssets) {
      if (a.folder.trim()) {
        counts.set(a.folder.trim(), (counts.get(a.folder.trim()) ?? 0) + 1)
      }
    }
    return buildFolderTree(counts, bucket)
  }, [bucketAssets, customFolders, bucket])

  // 所有已记录的色调和风格标签，供筛选下拉使用
  const availableTones = useMemo(() => {
    const set = new Set<string>()
    for (const m of Object.values(extraMeta)) {
      if (m.tone?.trim()) set.add(m.tone.trim())
    }
    return [...set]
  }, [extraMeta])

  const availableStyles = useMemo(() => {
    const set = new Set<string>()
    for (const m of Object.values(extraMeta)) {
      if (m.style?.trim()) set.add(m.style.trim())
    }
    return [...set]
  }, [extraMeta])

  const visible = useMemo(() => {
    if (navScope.kind === 'trash') {
      const q = query.trim().toLowerCase()
      return trashedAssets.filter(
        (a) => !q || a.name.toLowerCase().includes(q) || a.folder.toLowerCase().includes(q),
      )
    }

    const baseSource = appliedAllScopes ? activeAssets : bucketAssets
    const q = query.trim().toLowerCase()
    const libSet = new Set(libraryIds)

    return baseSource.filter((a) => {
      const mediaKind = detectMediaKind(a.path || a.name)
      const normPath = normalizeFsPath(a.path)

      if (!appliedAllScopes) {
        if (navScope.kind === 'favorites' && !a.favorite) return false
        if (navScope.kind === 'library' && !libSet.has(a.id)) return false
        if (navScope.kind === 'type' && mediaKind !== navScope.mediaKind) return false
        if (navScope.kind === 'unassigned' && workspaceIndex.allReferencedPaths.has(normPath)) {
          return false
        }
        if (navScope.kind === 'project') {
          const proj = workspaceIndex.projects.find((p) => p.id === navScope.projectId)
          if (!proj) return false
          if (navScope.canvasId) {
            const c = proj.canvases.find((item) => item.id === navScope.canvasId)
            if (!c || !c.paths.has(normPath)) return false
          } else if (!proj.paths.has(normPath)) {
            return false
          }
        }
        if (navScope.kind === 'folder') {
          const rel = stripBucketFolderPrefix(a.folder, bucket)
          const matchExact = rel === navScope.folderKey || a.folder === navScope.folderFull
          const matchChild = rel.startsWith(`${navScope.folderKey}\\`)
          if (!matchExact && !matchChild) return false
        }
      }

      if (appliedType !== 'all' && mediaKind !== appliedType) return false
      if (appliedOrientation !== 'all' && detectOrientation(a.width, a.height) !== appliedOrientation) {
        return false
      }
      const meta = extraMeta[a.id]
      if (appliedTone && meta?.tone !== appliedTone) return false
      if (appliedStyle && meta?.style !== appliedStyle) return false

      if (!q) return true
      return (
        a.name.toLowerCase().includes(q)
        || a.folder.toLowerCase().includes(q)
        || a.path.toLowerCase().includes(q)
        || (meta?.tags ?? []).some((t) => t.toLowerCase().includes(q))
      )
    })
  }, [
    navScope,
    query,
    trashedAssets,
    appliedAllScopes,
    activeAssets,
    bucketAssets,
    libraryIds,
    workspaceIndex,
    bucket,
    appliedType,
    appliedOrientation,
    appliedTone,
    appliedStyle,
    extraMeta,
  ])

  const totalPages = Math.max(1, Math.ceil(visible.length / ASSETS_PER_PAGE))
  const currentPage = Math.min(page, totalPages)
  const pageAssets = useMemo(() => {
    const start = (currentPage - 1) * ASSETS_PER_PAGE
    return visible.slice(start, start + ASSETS_PER_PAGE)
  }, [currentPage, visible])

  // 默认自动选中当前页第一条素材，右侧详情栏始终丰满不空洞
  const selected = useMemo(
    () => visible.find((a) => a.id === selectedId) ?? pageAssets[0] ?? null,
    [visible, selectedId, pageAssets],
  )

  useEffect(() => {
    resultsBody.current?.scrollTo(0, 0)
  }, [currentPage, navScope, query, bucket, appliedType, appliedOrientation, appliedTone, appliedStyle])

  // 读取右侧详情高清预览图（派生 loading，避免在 effect 内同步 setState）
  const detailPreview =
    selected && detailPreviewState?.assetId === selected.id ? detailPreviewState.preview : null
  const lightboxUrl = lightboxAsset && lightboxAsset.id === selected?.id ? detailPreview?.dataUrl : null
  const detailPreviewLoading = Boolean(
    selected
      && detectMediaKind(selected.path || selected.name) === 'image'
      && detailPreviewState?.assetId !== selected.id,
  )
  const reverseDraft =
    selected && reverseDraftState?.assetId === selected.id
      ? reverseDraftState.text
      : (selected ? (extraMeta[selected.id]?.reversePrompt ?? '') : '')

  useEffect(() => {
    if (!selected || detectMediaKind(selected.path || selected.name) !== 'image') return
    let cancelled = false
    const targetId = selected.id
    void api
      .readAssetPreview(targetId, false)
      .then((res) => {
        if (!cancelled) setDetailPreviewState({ assetId: targetId, preview: res })
      })
      .catch(() => {
        if (!cancelled) setDetailPreviewState({ assetId: targetId, preview: null })
      })
    return () => {
      cancelled = true
    }
  }, [selected])

  // 控制大图灯箱原生 <dialog> 打开关闭
  useEffect(() => {
    const dlg = lightboxDialog.current
    if (!dlg) return
    if (lightboxAsset && !dlg.open) dlg.showModal()
    if (!lightboxAsset && dlg.open) dlg.close()
  }, [lightboxAsset])

  const updateMetaForAsset = useCallback((assetId: string, patch: Partial<AssetExtraMeta>) => {
    setExtraMeta((curr) => {
      const next = { ...curr, [assetId]: { ...curr[assetId], ...patch } }
      saveJsonStorage(META_KEY, next)
      return next
    })
  }, [])

  const pathToProjectLabel = useCallback(
    (asset: Asset) => {
      const links = workspaceIndex.pathToCanvases.get(normalizeFsPath(asset.path))
      if (links && links.length > 0) return links[0].folderTitle
      const inferred = workspaceIndex.inferred.get(normalizeFsPath(asset.path))
      if (inferred) return inferred.title
      const rel = stripBucketFolderPrefix(asset.folder, bucket)
      return rel || (bucket === 'local' ? '根目录' : BUCKET_META[bucket].label)
    },
    [workspaceIndex, bucket],
  )

  function switchBucket(next: AssetBucket) {
    setBucketOverride(next)
    setNavScope({ kind: 'all' })
    setPage(1)
    setCheckedIds([])
  }

  function applyFilterPanel() {
    setAppliedType(draftType)
    setAppliedOrientation(draftOrientation)
    setAppliedTone(draftTone)
    setAppliedStyle(draftStyle)
    setAppliedAllScopes(draftAllScopes)
    setPage(1)
  }

  function resetFilterPanel() {
    setDraftType('all')
    setDraftOrientation('all')
    setDraftTone('')
    setDraftStyle('')
    setDraftAllScopes(false)
    setAppliedType('all')
    setAppliedOrientation('all')
    setAppliedTone('')
    setAppliedStyle('')
    setAppliedAllScopes(false)
    setPage(1)
  }

  function saveCurrentCollection() {
    const defaultName =
      query.trim()
      || (navScope.kind === 'folder' ? navScope.folderKey : '')
      || BUCKET_META[bucket].label
    const label = window.prompt('为当前筛选合集命名', defaultName)
    if (!label?.trim()) return
    const next: SmartCollection = {
      id: `${Date.now()}`,
      name: label.trim(),
      bucket,
      mediaKind: appliedType,
      orientation: appliedOrientation,
      tone: appliedTone,
      style: appliedStyle,
      folder: navScope.kind === 'folder' ? navScope.folderFull : null,
      projectId: navScope.kind === 'project' ? navScope.projectId : null,
      canvasId: navScope.kind === 'project' ? (navScope.canvasId ?? null) : null,
      query,
      favoritesOnly: navScope.kind === 'favorites',
      libraryOnly: navScope.kind === 'library',
      allScopes: appliedAllScopes,
    }
    const updated = [next, ...collections]
    setCollections(updated)
    saveJsonStorage(COLLECTIONS_KEY, updated)
    pushToast({ title: '已保存智能合集', body: next.name, tone: 'success' })
  }

  function applyCollection(col: SmartCollection) {
    setBucketOverride(col.bucket)
    setQuery(col.query)
    setDraftType(col.mediaKind)
    setAppliedType(col.mediaKind)
    setDraftOrientation(col.orientation)
    setAppliedOrientation(col.orientation)
    setDraftTone(col.tone)
    setAppliedTone(col.tone)
    setDraftStyle(col.style)
    setAppliedStyle(col.style)
    setDraftAllScopes(col.allScopes)
    setAppliedAllScopes(col.allScopes)
    if (col.favoritesOnly) setNavScope({ kind: 'favorites' })
    else if (col.libraryOnly) setNavScope({ kind: 'library' })
    else if (col.projectId) setNavScope({ kind: 'project', projectId: col.projectId, canvasId: col.canvasId ?? undefined })
    else if (col.folder) setNavScope({ kind: 'folder', folderKey: stripBucketFolderPrefix(col.folder, col.bucket), folderFull: col.folder })
    else setNavScope({ kind: 'all' })
    setPage(1)
  }

  async function createAssetFolder() {
    const name = window.prompt(`在「${BUCKET_META[bucket].label}」下输入新文件夹名称`)
    if (!name?.trim()) return
    const full = `${BUCKET_META[bucket].label}\\${name.trim().replace(/^\\+|\\+$/g, '')}`
    await api.saveAssetFolder(full).catch(() => {})
    setCustomFolders((curr) => [...new Set([...curr, full])])
    pushToast({ title: '已新建文件夹', body: name.trim(), tone: 'success' })
  }

  async function renameCurrentFolder() {
    if (navScope.kind !== 'folder') return
    const nextLabel = window.prompt('重命名当前文件夹', navScope.folderKey)
    if (!nextLabel?.trim() || nextLabel.trim() === navScope.folderKey) return
    const nextFull = `${BUCKET_META[bucket].label}\\${nextLabel.trim().replace(/^\\+|\\+$/g, '')}`
    await api.saveAssetFolder(nextFull, navScope.folderFull).catch(() => {})
    setCustomFolders((curr) => curr.map((item) => (item === navScope.folderFull ? nextFull : item)))
    setNavScope({ kind: 'folder', folderKey: nextLabel.trim(), folderFull: nextFull })
    pushToast({ title: '已重命名文件夹', body: nextLabel.trim(), tone: 'success' })
  }

  async function deleteCurrentFolder() {
    if (navScope.kind !== 'folder') return
    const targetAssets = bucketAssets.filter((a) => {
      const rel = stripBucketFolderPrefix(a.folder, bucket)
      return rel === navScope.folderKey || rel.startsWith(`${navScope.folderKey}\\`)
    })
    if (!window.confirm(`将文件夹「${navScope.folderKey}」内的 ${targetAssets.length} 项素材移入回收站吗？`)) return
    for (const a of targetAssets) {
      await trashAsset(a.id)
    }
    setCustomFolders((curr) => curr.filter((item) => item !== navScope.folderFull))
    setNavScope({ kind: 'all' })
  }

  async function uploadFiles() {
    const paths = await pickImageFiles(true)
    if (!paths.length) return
    const targetFolder =
      navScope.kind === 'folder'
        ? navScope.folderFull
        : BUCKET_META[bucket].label
    let lastImported: Asset | null = null
    for (const p of paths) {
      const imported = await importAsset({ path: p, folder: targetFolder })
      if (imported) lastImported = imported
    }
    if (lastImported) {
      setPage(1)
      setSelectedId(lastImported.id)
      pushToast({ title: '上传完成', body: `已导入 ${paths.length} 个文件到「${BUCKET_META[bucket].label}」`, tone: 'success' })
    }
  }

  async function handleImportByPath(e: React.FormEvent) {
    e.preventDefault()
    const folder = folderInput.trim() || BUCKET_META[bucket].label
    const ok = await importAsset({
      path: pathInput,
      name: nameInput.trim() || undefined,
      folder,
    })
    if (ok) {
      setPathInput('')
      setNameInput('')
      setShowImport(false)
      setSelectedId(ok.id)
    }
  }

  function openEditDialog(asset: Asset, mode: 'rename' | 'move' | 'tags') {
    const meta = extraMeta[asset.id]
    setEditing(asset)
    setEditMode(mode)
    setEditName(asset.name)
    setEditFolder(asset.folder)
    setEditTagsText((meta?.tags ?? []).join('、'))
    setEditToneText(meta?.tone ?? '')
    setEditStyleText(meta?.style ?? '')
    setEditError('')
    editDialog.current?.showModal()
  }

  async function handleSaveEdit(e: React.FormEvent) {
    e.preventDefault()
    if (!editing || savingEdit) return
    if (editMode === 'tags') {
      const tags = editTagsText
        .split(/[\n,，、\s]+/)
        .map((s) => s.trim())
        .filter(Boolean)
      updateMetaForAsset(editing.id, {
        tags,
        tone: editToneText.trim(),
        style: editStyleText.trim(),
      })
      editDialog.current?.close()
      pushToast({ title: '已更新分类与标签', body: editing.name, tone: 'success' })
      return
    }
    setSavingEdit(true)
    setEditError('')
    const ok = await updateAsset(editing.id, {
      name: editName.trim() || editing.name,
      folder: editFolder.trim(),
      favorite: editing.favorite,
    })
    setSavingEdit(false)
    if (ok) {
      editDialog.current?.close()
    } else {
      setEditError(useWorkbench.getState().bannerError || '保存失败，请重试。')
      clearError()
    }
  }

  async function toggleFavorite(asset: Asset) {
    await updateAsset(asset.id, {
      name: asset.name,
      folder: asset.folder,
      favorite: !asset.favorite,
    })
  }

  function addAssetsToImageLibrary(ids: string[]) {
    if (!ids.length) return
    const next = [...new Set([...libraryIds, ...ids])]
    setLibraryIds(next)
    saveJsonStorage(LIBRARY_IDS_KEY, next)
    pushToast({ title: '已加入图片资产库', body: `共 ${ids.length} 项素材`, tone: 'success' })
  }

  async function copySelectedToCanvas(targetAssets: Asset[]) {
    const imagePaths = targetAssets.filter((a) => detectMediaKind(a.path) === 'image').map((a) => a.path)
    if (!imagePaths.length) {
      pushToast({ title: '没有可发送的图片', body: '请至少选择 1 张图片素材', tone: 'error' })
      return
    }
    const created = await api
      .createCanvas({
        title: `素材画布 · ${new Date().toLocaleTimeString('zh-CN', { hour12: false })}`,
        graphJson: JSON.stringify({
          nodes: imagePaths.map((path, idx) => ({
            id: crypto.randomUUID(),
            type: 'uploadNode',
            position: { x: 80 + (idx % 3) * 340, y: 80 + Math.floor(idx / 3) * 340 },
            data: { path, label: path.split(/[\\/]/).pop() ?? '素材' },
          })),
          edges: [],
        }),
      })
      .catch(() => null)
    if (created) {
      useWorkbench.setState({ requestedCanvas: created, tab: 'canvas' })
      pushToast({ title: '已复制到画布', body: `已在画布中打开 ${imagePaths.length} 张素材`, tone: 'success' })
    }
  }

  async function bulkMoveSelected() {
    if (!checkedIds.length) return
    const target = window.prompt('输入目标文件夹名称', `${BUCKET_META[bucket].label}\\新分类`)
    if (!target?.trim()) return
    for (const id of checkedIds) {
      const a = assets.find((item) => item.id === id)
      if (a) {
        await updateAsset(a.id, { name: a.name, folder: target.trim(), favorite: a.favorite })
      }
    }
    setCheckedIds([])
    pushToast({ title: '已移动所选素材', body: `共移动 ${checkedIds.length} 项到「${target.trim()}」`, tone: 'success' })
  }

  async function bulkTrashSelected() {
    if (!checkedIds.length) return
    if (!window.confirm(`确定将选中的 ${checkedIds.length} 项素材移入回收站吗？`)) return
    for (const id of checkedIds) {
      await trashAsset(id)
    }
    setCheckedIds([])
    setManageMode(false)
  }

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

  function openAssetLightbox(asset: Asset) {
    if (detectMediaKind(asset.path || asset.name) !== 'image') return
    setSelectedId(asset.id)
    setZoomed(false)
    setLightboxAsset(asset)
  }

  const checkedAssets = useMemo(
    () => visible.filter((a) => checkedIds.includes(a.id)),
    [visible, checkedIds],
  )
  const checkedImageCount = useMemo(
    () => checkedAssets.filter((a) => detectMediaKind(a.path || a.name) === 'image').length,
    [checkedAssets],
  )

  const currentHeadingTitle = (() => {
    if (navScope.kind === 'trash') return '回收站'
    if (navScope.kind === 'favorites') return '我的收藏'
    if (navScope.kind === 'library') return '图片资产库'
    if (navScope.kind === 'unassigned') return '未归属项目'
    if (navScope.kind === 'type') return mediaKindLabel(navScope.mediaKind)
    if (navScope.kind === 'folder') return navScope.folderKey
    if (navScope.kind === 'project') {
      const proj = workspaceIndex.projects.find((p) => p.id === navScope.projectId)
      if (!proj) return BUCKET_META[bucket].allLabel
      if (navScope.canvasId) {
        const c = proj.canvases.find((item) => item.id === navScope.canvasId)
        return c ? `${proj.title} · ${c.title}` : proj.title
      }
      return proj.title
    }
    return bucket === 'generated' ? '生成素材' : BUCKET_META[bucket].allLabel
  })()

  const selectedLinks = selected
    ? (workspaceIndex.pathToCanvases.get(normalizeFsPath(selected.path)) ?? [])
    : []
  const selectedMeta = selected ? extraMeta[selected.id] : undefined
  const selectedKind = selected ? detectMediaKind(selected.path || selected.name) : 'image'
  const scanning = assetScan.state === 'scanning'
  const bucketMeta = BUCKET_META[bucket]

  const sectionTabs = (
      <div className="am-sub-bucket-bar" role="tablist" aria-label="素材分区">
        <span className="am-sub-bucket-prefix">
          <IconSlidersMini />
          <span>资产管理</span>
        </span>
        {(
          [
            ['uploaded', '上传素材', <IconUpload key="u" size={14} />],
            ['generated', '生成素材', <IconSparkle key="g" size={14} />],
            ['local', '本地素材', <IconFolder key="l" size={14} />],
          ] as const
        ).map(([key, label, icon]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={!showMediaGallery && bucket === key}
            className={`am-sub-bucket-btn ${!showMediaGallery && bucket === key ? 'active' : ''}`}
            onClick={() => {
              setShowMediaGallery(false)
              switchBucket(key)
            }}
          >
            {icon}
            <span>{label}</span>
          </button>
        ))}
        <button
          id="am-cloud-gallery-tab"
          type="button"
          role="tab"
          aria-selected={showMediaGallery}
          aria-controls={showMediaGallery ? 'am-cloud-gallery-panel' : undefined}
          className={`am-sub-bucket-btn ${showMediaGallery ? 'active' : ''}`}
          onClick={() => setShowMediaGallery(true)}
        >
          <IconLink size={14} />
          <span>图床素材</span>
        </button>
      </div>
  )

  if (showMediaGallery) {
    return <div className="am-module-root">{sectionTabs}<MediaStorageGallery /></div>
  }

  return (
    <div className="am-module-root">
      {sectionTabs}
      {/* 三栏主工作区 */}
      <div className="am-three-col">
        {/* 左栏：目录树 */}
        <aside className="card am-sidebar" aria-labelledby="am-sidebar-heading">
          <div className="am-sidebar-top">
            <div>
              <h2 id="am-sidebar-heading">{bucketMeta.label}</h2>
              <small>资产管理 / {bucketMeta.label}</small>
            </div>
            {bucket === 'local' && (
              <div className="am-sidebar-folder-ops">
                <button type="button" className="am-icon-sq-btn" title="新建文件夹" onClick={() => void createAssetFolder()}>
                  <IconFolderAdd size={13} />
                </button>
                <button
                  type="button"
                  className="am-icon-sq-btn"
                  title="重命名当前文件夹"
                  disabled={navScope.kind !== 'folder'}
                  onClick={() => void renameCurrentFolder()}
                >
                  <IconEdit size={13} />
                </button>
                <button
                  type="button"
                  className="am-icon-sq-btn"
                  title="将当前文件夹移入回收站"
                  disabled={navScope.kind !== 'folder'}
                  onClick={() => void deleteCurrentFolder()}
                >
                  <IconTrash size={13} />
                </button>
              </div>
            )}
          </div>

          <div className="am-sidebar-scroll">
            {/* 快捷入口 */}
            <div className="am-tree-section">
              <button
                type="button"
                className={`am-tree-pill-row ${navScope.kind === 'favorites' ? 'is-active' : ''}`}
                onClick={() => {
                  setNavScope({ kind: 'favorites' })
                  setPage(1)
                }}
              >
                <span className="am-tree-row-left">
                  <IconStar size={14} filled={navScope.kind === 'favorites'} />
                  <span>我的收藏</span>
                </span>
                <span className={`am-tree-badge ${navScope.kind === 'favorites' ? 'is-active' : ''}`}>
                  {bucketCounts.favorites}
                </span>
              </button>

              {bucket === 'uploaded' && (
                <button
                  type="button"
                  className={`am-tree-pill-row ${navScope.kind === 'library' ? 'is-active' : ''}`}
                  onClick={() => {
                    setNavScope({ kind: 'library' })
                    setPage(1)
                  }}
                >
                  <span className="am-tree-row-left">
                    <IconLibrary size={14} />
                    <span>图片资产库</span>
                  </span>
                  {bucketCounts.library > 0 && (
                    <span className={`am-tree-badge ${navScope.kind === 'library' ? 'is-active' : ''}`}>
                      {bucketCounts.library}
                    </span>
                  )}
                </button>
              )}
            </div>

            {/* 按类型 */}
            <div className="am-tree-section">
              <button
                type="button"
                className="am-tree-section-head"
                onClick={() => setTypeTreeOpen((v) => !v)}
              >
                <span>按类型</span>
                {typeTreeOpen ? <IconChevronDown size={13} /> : <IconChevronRight size={13} />}
              </button>

              {typeTreeOpen && (
                <div className="am-tree-group">
                  <button
                    type="button"
                    className={`am-tree-root-card ${navScope.kind === 'all' ? 'is-active' : ''}`}
                    onClick={() => {
                      setNavScope({ kind: 'all' })
                      setPage(1)
                    }}
                  >
                    <span className="am-tree-row-left">
                      <IconImage size={14} />
                      <span>{bucketMeta.allLabel}</span>
                    </span>
                    <span className={`am-tree-badge ${navScope.kind === 'all' ? 'is-active' : ''}`}>
                      {bucketAssets.length}
                    </span>
                  </button>

                  {(
                    [
                      ['image', '图片', bucketCounts.image, <IconImage key="i" size={13} />],
                      ['video', '视频', bucketCounts.video, <IconFilm key="v" size={13} />],
                      ['audio', '音频', bucketCounts.audio, <IconMusic key="a" size={13} />],
                    ] as const
                  ).map(([kind, label, count, icon]) => {
                    const active = navScope.kind === 'type' && navScope.mediaKind === kind
                    return (
                      <button
                        key={kind}
                        type="button"
                        className={`am-tree-sub-row ${active ? 'is-active' : ''}`}
                        onClick={() => {
                          setNavScope({ kind: 'type', mediaKind: kind })
                          setPage(1)
                        }}
                      >
                        <span className="am-tree-row-left">
                          {icon}
                          <span>{label}</span>
                        </span>
                        <span className={`am-tree-badge ${active ? 'is-active' : ''}`}>{count}</span>
                      </button>
                    )
                  })}
                </div>
              )}
            </div>

            {/* 按项目 */}
            <div className="am-tree-section">
              <button
                type="button"
                className="am-tree-section-head"
                onClick={() => setProjectTreeOpen((v) => !v)}
              >
                <span>按项目</span>
                {projectTreeOpen ? <IconChevronDown size={13} /> : <IconChevronRight size={13} />}
              </button>

              {projectTreeOpen && (
                <div className="am-tree-group">
                  <button
                    type="button"
                    className={`am-tree-root-card ${navScope.kind === 'all' ? 'is-active' : ''}`}
                    onClick={() => {
                      setNavScope({ kind: 'all' })
                      setPage(1)
                    }}
                  >
                    <span className="am-tree-row-left">
                      <IconFolder size={14} />
                      <span>{bucketMeta.allLabel}</span>
                    </span>
                    <span className={`am-tree-badge ${navScope.kind === 'all' ? 'is-active' : ''}`}>
                      {bucketAssets.length}
                    </span>
                  </button>

                  {projectMetrics.items.map((proj) => {
                    const expanded = expandedProjects.has(proj.id)
                    const active = navScope.kind === 'project' && navScope.projectId === proj.id && !navScope.canvasId
                    return (
                      <div key={proj.id} className="am-tree-branch">
                        <div className={`am-tree-row ${active ? 'is-active' : ''}`}>
                          <button
                            type="button"
                            className="am-tree-caret"
                            aria-label={expanded ? `收起项目 ${proj.title}` : `展开项目 ${proj.title}`}
                            onClick={() =>
                              setExpandedProjects((curr) => {
                                const next = new Set(curr)
                                if (next.has(proj.id)) next.delete(proj.id)
                                else next.add(proj.id)
                                return next
                              })
                            }
                          >
                            {expanded ? <IconChevronDown size={12} /> : <IconChevronRight size={12} />}
                          </button>
                          <button
                            type="button"
                            className="am-tree-item-btn"
                            onClick={() => {
                              setNavScope({ kind: 'project', projectId: proj.id })
                              setPage(1)
                            }}
                          >
                            <IconFolder size={13} />
                            <span className="am-tree-label" title={proj.title}>{proj.title}</span>
                            <span className={`am-tree-badge ${active ? 'is-active' : ''}`}>{proj.count}</span>
                          </button>
                        </div>

                        {expanded && proj.canvases.length > 0 && (
                          <div className="am-tree-children">
                            {proj.canvases.slice(0, 40).map((c) => {
                              const cActive =
                                navScope.kind === 'project'
                                && navScope.projectId === proj.id
                                && navScope.canvasId === c.id
                              return (
                                <button
                                  key={c.id}
                                  type="button"
                                  className={`am-tree-canvas-row ${cActive ? 'is-active' : ''}`}
                                  onClick={() => {
                                    setNavScope({ kind: 'project', projectId: proj.id, canvasId: c.id })
                                    setPage(1)
                                  }}
                                >
                                  <span className="am-tree-dash" aria-hidden="true">—</span>
                                  <span className="am-tree-label" title={c.title}>{c.title}</span>
                                  <span className={`am-tree-badge ${cActive ? 'is-active' : ''}`}>{c.count}</span>
                                </button>
                              )
                            })}
                          </div>
                        )}
                      </div>
                    )
                  })}

                  <button
                    type="button"
                    className={`am-tree-sub-row ${navScope.kind === 'unassigned' ? 'is-active' : ''}`}
                    onClick={() => {
                      setNavScope({ kind: 'unassigned' })
                      setPage(1)
                    }}
                  >
                    <span className="am-tree-row-left">
                      <IconFolder size={13} />
                      <span>未归属项目</span>
                    </span>
                    <span className={`am-tree-badge ${navScope.kind === 'unassigned' ? 'is-active' : ''}`}>
                      {projectMetrics.unassignedCount}
                    </span>
                  </button>
                </div>
              )}
            </div>

            {/* 按文件夹（非生成素材显示层级折叠目录树与操作按钮） */}
            {bucket !== 'generated' && (
              <div className="am-tree-section">
                <div className="am-tree-section-head-row">
                  <button
                    type="button"
                    className="am-tree-section-head"
                    onClick={() => setFolderTreeOpen((v) => !v)}
                  >
                    <span>按文件夹</span>
                    {folderTreeOpen ? <IconChevronDown size={13} /> : <IconChevronRight size={13} />}
                  </button>
                  <div className="am-sidebar-folder-ops">
                    <button type="button" className="am-icon-sq-btn" title="新建文件夹" onClick={() => void createAssetFolder()}>
                      <IconFolderAdd size={12} />
                    </button>
                    <button
                      type="button"
                      className="am-icon-sq-btn"
                      title="重命名当前文件夹"
                      disabled={navScope.kind !== 'folder'}
                      onClick={() => void renameCurrentFolder()}
                    >
                      <IconEdit size={12} />
                    </button>
                    <button
                      type="button"
                      className="am-icon-sq-btn"
                      title="将当前文件夹移入回收站"
                      disabled={navScope.kind !== 'folder'}
                      onClick={() => void deleteCurrentFolder()}
                    >
                      <IconTrash size={12} />
                    </button>
                  </div>
                </div>

                {folderTreeOpen && (
                  <div className="am-tree-group">
                    {folderTree.length > 0 ? (
                      <FolderTreeBranch
                        nodes={folderTree}
                        depth={0}
                        selectedKey={navScope.kind === 'folder' ? navScope.folderKey : null}
                        expandedKeys={expandedFolders}
                        onToggleExpand={(key) =>
                          setExpandedFolders((curr) => {
                            const next = new Set(curr)
                            if (next.has(key)) next.delete(key)
                            else next.add(key)
                            return next
                          })
                        }
                        onSelect={(node) => {
                          setNavScope({ kind: 'folder', folderKey: node.key, folderFull: node.fullPath })
                          setPage(1)
                        }}
                      />
                    ) : (
                      <small className="am-tree-empty-hint">暂无子文件夹</small>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* 智能合集 */}
            <div className="am-tree-section">
              <div className="am-tree-section-title">智能合集</div>
              {collections.length > 0 ? (
                <div className="am-tree-group">
                  {collections.map((col) => (
                    <div key={col.id} className="am-collection-row">
                      <button type="button" className="am-tree-item-btn" onClick={() => applyCollection(col)}>
                        <IconBookmark size={12} />
                        <span className="am-tree-label">{col.name}</span>
                      </button>
                      <button
                        type="button"
                        className="am-icon-sq-btn"
                        aria-label={`删除合集 ${col.name}`}
                        onClick={() => {
                          const updated = collections.filter((c) => c.id !== col.id)
                          setCollections(updated)
                          saveJsonStorage(COLLECTIONS_KEY, updated)
                        }}
                      >
                        <IconX size={11} />
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="am-tree-empty-hint">
                  保存常用筛选，快速找图。素材归属来自画布引用或上传时的选择。
                </p>
              )}
            </div>
          </div>

          <button
            type="button"
            className={`am-trash-footer-btn ${navScope.kind === 'trash' ? 'is-active' : ''}`}
            onClick={() => {
              setNavScope({ kind: 'trash' })
              setPage(1)
            }}
          >
            <span className="am-tree-row-left">
              <IconTrash size={14} />
              <span>回收站</span>
            </span>
            <span className={`am-tree-badge ${navScope.kind === 'trash' ? 'is-active' : ''}`}>
              {trashedAssets.length}
            </span>
          </button>
        </aside>

        {/* 中栏：素材网格主区 */}
        <section className="card am-main-pane" aria-labelledby="am-main-heading">
          <header className="am-main-header">
            <div className="am-main-title-block">
              <h2 id="am-main-heading">{currentHeadingTitle}</h2>
              <small>
                资产管理 / {bucketMeta.label} · 共 {visible.length} 个文件
              </small>
            </div>

            <div className="am-main-controls">
              <label className="am-search-input-wrap">
                <IconSearch size={14} />
                <input
                  type="search"
                  aria-label="搜索素材"
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value)
                    setPage(1)
                  }}
                  placeholder={bucket === 'local' ? '搜索本地上传' : '搜索文件名或目录'}
                />
              </label>

              <button type="button" className="btn small dark-run" onClick={() => void uploadFiles()}>
                <IconUpload size={13} /> 上传文件
              </button>
              <button
                type="button"
                className="btn small"
                disabled={scanning}
                onClick={() => {
                  void scanAssets()
                  refreshWorkspace()
                }}
              >
                <IconRefresh size={13} /> {scanning ? '刷新中…' : '刷新'}
              </button>
              <button
                type="button"
                className={`btn small ${manageMode ? 'dark-run' : ''}`}
                onClick={() => {
                  setManageMode((v) => !v)
                  setCheckedIds([])
                }}
              >
                <IconTasks size={13} /> {manageMode ? '完成管理' : '批量管理'}
              </button>
            </div>
          </header>

          {/* 次行：筛选 + 视图密度 + 保存合集 / 按路径导入 */}
          <div className="am-sub-action-bar">
            <div className="row" style={{ gap: '0.45rem' }}>
              <button
                type="button"
                className={`btn small ${filterOpen ? 'is-active-outline' : ''}`}
                aria-expanded={filterOpen}
                onClick={() => setFilterOpen((v) => !v)}
              >
                <IconFilter size={13} /> 筛选
              </button>
              <div className="am-density-switch" role="group" aria-label="素材卡片大小">
                {(
                  [
                    ['small', '小', '紧凑小图（一屏更多素材）'],
                    ['medium', '中', '标准中图（推荐）'],
                    ['large', '大', '宽阔大图'],
                  ] as const
                ).map(([key, label, title]) => (
                  <button
                    key={key}
                    type="button"
                    title={title}
                    aria-pressed={gridDensity === key}
                    className={gridDensity === key ? 'is-active' : undefined}
                    onClick={() => updateGridDensity(key)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="row" style={{ gap: '0.45rem' }}>
              <button
                type="button"
                className="btn small"
                aria-expanded={showImport}
                onClick={() => setShowImport((v) => !v)}
              >
                按路径导入
              </button>
              <button type="button" className="btn small" onClick={saveCurrentCollection}>
                <IconBookmark size={13} /> 保存合集
              </button>
            </div>
          </div>

          {/* 展开筛选面板（4 列） */}
          {filterOpen && (
            <div className="am-filter-panel">
              <div className="am-filter-grid">
                <label className="am-filter-field">
                  <span>素材类型</span>
                  <select
                    value={draftType}
                    onChange={(e) => setDraftType(e.target.value as 'all' | MediaKind)}
                  >
                    <option value="all">全部类型</option>
                    <option value="image">图片</option>
                    <option value="video">视频</option>
                    <option value="audio">音频</option>
                  </select>
                </label>

                <label className="am-filter-field">
                  <span>画面方向</span>
                  <select
                    value={draftOrientation}
                    onChange={(e) =>
                      setDraftOrientation(e.target.value as 'all' | Exclude<OrientationKind, 'unknown'>)
                    }
                  >
                    <option value="all">全部方向</option>
                    <option value="landscape">横图</option>
                    <option value="portrait">竖图</option>
                    <option value="square">正方形</option>
                  </select>
                </label>

                <label className="am-filter-field">
                  <span>主色调</span>
                  <select
                    value={draftTone}
                    disabled={availableTones.length === 0}
                    onChange={(e) => setDraftTone(e.target.value)}
                  >
                    <option value="">{availableTones.length ? '全部主色调' : '暂无分类标签'}</option>
                    {availableTones.map((tone) => (
                      <option key={tone} value={tone}>{tone}</option>
                    ))}
                  </select>
                </label>

                <label className="am-filter-field">
                  <span>画面风格</span>
                  <select
                    value={draftStyle}
                    disabled={availableStyles.length === 0}
                    onChange={(e) => setDraftStyle(e.target.value)}
                  >
                    <option value="">{availableStyles.length ? '全部画面风格' : '暂无分类标签'}</option>
                    {availableStyles.map((style) => (
                      <option key={style} value={style}>{style}</option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="am-filter-footer">
                <label className="am-filter-check">
                  <input
                    type="checkbox"
                    checked={draftAllScopes}
                    onChange={(e) => setDraftAllScopes(e.target.checked)}
                  />
                  <span>全部项目与文件夹</span>
                </label>
                <div className="row" style={{ gap: '0.45rem' }}>
                  <button type="button" className="btn small" onClick={resetFilterPanel}>重置</button>
                  <button type="button" className="btn small dark-run" onClick={applyFilterPanel}>应用</button>
                </div>
              </div>
            </div>
          )}

          {/* 展开批量管理 + AI 处理双工具栏 */}
          {manageMode && (
            <div className="am-batch-panel">
              <div className="am-batch-row">
                <span className="am-batch-caption">
                  <strong>管理</strong> · 已选 {checkedIds.length} 个，其中 {checkedImageCount} 张图片
                </span>
                <div className="am-batch-actions">
                  <button
                    type="button"
                    className="btn small"
                    onClick={() => setCheckedIds(pageAssets.map((a) => a.id))}
                  >
                    <IconCheck size={12} /> 全选
                  </button>
                  <button
                    type="button"
                    className="btn small"
                    disabled={!checkedIds.length}
                    onClick={() => setCheckedIds([])}
                  >
                    清空
                  </button>
                  <button
                    type="button"
                    className="btn small"
                    disabled={!checkedAssets.length}
                    onClick={() => void api.saveCanvasFiles(checkedAssets.map((a) => a.path))}
                  >
                    <IconDownload size={12} /> 下载所选
                  </button>
                  <button
                    type="button"
                    className="btn small"
                    disabled={!checkedImageCount}
                    onClick={() => void copySelectedToCanvas(checkedAssets)}
                  >
                    复制到画布
                  </button>
                  <button
                    type="button"
                    className="btn small"
                    disabled={!checkedImageCount}
                    onClick={() => addAssetsToImageLibrary(checkedAssets.map((a) => a.id))}
                  >
                    加入图片资产库
                  </button>
                  <button
                    type="button"
                    className="btn small"
                    disabled={!checkedIds.length || navScope.kind === 'trash'}
                    onClick={() => void bulkMoveSelected()}
                  >
                    <IconFolderMove size={12} /> 移动
                  </button>
                  <button
                    type="button"
                    className="btn small danger"
                    disabled={!checkedIds.length || navScope.kind === 'trash'}
                    onClick={() => void bulkTrashSelected()}
                  >
                    <IconTrash size={12} /> 移入回收站
                  </button>
                </div>
              </div>

              <div className="am-batch-row am-batch-ai-row">
                <span className="am-batch-caption"><strong>AI 处理</strong></span>
                <select
                  aria-label="AI 平台"
                  value={activeAiProvider?.id ?? ''}
                  onChange={(e) => setAiProviderId(e.target.value)}
                >
                  {chatProviders.length === 0 ? (
                    <option value="">未配置平台</option>
                  ) : (
                    <ProviderSelectOptions providers={chatProviders} />
                  )}
                </select>
                <select
                  aria-label="AI 模型"
                  value={activeAiModel}
                  onChange={(e) => setAiModel(e.target.value)}
                >
                  {!activeAiProvider || activeAiProvider.models.length === 0 ? (
                    <option value="">无可用模型</option>
                  ) : (
                    activeAiProvider.models.map((m) => <option key={m} value={m}>{m}</option>)
                  )}
                </select>
                <input
                  value={aiPromptText}
                  onChange={(e) => setAiPromptText(e.target.value)}
                  placeholder="描述图片或分类要求"
                  style={{ flex: 1, minWidth: '8rem' }}
                />
                <button
                  type="button"
                  className="btn small"
                  disabled={aiBusy || !checkedImageCount}
                  onClick={() => void runSmartClassify(checkedAssets)}
                >
                  <IconSparkle size={12} /> 智能分类
                </button>
                <button
                  type="button"
                  className="btn small dark-run"
                  disabled={aiBusy || !checkedImageCount}
                  onClick={() => void runReversePrompt(checkedAssets, aiPromptText)}
                >
                  提示词反推
                </button>
                <button
                  type="button"
                  className="btn small"
                  disabled={aiBusy || !checkedImageCount}
                  onClick={() => void runBatchCutout(checkedAssets)}
                >
                  去背景
                </button>
              </div>
            </div>
          )}

          {/* 按路径导入折叠表单 */}
          {showImport && (
            <form onSubmit={(e) => void handleImportByPath(e)} className="am-import-bar">
              <input
                value={pathInput}
                onChange={(e) => setPathInput(e.target.value)}
                placeholder="输入本机文件完整路径，例如 D:\素材\图1.png"
                required
                style={{ flex: 2 }}
              />
              <input
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                placeholder="显示名称（可选）"
                style={{ flex: 1 }}
              />
              <input
                value={folderInput}
                onChange={(e) => setFolderInput(e.target.value)}
                placeholder={`所属文件夹（默认 ${bucketMeta.label}）`}
                style={{ flex: 1 }}
              />
              <button type="submit" className="btn small primary">导入</button>
            </form>
          )}

          {/* 扫描状态提示 */}
          {(assetScan.state === 'failed' || (assetScan.state === 'complete' && (assetScan.added > 0 || assetScan.skipped > 0))) && (
            <div role="status" className="muted asset-scan-status">
              {assetScan.state === 'failed'
                ? `${assetScan.message}。请检查目录后刷新。`
                : `新增 ${assetScan.added} 张图片${assetScan.skipped ? `，${assetScan.skipped} 项无法读取` : ''}`}
            </div>
          )}

          {/* 卡片网格滚动区 */}
          <div className="am-main-scroll" ref={resultsBody}>
            {visible.length === 0 && !scanning ? (
              <div className="am-empty-grid-wrap">
                {navScope.kind !== 'trash' && (
                  <button type="button" className="am-upload-slot-card is-solo" onClick={() => void uploadFiles()}>
                    <span className="am-upload-slot-media"><IconUpload size={26} /></span>
                    <span className="am-upload-slot-body">
                      <strong>{bucketMeta.uploadTitle}</strong>
                      <small>{bucketMeta.uploadHint}</small>
                    </span>
                  </button>
                )}
                <p className="muted">
                  {query.trim()
                    ? '未找到匹配的素材'
                    : navScope.kind === 'trash'
                      ? '回收站为空'
                      : navScope.kind === 'favorites'
                        ? '还没有收藏素材'
                        : '当前分类下暂无素材'}
                </p>
              </div>
            ) : (
              <AssetCardGrid
                key={pageAssets.map((a) => a.id).join(',')}
                assets={pageAssets}
                bucket={bucket}
                density={gridDensity}
                selectedId={selected?.id ?? ''}
                manageMode={manageMode}
                checkedIds={checkedIds}
                showUploadSlot={navScope.kind !== 'trash'}
                pathToProjectLabel={pathToProjectLabel}
                onUpload={() => void uploadFiles()}
                onSelect={(asset) => setSelectedId(asset.id)}
                onToggleCheck={(id) =>
                  setCheckedIds((curr) => (curr.includes(id) ? curr.filter((x) => x !== id) : [...curr, id]))
                }
                onToggleFavorite={(asset) => void toggleFavorite(asset)}
                onPreview={openAssetLightbox}
                onDownload={(asset) => void api.saveCanvasFiles([asset.path])}
                onMove={(asset) => openEditDialog(asset, 'move')}
              />
            )}
          </div>

          {/* 分页栏 */}
          {totalPages > 1 && (
            <nav className="am-pagination" aria-label="素材分页">
              <button
                type="button"
                className="btn small"
                disabled={currentPage === 1}
                onClick={() => setPage(currentPage - 1)}
              >
                上一页
              </button>
              <small>第 {currentPage} / {totalPages} 页 · 共 {visible.length} 项</small>
              <button
                type="button"
                className="btn small"
                disabled={currentPage === totalPages}
                onClick={() => setPage(currentPage + 1)}
              >
                下一页
              </button>
            </nav>
          )}
        </section>

        {/* 右栏：素材详情 / 素材预览 */}
        <aside className="card am-detail-pane" aria-labelledby="am-detail-heading">
          <header className="am-detail-header">
            <div>
              <h2 id="am-detail-heading">{bucketMeta.detailTitle}</h2>
              <small>{selected ? mediaKindLabel(selectedKind) : '未选择素材'}</small>
            </div>

            {selected && (
              <div className="am-detail-top-actions">
                {selected.deletedAt === null ? (
                  <>
                    <button
                      type="button"
                      className="am-icon-sq-btn"
                      title="重命名"
                      aria-label="重命名素材"
                      onClick={() => openEditDialog(selected, 'rename')}
                    >
                      <IconEdit size={13} />
                    </button>
                    <button
                      type="button"
                      className="am-icon-sq-btn"
                      title="移动到文件夹"
                      aria-label="移动到文件夹"
                      onClick={() => openEditDialog(selected, 'move')}
                    >
                      <IconFolderMove size={13} />
                    </button>
                    <button
                      type="button"
                      className="am-icon-sq-btn"
                      title="下载"
                      aria-label="下载素材"
                      onClick={() => void api.saveCanvasFiles([selected.path])}
                    >
                      <IconDownload size={13} />
                    </button>
                    <button
                      type="button"
                      className="am-icon-sq-btn is-danger"
                      title="移入回收站"
                      aria-label="移入回收站"
                      onClick={() => void trashAsset(selected.id)}
                    >
                      <IconTrash size={13} />
                    </button>
                  </>
                ) : (
                  <>
                    <button type="button" className="btn small" onClick={() => void restoreAsset(selected.id)}>
                      恢复
                    </button>
                    <button
                      type="button"
                      className="btn small danger"
                      onClick={() => {
                        if (window.confirm('永久移除这条素材索引？')) void purgeAsset(selected.id)
                      }}
                    >
                      移除
                    </button>
                  </>
                )}
              </div>
            )}
          </header>

          {selected ? (
            <div className="am-detail-scroll">
              {/* 大图预览框 */}
              <div className="am-detail-preview-box">
                {selectedKind === 'image' ? (
                  detailPreview?.dataUrl ? (
                    <>
                      <img src={detailPreview.dataUrl} alt={selected.name} title="双击放大预览"
                        onDoubleClick={() => openAssetLightbox(selected)} />
                      <button
                        type="button"
                        className="am-detail-zoom-btn"
                        title="点击放大预览"
                        aria-label="点击放大预览"
                        onClick={() => openAssetLightbox(selected)}
                      >
                        <IconImageTool tool="expand" size={14} />
                      </button>
                    </>
                  ) : (
                    <small className="muted">{detailPreviewLoading ? '正在加载预览…' : '无法预览此图片'}</small>
                  )
                ) : selectedKind === 'video' ? (
                  <div className="am-media-placeholder is-video">
                    <span className="am-video-play-circle">▶</span>
                    <small>视频文件</small>
                  </div>
                ) : (
                  <div className="am-media-placeholder is-audio">
                    <IconMusic size={28} />
                    <small>音频文件</small>
                  </div>
                )}
              </div>

              {/* 文件名框 + 快捷操作 */}
              <div className="am-detail-name-box" title={selected.name}>
                <span>{selected.name}</span>
                {selected.deletedAt === null && (
                  <button
                    type="button"
                    className={`star-btn ${selected.favorite ? 'active' : ''}`}
                    title={selected.favorite ? '取消收藏' : '收藏'}
                    aria-label={selected.favorite ? '取消收藏' : '收藏'}
                    onClick={() => void toggleFavorite(selected)}
                  >
                    <IconStar size={14} filled={Boolean(selected.favorite)} />
                  </button>
                )}
              </div>

              {/* 2×2 独立描边属性卡片 */}
              <div className="am-meta-grid-2x2">
                <div className="am-meta-cell">
                  <small>类型</small>
                  <strong>{mediaKindLabel(selectedKind)}</strong>
                </div>
                <div className="am-meta-cell">
                  <small>大小</small>
                  <strong>{formatSize(selected.size)}</strong>
                </div>
                <div className="am-meta-cell">
                  <small>修改时间</small>
                  <strong>{formatDateTime(selected.updatedAt || selected.importedAt)}</strong>
                </div>
                <div className="am-meta-cell">
                  <small>文件夹</small>
                  <strong title={selected.folder || '根目录'}>
                    {stripBucketFolderPrefix(selected.folder, bucket) || '根目录'}
                  </strong>
                </div>
              </div>

              {/* 完整路径等宽信息框 */}
              <div className="am-meta-path-box" title={selected.path}>
                <span className="mono">{selected.path}</span>
                <div className="am-meta-path-actions">
                  {(detailPreview?.width ?? selected.width) && (detailPreview?.height ?? selected.height) ? (
                    <small className="muted">
                      {detailPreview?.width ?? selected.width} × {detailPreview?.height ?? selected.height} px
                    </small>
                  ) : (
                    <small className="muted">本地索引</small>
                  )}
                  <button
                    type="button"
                    className="am-inline-link-btn"
                    onClick={() => {
                      const parent = selected.path.replace(/[\\/][^\\/]+$/, '')
                      if (parent) void api.openFolder(parent)
                    }}
                  >
                    打开位置
                  </button>
                </div>
              </div>

              {/* 设为参考图快捷按钮 */}
              {selected.deletedAt === null && selectedKind === 'image' && (
                <button
                  type="button"
                  className="btn small am-detail-ref-btn"
                  onClick={() => attachAssetAsReference(selected)}
                >
                  设为图生图参考
                </button>
              )}

              {/* 分类与标签卡片 */}
              <div className="am-detail-section-card">
                <div className="row between">
                  <strong>分类与标签</strong>
                  <button
                    type="button"
                    className="btn small"
                    onClick={() => openEditDialog(selected, 'tags')}
                  >
                    编辑
                  </button>
                </div>
                {selectedMeta?.tone || selectedMeta?.style || (selectedMeta?.tags && selectedMeta.tags.length > 0) ? (
                  <div className="am-tag-chips">
                    {selectedMeta.tone && <span className="chip">色调：{selectedMeta.tone}</span>}
                    {selectedMeta.style && <span className="chip">风格：{selectedMeta.style}</span>}
                    {(selectedMeta.tags ?? []).map((t) => (
                      <span key={t} className="chip">{t}</span>
                    ))}
                  </div>
                ) : (
                  <p className="am-detail-hint">暂无分类，可手动填写或使用智能分类。</p>
                )}
              </div>

              {/* 反推提示词卡片 */}
              {selectedKind === 'image' && (
                <div className="am-detail-section-card">
                  <div className="row between">
                    <strong>反推提示词</strong>
                    <div className="row" style={{ gap: '0.3rem' }}>
                      <button
                        type="button"
                        className="btn small"
                        disabled={reverseBusy}
                        onClick={() => void runReversePrompt([selected])}
                      >
                        {reverseBusy ? '反推中…' : '反推'}
                      </button>
                      <button
                        type="button"
                        className="btn small"
                        disabled={!reverseDraft.trim()}
                        onClick={() => {
                          void navigator.clipboard.writeText(reverseDraft.trim()).then(() => {
                            pushToast({ title: '已复制反推提示词', body: '', tone: 'success' })
                          })
                        }}
                      >
                        复制
                      </button>
                      <button
                        type="button"
                        className="btn small"
                        onClick={() => {
                          updateMetaForAsset(selected.id, { reversePrompt: reverseDraft.trim() })
                          pushToast({ title: '已保存反推提示词', body: selected.name, tone: 'success' })
                        }}
                      >
                        保存
                      </button>
                    </div>
                  </div>
                  <textarea
                    rows={3}
                    className="am-reverse-textarea"
                    value={reverseDraft}
                    onChange={(e) => setReverseDraftState({ assetId: selected.id, text: e.target.value })}
                    placeholder="点击“反推”自动识别画面提示词，或手动记录后保存。"
                  />
                </div>
              )}

              {/* 关联画布卡片 */}
              <div className="am-detail-section-card">
                <strong>关联画布</strong>
                {selectedLinks.length > 0 ? (
                  <div className="am-linked-canvases">
                    {selectedLinks.map((link) => (
                      <button
                        key={link.canvasId}
                        type="button"
                        className="am-linked-canvas-item"
                        onClick={() => useWorkbench.setState({ requestedCanvas: link.canvas, tab: 'canvas' })}
                      >
                        {link.folderTitle} · {link.canvasTitle}
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="am-detail-hint">暂未在画布节点中引用。</p>
                )}
              </div>
            </div>
          ) : (
            <div className="asset-detail-empty">
              <IconImage size={26} />
              <small>暂无可预览素材</small>
            </div>
          )}
        </aside>
      </div>

      {/* 重命名 / 移动 / 标签编辑弹窗（原生 <dialog closedby="any">） */}
      <dialog
        ref={editDialog}
        className="asset-edit-dialog"
        aria-labelledby="asset-edit-heading"
        {...({ closedby: savingEdit ? 'none' : 'any' } as Record<string, string>)}
        onCancel={(event) => {
          if (savingEdit) event.preventDefault()
        }}
        onClose={() => setEditing(null)}
        onPointerDown={lightDismiss.onPointerDown}
        onPointerUp={lightDismiss.onPointerUp}
      >
        <form onSubmit={(e) => void handleSaveEdit(e)} className="stack">
          <h2 id="asset-edit-heading">
            {editMode === 'rename' ? '重命名素材' : editMode === 'move' ? '移动到文件夹' : '编辑分类与标签'}
          </h2>

          {editMode === 'rename' && (
            <label className="field">
              素材名称
              <input
                value={editName}
                onChange={(event) => setEditName(event.target.value)}
                required
                autoFocus
              />
            </label>
          )}

          {(editMode === 'move' || editMode === 'rename') && (
            <label className="field">
              所属文件夹
              <input
                value={editFolder}
                onChange={(event) => setEditFolder(event.target.value)}
                placeholder={`例如：${bucketMeta.label}\\自定义目录`}
                autoFocus={editMode === 'move'}
              />
            </label>
          )}

          {editMode === 'tags' && (
            <>
              <div className="two-col">
                <label className="field">
                  主色调
                  <input
                    value={editToneText}
                    onChange={(e) => setEditToneText(e.target.value)}
                    placeholder="如：暖金、冷灰、莫兰迪"
                    autoFocus
                  />
                </label>
                <label className="field">
                  画面风格
                  <input
                    value={editStyleText}
                    onChange={(e) => setEditStyleText(e.target.value)}
                    placeholder="如：极简棚拍、国风、生活感"
                  />
                </label>
              </div>
              <label className="field">
                自定义标签（顿号或逗号分隔）
                <input
                  value={editTagsText}
                  onChange={(e) => setEditTagsText(e.target.value)}
                  placeholder="如：水晶相框、主图、节日礼盒"
                />
              </label>
            </>
          )}

          {editError && (
            <p className="error-line" role="alert">{editError}</p>
          )}

          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button
              type="button"
              className="btn"
              disabled={savingEdit}
              onClick={() => editDialog.current?.close()}
            >
              取消
            </button>
            <button type="submit" className="btn primary" disabled={savingEdit}>
              {savingEdit ? '正在保存…' : '保存'}
            </button>
          </div>
        </form>
      </dialog>

      {/* 素材大图预览灯箱（原生 <dialog closedby="any"> + 复制图片） */}
      <dialog
        ref={lightboxDialog}
        className="am-lightbox-dialog"
        aria-label={lightboxAsset ? `预览 ${lightboxAsset.name}` : '大图预览'}
        {...({ closedby: 'any' } as Record<string, string>)}
        onClose={() => setLightboxAsset(null)}
        onPointerDown={lightboxDismiss.onPointerDown}
        onPointerUp={lightboxDismiss.onPointerUp}
      >
        {lightboxAsset && (
          <div className="am-lightbox-stage am-asset-preview"
            onClick={(event) => {
              if (event.target === event.currentTarget) lightboxDialog.current?.close()
            }}>
            <div className="am-lightbox-top-actions">
              <button
                type="button"
                className="am-lightbox-copy-btn"
                disabled={!lightboxUrl}
                onClick={async () => {
                  if (!lightboxUrl) return
                  const ok = await copyImageDataUrlToClipboard(lightboxUrl)
                  pushToast({
                    title: ok ? '已复制图片到剪贴板' : '复制图片失败',
                    body: ok ? lightboxAsset.name : '当前环境不支持图片剪贴板写入',
                    tone: ok ? 'success' : 'error',
                  })
                }}
              >
                <IconImageTool tool="copy" size={14} /> 复制图片
              </button>
              <button
                type="button"
                className="am-lightbox-close-btn"
                aria-label="关闭预览"
                onClick={() => lightboxDialog.current?.close()}
              >
                <IconX size={16} />
              </button>
            </div>
            {lightboxUrl ? (
              <img
                src={lightboxUrl}
                alt={lightboxAsset.name}
                className={zoomed ? 'am-lightbox-img is-zoomed' : 'am-lightbox-img'}
                title={zoomed ? '双击恢复' : '双击放大'}
                onDoubleClick={() => setZoomed(!zoomed)}
                ref={zoomed ? centerZoomedImage : undefined}
              />
            ) : (
              <span role="status">{detailPreviewLoading ? '正在加载预览…' : '无法预览此图片'}</span>
            )}
          </div>
        )}
      </dialog>
    </div>
  )
}

function IconSlidersMini() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 6h16M4 12h16M4 18h16M9 4v4M15 10v4M8 16v4" />
    </svg>
  )
}
