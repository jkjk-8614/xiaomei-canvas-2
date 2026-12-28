import { memo, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type RefObject } from 'react'
import { api, type MediaStorageImage, type MediaStorageImagePage } from '../../../api'
import {
  IconChevronLeft,
  IconChevronRight,
  IconEdit,
  IconExternal,
  IconFolder,
  IconImage,
  IconLibrary,
  IconLink,
  IconRefresh,
  IconSearch,
  IconStar,
  IconTrash,
} from '../../../components/NavIcons'
import { useWorkbench } from '../../../store'
import { useAssetRefreshOnFocus } from '../../assets/useAssetRefreshOnFocus'
import type { Asset, CanvasWorkspace } from '../../../types'
import {
  buildCanvasWorkspaceIndex,
  classifyAssetBucket,
  detectMediaKind,
  indexSliceProjects,
  isInternalAssetFolder,
  isOpaqueFolderSegment,
  normalizeFsPath,
} from '../../assets/assetWorkspaceIndex'
import { CanvasToolDialog } from '../CanvasToolbarPanels'

type LibraryTab = 'local' | 'cloud'

const CLOUD_CONTAINER_SEGMENTS = new Set(['images', 'image', 'videos', 'video', 'audio', 'assets', 'asset', 'files', 'uploads', 'upload', 'media', 'api'])

export type CanvasLibraryActions = {
  moveImage: (assetId: string, scope: string) => Promise<void>
  saveImages: (paths: string[], target?: Element | null) => Promise<void>
}

function cloudImageName(image: MediaStorageImage): string {
  const raw = image.key.split('/').pop() || image.key
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

function resolveCloudCategory(key: string): string {
  const parts = key.split('/').map((s) => s.trim()).filter(Boolean)
  if (parts.length <= 1) return ''
  const dirs = parts.slice(0, -1)
  for (const dir of dirs) {
    const low = dir.toLowerCase()
    if (CLOUD_CONTAINER_SEGMENTS.has(low)) continue
    if (isOpaqueFolderSegment(dir)) continue
    return dir
  }
  return ''
}

const AssetThumbnail = memo(function AssetThumbnail({
  asset,
  onInsert,
}: {
  asset: Asset
  onInsert: (path: string) => void
}) {
  const ref = useRef<HTMLButtonElement>(null)
  const [preview, setPreview] = useState('')

  useEffect(() => {
    if (!ref.current) return
    let active = true
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return
      observer.disconnect()
      void api.readAssetPreview(asset.id, true).then(
        (result) => { if (active) setPreview(result.dataUrl) },
        () => {},
      )
    })
    observer.observe(ref.current)
    return () => { active = false; observer.disconnect() }
  }, [asset.id])

  return (
    <button
      ref={ref}
      type="button"
      className="canvas-asset-thumbnail"
      data-library-image={asset.path}
      data-library-id={asset.id}
      data-library-preview={preview || undefined}
      data-library-name={asset.name}
      aria-label={`插入图片 ${asset.name}`}
      title={`点击或拖入画布 · ${asset.name}`}
      onClick={() => onInsert(asset.path)}
    >
      {preview ? <img src={preview} alt="" draggable={false} decoding="async" /> : <IconImage size={22} />}
    </button>
  )
})

const CloudThumbnail = memo(function CloudThumbnail({
  image,
  name,
  onInsert,
}: {
  image: MediaStorageImage
  name: string
  onInsert: (url: string) => void
}) {
  const [failed, setFailed] = useState(false)

  return (
    <button
      type="button"
      className="canvas-asset-thumbnail"
      data-library-image={image.url}
      data-library-preview={failed ? undefined : image.url}
      data-library-name={name}
      aria-label={`插入图床图片 ${name}`}
      title={`点击或拖入画布 · ${name}`}
      onClick={() => onInsert(image.url)}
    >
      {failed ? (
        <IconImage size={22} />
      ) : (
        <img
          src={image.url}
          alt=""
          draggable={false}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
        />
      )}
    </button>
  )
})

type LocalCategoryScope = 'all' | 'unassigned' | `project:${string}`

