import { memo, useEffect, useImperativeHandle, useMemo, useRef, useState, type RefObject } from 'react'
import { api } from '../api'
import { IconChevronRight, IconEdit, IconFolder, IconFolderAdd, IconImage, IconLibrary, IconSearch, IconStar, IconTrash } from '../components/NavIcons'
import { useWorkbench } from '../store'
import type { Asset } from '../types'
import {
  classifyAssetBucket,
  isInternalAssetFolder,
  resolveFavoriteFolderCategory,
  type FavoriteLibrarySource,
} from './assetWorkspaceIndex'
import { CanvasToolDialog } from './CanvasToolbarPanels'

const SOURCE_ALL_LABEL: Record<FavoriteLibrarySource, string> = {
  local: '全部本地素材',
  uploaded: '全部上传',
  generated: '全部生成',
  favorite: '全部收藏',
}

const SOURCE_BUCKET_PREFIX: Record<Exclude<FavoriteLibrarySource, 'favorite'>, string> = {
  local: '本地素材',
  uploaded: '上传素材',
  generated: '生成素材',
}

const LIBRARY_SOURCES = ['local', 'uploaded', 'generated', 'favorite'] as const

export type CanvasLibraryActions = {
  saveImages: (paths: string[]) => Promise<void>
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
      data-library-preview={preview || undefined}
      data-library-name={asset.name}
      aria-label={`插入图片 ${asset.name}`}
      title={`点击或拖入画布 · ${asset.name}`}
      onClick={() => onInsert(asset.path)}
    >
      {preview ? <img src={preview} alt="" draggable={false} decoding="async" /> : <IconImage size={24} />}
    </button>
  )
})

type Edit = { kind: 'asset'; asset: Asset } | { kind: 'folder'; previous?: string }

