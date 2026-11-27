import { memo, useEffect, useImperativeHandle, useMemo, useRef, useState, type RefObject } from 'react'
import { api } from '../api'
import { IconEdit, IconFolderAdd, IconImage, IconLibrary, IconTrash, IconX } from '../components/NavIcons'
import { useWorkbench } from '../store'
import type { Asset } from '../types'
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
  const [source, setSource] = useState('local')
  const [newest, setNewest] = useState(true)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [edit, setEdit] = useState<Edit | null>(null)
  const [name, setName] = useState('')
  const [editError, setEditError] = useState('')
  const editDialog = useRef<HTMLDialogElement>(null)
  const generatedPaths = useMemo(() => new Set(tasks.flatMap((task) => task.resultPaths)), [tasks])
  const active = useMemo(() => assets.filter(({ deletedAt }) => deletedAt === null), [assets])
  const folderNames = useMemo(
    () => Array.from(new Set([...folders, ...active.flatMap((asset) => asset.folder ? [asset.folder] : [])]))
      .sort((left, right) => left.localeCompare(right, 'zh-CN')),
    [folders, active],
  )
  const visible = useMemo(
    () => active.filter((asset) => (!folder || asset.folder === folder)
      && (source === 'local' || generatedPaths.has(asset.path)))
      .sort((left, right) => (newest ? -1 : 1) * ((left.updatedAt ?? left.importedAt) - (right.updatedAt ?? right.importedAt))
        || left.name.localeCompare(right.name, 'zh-CN')),
    [active, folder, source, generatedPaths, newest],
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

  async function saveImage(path: string) {
    if (busy) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const saved = await api.saveCanvasAsset(path, folder)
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
        const next = name.trim()
        await api.saveAssetFolder(next, edit.previous)
        setFolders((items) => [...items.filter((item) => item !== edit.previous), next])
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
        <button type="button" className="btn small canvas-panel-close" aria-label="关闭收藏库" onClick={onClose}><IconX size={15} /></button>
      </header>
      <div className="canvas-assets-tab">图片资产</div>
      <div className="canvas-assets-controls">
        <div>
          <select aria-label="图片来源" value={source} onChange={(event) => setSource(event.target.value)}>
            <option value="local">本地素材</option>
            <option value="generated">生成图片</option>
          </select>
          <button type="button" className="btn small" aria-label={newest ? '修改日期从新到旧，点击反转' : '修改日期从旧到新，点击反转'}
            onClick={() => setNewest((value) => !value)}>⇅ 修改日期 {newest ? '↓' : '↑'}</button>
        </div>
        <div>
          <select aria-label="素材文件夹" value={folder} onChange={(event) => setFolder(event.target.value)}>
            <option value="">全部上传</option>
            {folderNames.map((item) => <option key={item} value={item}>{item}</option>)}
          </select>
          <button type="button" className="btn small canvas-asset-icon" aria-label="新建素材文件夹" disabled={busy}
            onClick={() => beginEdit({ kind: 'folder' })}><IconFolderAdd /></button>
          <button type="button" className="btn small canvas-asset-icon" aria-label="重命名素材文件夹" disabled={busy || !folder}
            onClick={() => beginEdit({ kind: 'folder', previous: folder })}><IconEdit /></button>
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
                  <button type="button" className="btn small canvas-asset-icon" aria-label={`移入回收站 ${asset.name}`}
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