export const CanvasAssetLibrary = memo(function CanvasAssetLibrary({
  panelRef,
  actionsRef,
  id,
  onClose,
  onInsert,
  dragOver,
  dropScope,
}: {
  panelRef: RefObject<HTMLElement | null>
  actionsRef: RefObject<CanvasLibraryActions | null>
  id: string
  onClose: () => void
  onInsert: (path: string) => void
  dragOver: boolean
  dropScope?: string
}) {
  useAssetRefreshOnFocus()
  const assets = useWorkbench((state) => state.assets)
  const tasks = useWorkbench((state) => state.tasks)
  const refreshAssets = useWorkbench((state) => state.refreshAssets)
  const scanAssets = useWorkbench((state) => state.scanAssets)
  const pushToast = useWorkbench((state) => state.pushToast)
  const assetScan = useWorkbench((state) => state.assetScan)

  const [tab, setTab] = useState<LibraryTab>('local')
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [localScope, setLocalScope] = useState<LocalCategoryScope>('all')
  const [cloudCategory, setCloudCategory] = useState('')
  const [search, setSearch] = useState('')
  const [newest, setNewest] = useState(true)
  const [operation, setOperation] = useState<'save' | 'edit' | null>(null)
  const busy = operation !== null
  // Imperative drops can arrive after a write resolves but before React renders again.
  const busyRef = useRef(false)
  function setBusy(value: boolean, kind: 'save' | 'edit' = 'edit') {
    busyRef.current = value
    setOperation(value ? kind : null)
  }
  const [error, setError] = useState('')

  const [workspace, setWorkspace] = useState<CanvasWorkspace | null>(null)

  const [cloudPage, setCloudPage] = useState<MediaStorageImagePage | null>(null)
  const [cloudLoading, setCloudLoading] = useState(false)
  const [cloudError, setCloudError] = useState('')
  const cloudLoadedOnce = useRef(false)

  const [editAsset, setEditAsset] = useState<Asset | null>(null)
  const [name, setName] = useState('')
  const [editError, setEditError] = useState('')
  const editDialog = useRef<HTMLDialogElement>(null)

  const generatedPaths = useMemo(() => new Set(tasks.flatMap((task) => task.resultPaths)), [tasks])

  const localAssets = useMemo(() => {
    const active = assets.filter(
      (asset) =>
        asset.deletedAt === null
        && !isInternalAssetFolder(asset.folder, asset.path)
        && detectMediaKind(asset.path || asset.name) === 'image',
    )
    return active.filter((asset) => {
      if (generatedPaths.has(asset.path)) return false
      if (classifyAssetBucket(asset) === 'local') return true
      const normPath = normalizeFsPath(asset.path)
      return normPath.includes('\\canvas-favorites\\')
    })
  }, [assets, generatedPaths])

  const workspaceIndex = useMemo(
    () => indexSliceProjects(buildCanvasWorkspaceIndex(workspace), localAssets),
    [workspace, localAssets],
  )

  const localProjects = useMemo(() => {
    const items = workspaceIndex.projects.map(({ id, title }) => ({ id, title, ids: new Set<string>() }))
    const byProject = new Map(items.map(item => [item.id, item.ids]))
    const automatic = new Map<string, string>()
    const unassigned = new Set<string>()
    for (const asset of localAssets) {
      if (asset.collectionProjectId != null) {
        // Manual filing takes precedence here without changing any actual canvas links.
        const target = byProject.get(asset.collectionProjectId) ?? unassigned
        target.add(asset.id)
      } else {
        automatic.set(normalizeFsPath(asset.path), asset.id)
        unassigned.add(asset.id)
      }
    }
    for (const project of workspaceIndex.projects) {
      const ids = byProject.get(project.id)!
      for (const path of project.paths) {
        const id = automatic.get(path)
        if (id !== undefined) {
          ids.add(id)
          unassigned.delete(id)
        }
      }
    }
    return { items, unassigned }
  }, [localAssets, workspaceIndex])

  const effectiveLocalScope: LocalCategoryScope = useMemo(() => {
    if (localScope === 'all') return 'all'
    if (localScope === 'unassigned') return 'unassigned'
    const pid = localScope.slice('project:'.length)
    return localProjects.items.some((p) => p.id === pid) ? localScope : 'all'
  }, [localScope, localProjects])

  const scopedLocalAssets = useMemo(() => {
    let filtered = localAssets
    if (effectiveLocalScope === 'unassigned') {
      filtered = localAssets.filter((a) => localProjects.unassigned.has(a.id))
    } else if (effectiveLocalScope.startsWith('project:')) {
      const pid = effectiveLocalScope.slice('project:'.length)
      const proj = localProjects.items.find((p) => p.id === pid)
      filtered = proj ? localAssets.filter((a) => proj.ids.has(a.id)) : []
    }
    return [...filtered].sort(
      (left, right) =>
        (newest ? -1 : 1) * ((left.updatedAt ?? left.importedAt) - (right.updatedAt ?? right.importedAt))
        || left.name.localeCompare(right.name, 'zh-CN'),
    )
  }, [localAssets, effectiveLocalScope, localProjects, newest])

  const query = search.trim().toLowerCase()

  const visibleLocal = useMemo(
    () => (query ? scopedLocalAssets.filter((asset) => asset.name.toLowerCase().includes(query)) : scopedLocalAssets),
    [scopedLocalAssets, query],
  )

  const cloudCategories = useMemo(() => {
    const counts = new Map<string, number>()
    for (const image of cloudPage?.images ?? []) {
      const cat = resolveCloudCategory(image.key)
      if (cat) counts.set(cat, (counts.get(cat) ?? 0) + 1)
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN'))
      .map(([label, count]) => ({ label, count }))
  }, [cloudPage])

  const effectiveCloudCategory = cloudCategory && cloudCategories.some((c) => c.label === cloudCategory)
    ? cloudCategory
    : ''

  const visibleCloud = useMemo(() => {
    const images = cloudPage?.images ?? []
    return images.filter((image) => {
      if (effectiveCloudCategory && resolveCloudCategory(image.key) !== effectiveCloudCategory) {
        return false
      }
      if (!query) return true
      return cloudImageName(image).toLowerCase().includes(query) || image.key.toLowerCase().includes(query)
    })
  }, [cloudPage, effectiveCloudCategory, query])

  const loadCloud = useCallback(async (cursor?: string) => {
    setCloudLoading(true)
    setCloudError('')
    try {
      const result = await api.listMediaStorageImages(cursor)
      setCloudPage((previous) => {
        if (!cursor || previous?.storageId !== result.storageId) {
          return result
        }
        const merged = new Map(previous.images.map((item) => [item.key, item]))
        for (const item of result.images) merged.set(item.key, item)
        return { ...result, images: [...merged.values()] }
      })
    } catch (reason: unknown) {
      setCloudError(String(reason))
    } finally {
      setCloudLoading(false)
    }
  }, [])

  useEffect(() => {
    let mounted = true
    void scanAssets()
    void api.getCanvasWorkspace().then(
      (ws) => { if (mounted) setWorkspace(ws) },
      () => {},
    )
    return () => { mounted = false }
  }, [scanAssets])

  useEffect(() => {
    if (tab === 'cloud' && !cloudLoadedOnce.current) {
      cloudLoadedOnce.current = true
      void loadCloud()
    }
  }, [tab, loadCloud])

  const activeScope = tab === 'local' ? effectiveLocalScope : 'all'
  const activeProject = localProjects.items.find(p => activeScope === `project:${p.id}`)
  const destination = activeProject?.title ?? (activeScope === 'unassigned' ? '未归属' : '本地素材')

  async function saveImages(paths?: string[], target?: Element | null) {
    if (busyRef.current) return
    const scope = target?.closest<HTMLElement>('[data-collection-scope]')?.dataset.collectionScope ?? activeScope
    const project = localProjects.items.find(p => scope === `project:${p.id}`)
    const label = project?.title ?? (scope === 'unassigned' ? '未归属' : '本地素材')
    setBusy(true, 'save')
    setError('')
    try {
      const images = paths ?? await api.pickImageFiles(true)
      if (!images.length) return
      const savedNames: string[] = []
      const failures: string[] = []
      for (const path of images) {
        try {
          const saved = await api.saveCanvasAsset(path, '本地素材', project?.id)
          savedNames.push(saved.name)
        } catch (reason) {
          failures.push(String(reason))
        }
      }
      await refreshAssets()
      if (savedNames.length) {
        setTab('local')
        setLocalScope(project ? `project:${project.id}` : scope === 'unassigned' ? 'unassigned' : 'all')
        setSearch('')
      }
      if (failures.length) {
        setError(`已保存 ${savedNames.length} 张，${failures.length} 张保存失败。 ${failures[0]}`)
      } else {
        pushToast({
          title: `已保存到「${label}」`,
          body: savedNames.length === 1 ? savedNames[0] : `共 ${savedNames.length} 张图片`,
          tone: 'success',
        })
      }
    } catch (reason) {
      setError(`无法打开图片选择器。 ${String(reason)}`)
    } finally {
      setBusy(false)
    }
  }

  async function moveImage(assetId: string, scope: string) {
    const asset = localAssets.find(item => item.id === assetId)
    const project = localProjects.items.find(item => scope === `project:${item.id}`)
    if (!asset || (!project && scope !== 'unassigned')) return
    const projectId = project?.id ?? ''
    if (asset.collectionProjectId === projectId) return
    try {
      await api.moveCollectionAsset(assetId, projectId)
      useWorkbench.setState(state => ({
        assets: state.assets.map(item => item.id === assetId ? { ...item, collectionProjectId: projectId } : item),
      }))
      pushToast({ title: `已移到「${project?.title ?? '未归属'}」`, body: asset.name, tone: 'success' })
    } catch (reason) {
      pushToast({ title: '移动图片失败', body: String(reason), tone: 'error' })
    }
  }

  useImperativeHandle(actionsRef, () => ({ saveImages, moveImage }))

  function beginRenameAsset(asset: Asset) {
    setEditAsset(asset)
    setEditError('')
    setName(asset.name)
    editDialog.current?.showModal()
  }

  async function saveAssetRename() {
    if (busyRef.current || !editAsset || !name.trim()) return
    setBusy(true)
    setEditError('')
    try {
      await api.updateAsset(editAsset.id, {
        name: name.trim(),
        folder: editAsset.folder,
        favorite: editAsset.favorite,
      })
      await refreshAssets()
      editDialog.current?.close()
    } catch (reason) {
      setEditError(`无法保存名称。 ${String(reason)}`)
    } finally {
      setBusy(false)
    }
  }

  async function toggleFavorite(asset: Asset) {
    if (busyRef.current) return
    setBusy(true)
    setError('')
    try {
      await api.updateAsset(asset.id, {
        name: asset.name,
        folder: asset.folder,
        favorite: !asset.favorite,
      })
      await refreshAssets()
    } catch (reason) {
      setError(`无法更新收藏状态。 ${String(reason)}`)
    } finally {
      setBusy(false)
    }
  }

  async function trash(asset: Asset) {
    if (busyRef.current || !window.confirm(`将「${asset.name}」移入素材回收站？`)) return
    setBusy(true)
    setError('')
    try {
      await api.trashAsset(asset.id)
      await refreshAssets()
    } catch (reason) {
      setError(`无法移入回收站。 ${String(reason)}`)
    } finally {
      setBusy(false)
    }
  }

  async function copyCloudUrl(image: MediaStorageImage) {
    try {
      await navigator.clipboard.writeText(image.url)
      pushToast({ title: '已复制图床链接', body: cloudImageName(image), tone: 'success' })
    } catch {
      pushToast({ title: '复制链接失败', body: '请稍后重试', tone: 'error' })
    }
  }

  function openCloudUrl(image: MediaStorageImage) {
    void api.openExternalUrl(image.url).catch(() => {
      pushToast({ title: '无法打开浏览器', body: image.url, tone: 'error' })
    })
  }

  const hasSidebarItems = tab === 'local'
    ? localProjects.items.length > 0
    : cloudCategories.length > 0
  const showSidebar = sidebarOpen && hasSidebarItems
  const totalVisible = tab === 'local' ? visibleLocal.length : visibleCloud.length

  return (
    <aside
      id={id}
      ref={panelRef}
      className={`canvas-favorites canvas-toolbar-surface${showSidebar ? '' : ' is-sidebar-collapsed'}`}
      aria-labelledby={`${id}-title`}
    >
      <div className="canvas-favorites-source-tabs" role="tablist" aria-label="素材来源">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'local'}
          className={`canvas-favorites-source-tab${tab === 'local' ? ' is-active' : ''}`}
          onClick={() => {
            setTab('local')
            setSearch('')
          }}
        >
          <span className="canvas-favorites-source-icon" aria-hidden="true">
            <IconFolder size={14} />
          </span>
          <span>本地素材</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'cloud'}
          className={`canvas-favorites-source-tab${tab === 'cloud' ? ' is-active' : ''}`}
          onClick={() => {
            setTab('cloud')
            setSearch('')
          }}
        >
          <span className="canvas-favorites-source-icon" aria-hidden="true">
            <IconLink size={14} />
          </span>
          <span>图床素材</span>
        </button>
      </div>

      <div className="canvas-favorites-body">
        {showSidebar && (
          <nav className="canvas-favorites-sidebar" aria-label={tab === 'local' ? '按项目筛选' : '图床分组'}>
            <div className="canvas-favorites-sidebar-head">
              <h2 id={`${id}-title`}>
                <IconLibrary size={13} />
                <span>{tab === 'local' ? '按项目' : '分组'}</span>
              </h2>
              <button
                type="button"
                className="canvas-favorites-collapse-btn"
                aria-label="收起分类栏"
                title="收起分类栏"
                onClick={() => setSidebarOpen(false)}
              >
                <IconChevronLeft size={13} />
              </button>
            </div>

            {tab === 'local' ? (
              <div className="canvas-favorites-cat-list">
                <button
                  type="button"
                  className={`canvas-favorites-cat-item${effectiveLocalScope === 'all' ? ' is-active' : ''}`}
                  aria-current={effectiveLocalScope === 'all' ? 'true' : undefined}
                  title="全部本地素材"
                  data-collection-scope="all"
                  onClick={() => setLocalScope('all')}
                >
                  <span className="canvas-favorites-cat-label">全部本地</span>
                  <span className="canvas-favorites-cat-count">{localAssets.length}</span>
                </button>
                {localProjects.items.map((proj) => {
                  const scopeKey: LocalCategoryScope = `project:${proj.id}`
                  const isSelected = effectiveLocalScope === scopeKey
                  return (
                    <button
                      key={proj.id}
                      type="button"
                      className={`canvas-favorites-cat-item${isSelected ? ' is-active' : ''}`}
                      aria-current={isSelected ? 'true' : undefined}
                      title={proj.title}
                      data-collection-scope={scopeKey}
                      data-drop-target={dropScope === scopeKey}
                      onClick={() => setLocalScope(scopeKey)}
                    >
                      <span className="canvas-favorites-cat-label">{proj.title}</span>
                      <span className="canvas-favorites-cat-count">{proj.ids.size}</span>
                    </button>
                  )
                })}
                {(localProjects.unassigned.size > 0 || localProjects.items.length > 0) && (
                  <button
                    type="button"
                    className={`canvas-favorites-cat-item${effectiveLocalScope === 'unassigned' ? ' is-active' : ''}`}
                    aria-current={effectiveLocalScope === 'unassigned' ? 'true' : undefined}
                    title="未归属项目"
                    data-collection-scope="unassigned"
                    data-drop-target={dropScope === 'unassigned'}
                    onClick={() => setLocalScope('unassigned')}
                  >
                    <span className="canvas-favorites-cat-label">未归属</span>
                    <span className="canvas-favorites-cat-count">{localProjects.unassigned.size}</span>
                  </button>
                )}
              </div>
            ) : (
              <div className="canvas-favorites-cat-list">
                <button
                  type="button"
                  className={`canvas-favorites-cat-item${effectiveCloudCategory === '' ? ' is-active' : ''}`}
                  aria-current={effectiveCloudCategory === '' ? 'true' : undefined}
                  title="全部图床素材"
                  onClick={() => setCloudCategory('')}
                >
                  <span className="canvas-favorites-cat-label">全部图床</span>
                  <span className="canvas-favorites-cat-count">{cloudPage?.images.length ?? 0}</span>
                </button>
                {cloudCategories.map((cat) => {
                  const isSelected = effectiveCloudCategory === cat.label
                  return (
                    <button
                      key={cat.label}
                      type="button"
                      className={`canvas-favorites-cat-item${isSelected ? ' is-active' : ''}`}
                      aria-current={isSelected ? 'true' : undefined}
                      title={cat.label}
                      onClick={() => setCloudCategory(cat.label)}
                    >
                      <span className="canvas-favorites-cat-label">{cat.label}</span>
                      <span className="canvas-favorites-cat-count">{cat.count}</span>
                    </button>
                  )
                })}
              </div>
            )}
          </nav>
        )}

        <div className="canvas-favorites-main">
          <header className="canvas-favorites-toolbar">
            {!showSidebar && (
              <>
                <h2 id={`${id}-title`} className="sr-only">收藏库</h2>
                {hasSidebarItems && (
                  <button
                    type="button"
                    className="canvas-favorites-tool-btn"
                    aria-label="展开分类栏"
                    title="展开分类栏"
                    onClick={() => setSidebarOpen(true)}
                  >
                    <IconChevronRight size={14} />
                  </button>
                )}
              </>
            )}

            <div className="canvas-assets-field canvas-favorites-search">
              <IconSearch size={13} />
              <input
                type="search"
                aria-label={tab === 'local' ? '搜索本地素材' : '搜索图床素材'}
                placeholder={tab === 'local' ? '搜索本地素材…' : '搜索图床素材…'}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </div>

            {tab === 'local' ? (
              <>
                <button
                  type="button"
                  className="canvas-favorites-tool-btn"
                  aria-label={newest ? '修改日期从新到旧，点击反转' : '修改日期从旧到新，点击反转'}
                  title={newest ? '排序：最新优先' : '排序：最早优先'}
                  onClick={() => setNewest((value) => !value)}
                >
                  ⇅
                </button>
                <button
                  type="button"
                  className="btn small canvas-assets-upload"
                  disabled={busy}
                  onClick={() => void saveImages()}
                >
                  上传
                </button>
              </>
            ) : (
              <button
                type="button"
                className="canvas-favorites-tool-btn"
                aria-label="刷新图床素材"
                title="刷新图床素材"
                disabled={cloudLoading}
                onClick={() => void loadCloud()}
              >
                <IconRefresh size={13} />
              </button>
            )}

            <button
              type="button"
              className="canvas-favorites-tool-btn canvas-panel-close"
              aria-label="收起收藏库"
              title="收起收藏库"
              onClick={onClose}
            >
              <IconChevronRight size={14} />
            </button>
          </header>

          {tab === 'local' && (error || assetScan.state === 'failed') && (
            <p className="canvas-panel-feedback canvas-log-error" role="alert">
              {error || (assetScan.state === 'failed' && assetScan.message)}
            </p>
          )}
          {tab === 'cloud' && cloudError && (
            <p className="canvas-panel-feedback canvas-log-error" role="alert">
              {cloudError}
            </p>
          )}

          <div className="canvas-panel-scroll canvas-assets-scroll">
            {tab === 'local' ? (
              !visibleLocal.length ? (
                <p className="canvas-panel-empty">
                  {assetScan.state === 'scanning'
                    ? '正在读取本地素材…'
                    : query
                      ? '没有匹配的本地素材'
                      : '当前分类没有图片'}
                </p>
              ) : (
                <ul className="canvas-assets-grid">
                  {visibleLocal.map((asset) => (
                    <li key={asset.id} className={asset.favorite ? 'is-favorited' : undefined}>
                      <div className="canvas-asset-thumb-shell">
                        <AssetThumbnail asset={asset} onInsert={onInsert} />
                        <div className="canvas-asset-card-actions">
                          <button
                            type="button"
                            className={`canvas-asset-card-btn${asset.favorite ? ' is-starred' : ''}`}
                            aria-label={asset.favorite ? `取消收藏 ${asset.name}` : `收藏 ${asset.name}`}
                            aria-pressed={Boolean(asset.favorite)}
                            title={asset.favorite ? '取消收藏' : '收藏'}
                            disabled={busy}
                            onClick={(event) => {
                              event.stopPropagation()
                              void toggleFavorite(asset)
                            }}
                          >
                            <IconStar size={11} filled={Boolean(asset.favorite)} />
                          </button>
                          <button
                            type="button"
                            className="canvas-asset-card-btn"
                            aria-label={`重命名 ${asset.name}`}
                            title="重命名"
                            disabled={busy}
                            onClick={(event) => {
                              event.stopPropagation()
                              beginRenameAsset(asset)
                            }}
                          >
                            <IconEdit size={11} />
                          </button>
                          <button
                            type="button"
                            className="canvas-asset-card-btn is-danger"
                            aria-label={`移入回收站 ${asset.name}`}
                            title="移入回收站"
                            disabled={busy}
                            onClick={(event) => {
                              event.stopPropagation()
                              void trash(asset)
                            }}
                          >
                            <IconTrash size={11} />
                          </button>
                        </div>
                      </div>
                      <div className="canvas-asset-caption">
                        <strong title={asset.name}>{asset.name}</strong>
                      </div>
                    </li>
                  ))}
                </ul>
              )
            ) : !visibleCloud.length ? (
              <p className="canvas-panel-empty">
                {cloudLoading
                  ? '正在读取图床素材…'
                  : cloudError
                    ? '图床素材暂不可用'
                    : query
                      ? '没有匹配的图床图片'
                      : '图床里暂无可浏览的图片'}
              </p>
            ) : (
              <>
                <ul className="canvas-assets-grid">
                  {visibleCloud.map((image) => {
                    const label = cloudImageName(image)
                    return (
                      <li key={image.key}>
                        <div className="canvas-asset-thumb-shell">
                          <CloudThumbnail image={image} name={label} onInsert={onInsert} />
                          <div className="canvas-asset-card-actions">
                            <button
                              type="button"
                              className="canvas-asset-card-btn"
                              aria-label={`复制链接 ${label}`}
                              title="复制公网链接"
                              onClick={(event) => {
                                event.stopPropagation()
                                void copyCloudUrl(image)
                              }}
                            >
                              <IconLink size={11} />
                            </button>
                            <button
                              type="button"
                              className="canvas-asset-card-btn"
                              aria-label={`在浏览器打开 ${label}`}
                              title="在浏览器打开"
                              onClick={(event) => {
                                event.stopPropagation()
                                openCloudUrl(image)
                              }}
                            >
                              <IconExternal size={11} />
                            </button>
                          </div>
                        </div>
                        <div className="canvas-asset-caption">
                          <strong title={image.key}>{label}</strong>
                        </div>
                      </li>
                    )
                  })}
                </ul>
                {cloudPage?.nextCursor && (
                  <div className="canvas-favorites-load-more">
                    <button
                      type="button"
                      className="btn small"
                      disabled={cloudLoading}
                      onClick={() => void loadCloud(cloudPage.nextCursor ?? undefined)}
                    >
                      {cloudLoading ? '加载中…' : '加载更多'}
                    </button>
                  </div>
                )}
              </>
            )}
          </div>

          <div className="canvas-favorites-status-row">
            <span className="canvas-assets-count" aria-label={`${totalVisible} 张图片`}>
              {totalVisible} 项
            </span>
            <span className="canvas-favorites-sort-hint">
              {tab === 'local'
                ? (newest ? '最新优先' : '最早优先')
                : (cloudPage ? `${cloudPage.providerName} · ${cloudPage.location}` : '图床素材')}
            </span>
          </div>
        </div>
      </div>

      <div className="canvas-assets-drop" data-drag-over={dragOver}>
        <IconImage size={14} />
        <span>
          {operation === 'save'
            ? '正在保存图片…'
            : dragOver
              ? '松开保存到当前分类，或拖到左侧分类名'
              : tab === 'local' && showSidebar
                ? `拖到左侧分类可移动图片，拖入画布可插入。当前保存到「${destination}」。`
                : '点击图片或拖入画布即可插入。'}
        </span>
      </div>

      <CanvasToolDialog
        dialogRef={editDialog}
        title="重命名图片"
        className="canvas-asset-edit"
      >
        <form onSubmit={(event) => { event.preventDefault(); void saveAssetRename() }}>
          <label>
            名称
            <input value={name} onChange={(event) => setName(event.target.value)} autoFocus required />
          </label>
          {editError && <p className="canvas-log-error" role="alert">{editError}</p>}
          <button type="submit" className="btn small primary" disabled={busy || !name.trim()}>保存</button>
        </form>
      </CanvasToolDialog>
    </aside>
  )
})