export const CanvasAssetLibrary = memo(function CanvasAssetLibrary({
  panelRef,
  actionsRef,
  id,
  onClose,
  onInsert,
  dragOver,
}: {
  panelRef: RefObject<HTMLElement | null>
  actionsRef: RefObject<CanvasLibraryActions | null>
  id: string
  onClose: () => void
  onInsert: (path: string) => void
  dragOver: boolean
}) {
  const assets = useWorkbench((state) => state.assets)
  const tasks = useWorkbench((state) => state.tasks)
  const refreshAssets = useWorkbench((state) => state.refreshAssets)
  const scanAssets = useWorkbench((state) => state.scanAssets)
  const pushToast = useWorkbench((state) => state.pushToast)
  const assetScan = useWorkbench((state) => state.assetScan)
  const [folders, setFolders] = useState<string[]>([])
  const [folder, setFolder] = useState('')
  const [source, setSource] = useState<FavoriteLibrarySource>('local')
  const [search, setSearch] = useState('')
  const [newest, setNewest] = useState(true)
  const [busy, setBusy] = useState(false)
  const saving = useRef(false)
  const [error, setError] = useState('')
  const [edit, setEdit] = useState<Edit | null>(null)
  const [name, setName] = useState('')
  const [editError, setEditError] = useState('')
  const editDialog = useRef<HTMLDialogElement>(null)
  const generatedPaths = useMemo(() => new Set(tasks.flatMap((task) => task.resultPaths)), [tasks])
  const active = useMemo(
    () => assets.filter((asset) => asset.deletedAt === null && !isInternalAssetFolder(asset.folder, asset.path)),
    [assets],
  )
  const bucketPrefixes = useMemo(() => {
    const present = new Set<string>()
    for (const raw of [...folders, ...active.map((a) => a.folder)]) {
      const norm = raw.trim().replaceAll('/', '\\').toLowerCase()
      if (norm === '本地素材' || norm.startsWith('本地素材\\')) present.add('local')
      if (norm === '上传素材' || norm.startsWith('上传素材\\')) present.add('uploaded')
      if (norm === '生成素材' || norm.startsWith('生成素材\\')) present.add('generated')
    }
    return present
  }, [folders, active])

  const sourceAssets = useMemo(() => {
    if (source === 'favorite') {
      return active.filter((asset) => Boolean(asset.favorite))
    }
    if (source === 'generated') {
      return active.filter(
        (asset) => generatedPaths.has(asset.path) || classifyAssetBucket(asset) === 'generated',
      )
    }
    if (source === 'uploaded') {
      return active.filter((asset) => !generatedPaths.has(asset.path) && classifyAssetBucket(asset) === 'uploaded')
    }
    const localStrict = active.filter((asset) => {
      if (generatedPaths.has(asset.path)) return false
      const bucket = classifyAssetBucket(asset)
      if (bucket === 'local') return true
      const normPath = asset.path.replaceAll('/', '\\').toLowerCase()
      if (normPath.includes('\\canvas-favorites\\')) return true
      if (resolveFavoriteFolderCategory(asset.folder, 'local', asset.path) !== null && bucket !== 'generated' && bucket !== 'uploaded') {
        return true
      }
      return false
    })
    return localStrict.length > 0 ? localStrict : active.filter((asset) => !generatedPaths.has(asset.path))
  }, [active, source, generatedPaths])

  const folderNames = useMemo(() => {
    const set = new Set<string>()
    if (source !== 'favorite') {
      for (const raw of folders) {
        const cat = resolveFavoriteFolderCategory(raw, source)
        if (cat) set.add(cat)
      }
    }
    for (const asset of sourceAssets) {
      const cat = resolveFavoriteFolderCategory(asset.folder, source, asset.path)
      if (cat) set.add(cat)
    }
    return Array.from(set).sort((left, right) => left.localeCompare(right, 'zh-CN'))
  }, [folders, sourceAssets, source])

  const effectiveFolder = folder && folderNames.includes(folder) ? folder : ''
  const folderAssets = useMemo(
    () =>
      sourceAssets
        .filter((asset) => {
          if (!effectiveFolder) return true
          return resolveFavoriteFolderCategory(asset.folder, source, asset.path) === effectiveFolder
        })
        .sort(
          (left, right) =>
            (newest ? -1 : 1) * ((left.updatedAt ?? left.importedAt) - (right.updatedAt ?? right.importedAt))
            || left.name.localeCompare(right.name, 'zh-CN'),
        ),
    [sourceAssets, effectiveFolder, source, newest],
  )
  const query = search.trim().toLowerCase()
  const visible = query ? folderAssets.filter((asset) => asset.name.toLowerCase().includes(query)) : folderAssets

  useEffect(() => {
    let mounted = true
    void scanAssets()
    void api.listAssetFolders().then(
      (items) => { if (mounted) setFolders(items) },
      (reason) => { if (mounted) setError(`无法读取文件夹。 ${String(reason)}`) },
    )
    return () => { mounted = false }
  }, [scanAssets])

  function toStoredFolder(category: string): string {
    const clean = category.trim()
    const targetBucket: Exclude<FavoriteLibrarySource, 'favorite'> = source === 'favorite' ? 'local' : source
    const prefix = SOURCE_BUCKET_PREFIX[targetBucket]
    const usePrefix = bucketPrefixes.has(targetBucket) || targetBucket !== 'generated'
    if (!clean) return usePrefix ? prefix : ''
    if (usePrefix && !clean.includes('\\') && !clean.includes('/')) {
      return `${prefix}\\${clean}`
    }
    return clean
  }

  async function saveImages(paths?: string[]) {
    if (busy || saving.current) return
    saving.current = true
    setBusy(true)
    setError('')
    try {
      const images = paths ?? await api.pickImageFiles(true)
      if (!images.length) return
      const targetFolder = toStoredFolder(effectiveFolder)
      const savedNames: string[] = []
      const failures: string[] = []
      for (const path of images) {
        try {
          const saved = await api.saveCanvasAsset(path, targetFolder)
          if (source === 'favorite' && !saved.favorite) {
            await api.updateAsset(saved.id, { name: saved.name, folder: saved.folder, favorite: true })
          }
          savedNames.push(saved.name)
        } catch (reason) {
          failures.push(String(reason))
        }
      }
      await refreshAssets()
      if (failures.length) {
        setError(`已保存 ${savedNames.length} 张，${failures.length} 张保存失败。 ${failures[0]}`)
      } else {
        pushToast({
          title: `已保存到「${effectiveFolder || SOURCE_ALL_LABEL[source]}」`,
          body: savedNames.length === 1 ? savedNames[0] : `共 ${savedNames.length} 张图片`,
          tone: 'success',
        })
      }
    } catch (reason) {
      setError(`无法打开图片选择器。 ${String(reason)}`)
    } finally {
      saving.current = false
      setBusy(false)
    }
  }

  useImperativeHandle(actionsRef, () => ({ saveImages }))

  function beginEdit(target: Edit) {
    setEdit(target)
    setEditError('')
    setName(target.kind === 'asset' ? target.asset.name : target.previous ?? '')
    editDialog.current?.showModal()
  }

  async function saveEdit() {
    if (busy || !edit || !name.trim()) return
    setBusy(true)
    setEditError('')
    try {
      if (edit.kind === 'folder') {
        const next = name.trim().replaceAll(/[\\/]/g, '')
        if (!next) return
        const storedNext = toStoredFolder(next)
        const previous = edit.previous
        let storedPrev = previous ? toStoredFolder(previous) : undefined
        if (source === 'uploaded' && storedPrev) {
          const knownFolders = folders.map((item) => item.replaceAll('/', '\\'))
          const hasCanonicalFolder = knownFolders.some((item) => item === storedPrev || item.startsWith(`${storedPrev}\\`))
          if (!hasCanonicalFolder) {
            const legacyFolder = knownFolders.find((item) => resolveFavoriteFolderCategory(item, source) === previous)
            const root = legacyFolder?.split('\\')[0]
            if (root) storedPrev = /^uploads?$/i.test(root) ? `${root}\\${previous}` : root
          }
        }
        await api.saveAssetFolder(storedNext, storedPrev)
        const updatedFolders = await api.listAssetFolders().catch(() => [...folders, storedNext])
        setFolders(updatedFolders)
        setFolder(next)
      } else {
        await api.updateAsset(edit.asset.id, {
          name: name.trim(),
          folder: edit.asset.folder,
          favorite: edit.asset.favorite,
        })
      }
      await refreshAssets()
      editDialog.current?.close()
    } catch (reason) {
      setEditError(`无法保存名称。 ${String(reason)}`)
    } finally {
      setBusy(false)
    }
  }

  async function toggleFavorite(asset: Asset) {
    if (busy) return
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
    if (busy || !window.confirm(`将「${asset.name}」移入素材回收站？`)) return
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

  const dropDestinationLabel = effectiveFolder || SOURCE_ALL_LABEL[source]

  return (
    <aside id={id} ref={panelRef} className="canvas-favorites canvas-toolbar-surface" aria-labelledby={`${id}-title`}>
      <header className="canvas-panel-header">
        <div className="canvas-favorites-heading">
          <h2 id={`${id}-title`}><IconLibrary size={14} /> 收藏库</h2>
          <span className="canvas-assets-count" aria-label={`${visible.length} 张图片`}>{visible.length}</span>
        </div>
        <div className="canvas-favorites-header-actions">
          <button
            type="button"
            className="btn small canvas-assets-sort-btn"
            aria-label={newest ? '修改日期从新到旧，点击反转' : '修改日期从旧到新，点击反转'}
            title={newest ? '从新到旧' : '从旧到新'}
            onClick={() => setNewest((value) => !value)}
          >
            ⇅ 修改日期 {newest ? '↓' : '↑'}
          </button>
          <button type="button" className="btn small canvas-panel-close" aria-label="收起收藏库" title="收起收藏库" onClick={onClose}>
            <IconChevronRight size={14} />
          </button>
        </div>
      </header>
      <div className="canvas-assets-controls">
        <div className="canvas-assets-folder-row">
          <div className="canvas-assets-field">
            <IconFolder size={14} />
            <select
              aria-label="素材来源和文件夹"
              value={`folder:${effectiveFolder}`}
              onChange={(event) => {
                const value = event.target.value
                const nextSource = LIBRARY_SOURCES.find((item) => value === `source:${item}`)
                if (nextSource) setSource(nextSource)
                setFolder(nextSource ? '' : value.slice('folder:'.length))
              }}
            >
              <option value="folder:">{SOURCE_ALL_LABEL[source]}</option>
              {folderNames.map((item) => (
                <option key={item} value={`folder:${item}`}>{item}</option>
              ))}
              <optgroup label="切换来源">
                {LIBRARY_SOURCES.filter((item) => item !== source).map((item) => (
                  <option key={item} value={`source:${item}`}>{SOURCE_ALL_LABEL[item]}</option>
                ))}
              </optgroup>
            </select>
          </div>
          <button
            type="button"
            className="btn small canvas-asset-icon"
            aria-label="新建素材文件夹"
            title="新建文件夹"
            disabled={busy || source === 'favorite'}
            onClick={() => beginEdit({ kind: 'folder' })}
          >
            <IconFolderAdd />
          </button>
          <button
            type="button"
            className="btn small canvas-asset-icon"
            aria-label="重命名素材文件夹"
            title="重命名文件夹"
            disabled={busy || !effectiveFolder || source === 'favorite'}
            onClick={() => beginEdit({ kind: 'folder', previous: effectiveFolder })}
          >
            <IconEdit />
          </button>
        </div>
        <div className="canvas-assets-field">
          <IconSearch size={14} />
          <input
            type="search"
            aria-label="筛选当前文件夹素材"
            placeholder="筛选当前文件夹素材…"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
      </div>
      <div className="canvas-assets-drop" data-drag-over={dragOver}>
        <IconImage size={15} />
        <span title={dragOver ? `松开保存到「${dropDestinationLabel}」` : undefined}>
          {busy && saving.current ? '正在保存…' : dragOver ? `松开保存到「${dropDestinationLabel}」` : '拖入画布或本地图片'}
        </span>
        <button type="button" className="btn small canvas-assets-upload" disabled={busy} onClick={() => void saveImages()}>
          上传
        </button>
      </div>
      {(error || assetScan.state === 'failed') && (
        <p className="canvas-panel-feedback canvas-log-error" role="alert">
          {error || (assetScan.state === 'failed' && assetScan.message)}
        </p>
      )}
      <div className="canvas-panel-scroll canvas-assets-scroll">
        {!visible.length ? (
          <p className="canvas-panel-empty">
            {assetScan.state === 'scanning'
              ? '正在读取图片…'
              : query
                ? '没有匹配的图片'
                : source === 'favorite'
                ? '还没有收藏的图片'
                : '当前文件夹没有图片'}
          </p>
        ) : (
          <ul className="canvas-assets-grid">
            {visible.map((asset) => (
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
                      <IconStar size={12} filled={Boolean(asset.favorite)} />
                    </button>
                    <button
                      type="button"
                      className="canvas-asset-card-btn"
                      aria-label={`重命名 ${asset.name}`}
                      title="重命名"
                      disabled={busy}
                      onClick={(event) => {
                        event.stopPropagation()
                        beginEdit({ kind: 'asset', asset })
                      }}
                    >
                      <IconEdit size={12} />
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
                      <IconTrash size={12} />
                    </button>
                  </div>
                </div>
                <div className="canvas-asset-caption">
                  <strong title={asset.name}>{asset.name}</strong>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
      <CanvasToolDialog
        dialogRef={editDialog}
        title={edit?.kind === 'asset' ? '重命名图片' : edit?.previous ? '重命名文件夹' : '新建文件夹'}
        className="canvas-asset-edit"
      >
        <form onSubmit={(event) => { event.preventDefault(); void saveEdit() }}>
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
