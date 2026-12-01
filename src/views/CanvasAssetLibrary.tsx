import { memo, useEffect, useImperativeHandle, useMemo, useRef, useState, type RefObject } from 'react'
import { api } from '../api'
import { IconChevronRight, IconEdit, IconFolderAdd, IconImage, IconLibrary, IconTrash } from '../components/NavIcons'
import { useWorkbench } from '../store'
import type { Asset } from '../types'
import { classifyAssetBucket, isInternalAssetFolder, resolveFavoriteFolderCategory } from './assetWorkspaceIndex'
import { CanvasToolDialog } from './CanvasToolbarPanels'

const AssetThumbnail = memo(function AssetThumbnail({ asset, onInsert }: { asset: Asset; onInsert: (path: string) => void }) {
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
    <button ref={ref} type="button" className="canvas-asset-thumbnail" data-library-image={asset.path}
      aria-label={`插入图片 ${asset.name}`} title={`插入画布 · ${asset.name}`} onClick={() => onInsert(asset.path)}>
      {preview ? <img src={preview} alt="" draggable={false} decoding="async" /> : <IconImage size={24} />}
    </button>
  )
})

type Edit = { kind: 'asset'; asset: Asset } | { kind: 'folder'; previous?: string }

export const CanvasAssetLibrary = memo(function CanvasAssetLibrary({ panelRef, actionsRef, id, onClose, onInsert, dragOver }: {
  panelRef: RefObject<HTMLElement | null>
  actionsRef: RefObject<{ saveImage: (path: string) => Promise<void> } | null>
  id: string
  onClose: () => void
  onInsert: (path: string) => void
  dragOver: boolean
}) {
  const assets = useWorkbench((state) => state.assets)
  const tasks = useWorkbench((state) => state.tasks)
  const refreshAssets = useWorkbench((state) => state.refreshAssets)
  const scanAssets = useWorkbench((state) => state.scanAssets)
  const assetScan = useWorkbench((state) => state.assetScan)
  const [folders, setFolders] = useState<string[]>([])
  const [folder, setFolder] = useState('')
  const [source, setSource] = useState<'local' | 'generated'>('local')
  const [newest, setNewest] = useState(true)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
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
  const hasLocalBucketPrefix = useMemo(
    () =>
      [...folders, ...active.map((a) => a.folder)].some((raw) => {
        const norm = raw.trim().replaceAll('/', '\\').toLowerCase()
        return norm === '本地素材' || norm.startsWith('本地素材\\')
      }),
    [folders, active],
  )
  const sourceAssets = useMemo(() => {
    if (source === 'generated') {
      return active.filter(
        (asset) => generatedPaths.has(asset.path) || classifyAssetBucket(asset) === 'generated',
      )
    }
    const localStrict = active.filter((asset) => {
      if (generatedPaths.has(asset.path)) return false
      const bucket = classifyAssetBucket(asset)
      if (bucket === 'local') return true
      const normPath = asset.path.replaceAll('/', '\\').toLowerCase()
      if (normPath.includes('\\canvas-favorites\\')) return true
      if (resolveFavoriteFolderCategory(asset.folder, 'local', asset.path) !== null && bucket !== 'generated') {
        return true
      }
      return false
    })
    return localStrict.length > 0 ? localStrict : active.filter((asset) => !generatedPaths.has(asset.path))
  }, [active, source, generatedPaths])
  const folderNames = useMemo(() => {
    const set = new Set<string>()
    for (const raw of folders) {
      const cat = resolveFavoriteFolderCategory(raw, source)
      if (cat) set.add(cat)
    }
    for (const asset of sourceAssets) {
      const cat = resolveFavoriteFolderCategory(asset.folder, source, asset.path)
      if (cat) set.add(cat)
    }
    return Array.from(set).sort((left, right) => left.localeCompare(right, 'zh-CN'))
  }, [folders, sourceAssets, source])
  const effectiveFolder = folder && folderNames.includes(folder) ? folder : ''
  const visible = useMemo(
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

  useEffect(() => {
    let active = true
    void scanAssets()
    void api.listAssetFolders().then(
      (items) => { if (active) setFolders(items) },
      (reason) => { if (active) setError(`无法读取文件夹。 ${String(reason)}`) },
    )
    return () => { active = false }
  }, [scanAssets])

  function toStoredFolder(category: string): string {
    const clean = category.trim()
    if (!clean) return hasLocalBucketPrefix ? '本地素材' : ''
    if (source === 'local' && hasLocalBucketPrefix && !clean.includes('\\') && !clean.includes('/')) {
      return `本地素材\\${clean}`
    }
    return clean
  }

  async function saveImage(path: string) {
    if (busy) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const saved = await api.saveCanvasAsset(path, toStoredFolder(effectiveFolder))
      setSource('local')
      await refreshAssets()
      setNotice(`已保存「${saved.name}」`)
    } catch (reason) {
      setError(`无法保存图片。 ${String(reason)}`)
    } finally {
      setBusy(false)
    }
  }

  useImperativeHandle(actionsRef, () => ({ saveImage }))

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
        const storedPrev = edit.previous ? toStoredFolder(edit.previous) : undefined
        await api.saveAssetFolder(storedNext, storedPrev)
        const updatedFolders = await api.listAssetFolders().catch(() => [...folders, storedNext])
        setFolders(updatedFolders)
        setFolder(next)
      } else {
        await api.updateAsset(edit.asset.id, { name: name.trim(), folder: edit.asset.folder })
      }
      await refreshAssets()
      editDialog.current?.close()
    } catch (reason) {
      setEditError(`无法保存名称。 ${String(reason)}`)
    } finally {
      setBusy(false)
    }
  }

  async function trash(asset: Asset) {
    if (busy || !window.confirm(`将「${asset.name}」移入素材回收站？`)) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await api.trashAsset(asset.id)
      await refreshAssets()
    } catch (reason) {
      setError(`无法移入回收站。 ${String(reason)}`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <aside id={id} ref={panelRef} className="canvas-favorites canvas-toolbar-surface" aria-labelledby={`${id}-title`}>
      <header className="canvas-panel-header">
        <h2 id={`${id}-title`}><IconLibrary /> 收藏库</h2>
        <button type="button" className="btn small canvas-panel-close" aria-label="收起收藏库" title="收起收藏库" onClick={onClose}><IconChevronRight size={15} /></button>
      </header>
      <div className="canvas-assets-tab-wrap">
        <div className="canvas-assets-tab">图片资产</div>
      </div>
      <div className="canvas-assets-controls">
        <div>
          <select aria-label="图片来源" value={source} onChange={(event) => {
            const nextSource = event.target.value === 'generated' ? 'generated' : 'local'
            setSource(nextSource)
            setFolder('')
          }}>
            <option value="local">本地素材</option>
            <option value="generated">生成图片</option>
          </select>
          <button type="button" className="btn small" aria-label={newest ? '修改日期从新到旧，点击反转' : '修改日期从旧到新，点击反转'}
            onClick={() => setNewest((value) => !value)}>⇅ 修改日期 {newest ? '↓' : '↑'}</button>
        </div>
        <div>
          <select aria-label="素材文件夹" value={effectiveFolder} onChange={(event) => setFolder(event.target.value)}>
            <option value="">{source === 'generated' ? '全部生成' : '全部上传'}</option>
            {folderNames.map((item) => (
              <option key={item} value={item} title={item}>
                {item.length > 22 ? `${item.slice(0, 21)}…` : item}
              </option>
            ))}
          </select>
          <button type="button" className="btn small canvas-asset-icon" aria-label="新建素材文件夹" title="新建文件夹" disabled={busy}
            onClick={() => beginEdit({ kind: 'folder' })}><IconFolderAdd /></button>
          <button type="button" className="btn small canvas-asset-icon" aria-label="重命名素材文件夹" title="重命名文件夹" disabled={busy || !effectiveFolder}
            onClick={() => beginEdit({ kind: 'folder', previous: effectiveFolder })}><IconEdit /></button>
        </div>
      </div>
      <div className="canvas-assets-drop" data-drag-over={dragOver}>
        {busy ? '正在保存…' : '把画布图片拖到这里保存到当前文件夹'}
      </div>
      {notice && <p className="canvas-panel-feedback" role="status">{notice}</p>}
      {(error || assetScan.state === 'failed') && <p className="canvas-panel-feedback canvas-log-error" role="alert">
        {error || (assetScan.state === 'failed' && assetScan.message)}
      </p>}
      <div className="canvas-panel-scroll canvas-assets-scroll">
        {!visible.length ? <p className="canvas-panel-empty">{assetScan.state === 'scanning' ? '正在读取图片…' : '当前没有图片'}</p> : (
          <ul className="canvas-assets-grid">
            {visible.map((asset) => (
              <li key={asset.id}>
                <AssetThumbnail asset={asset} onInsert={onInsert} />
                <div className="canvas-asset-caption">
                  <strong title={asset.name}>{asset.name}</strong>
                  <button type="button" className="btn small canvas-asset-icon" aria-label={`重命名 ${asset.name}`}
                    disabled={busy} onClick={() => beginEdit({ kind: 'asset', asset })}><IconEdit size={13} /></button>
                  <button type="button" className="btn small canvas-asset-icon is-danger" aria-label={`移入回收站 ${asset.name}`}
                    disabled={busy} onClick={() => void trash(asset)}><IconTrash size={13} /></button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
      <CanvasToolDialog dialogRef={editDialog} title={edit?.kind === 'asset' ? '重命名图片' : edit?.previous ? '重命名文件夹' : '新建文件夹'}
        className="canvas-asset-edit">
        <form onSubmit={(event) => { event.preventDefault(); void saveEdit() }}>
          <label>名称<input value={name} onChange={(event) => setName(event.target.value)} autoFocus required /></label>
          {editError && <p className="canvas-log-error" role="alert">{editError}</p>}
          <button type="submit" className="btn small primary" disabled={busy || !name.trim()}>保存</button>
        </form>
      </CanvasToolDialog>
    </aside>
  )
})
