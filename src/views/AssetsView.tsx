import { useMemo, useState } from 'react'
import { useWorkbench } from '../store'
import type { Asset } from '../types'

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

export function AssetsView() {
  const {
    assets,
    imageCache,
    importAsset,
    updateAsset,
    trashAsset,
    restoreAsset,
    purgeAsset,
    attachAssetAsReference,
    pickImageFiles,
  } = useWorkbench()

  const [pathInput, setPathInput] = useState('')
  const [nameInput, setNameInput] = useState('')
  const [folderInput, setFolderInput] = useState('')
  const [viewMode, setViewMode] = useState<'active' | 'trash'>('active')
  const [folderFilter, setFolderFilter] = useState<string>('all')
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState<Asset | null>(null)
  const [editName, setEditName] = useState('')
  const [editFolder, setEditFolder] = useState('')

  const activeAssets = useMemo(
    () => assets.filter((a) => a.deletedAt === null),
    [assets],
  )
  const trashedAssets = useMemo(
    () => assets.filter((a) => a.deletedAt !== null),
    [assets],
  )

  const folders = useMemo(() => {
    const set = new Set<string>()
    for (const a of activeAssets) {
      if (a.folder) set.add(a.folder)
    }
    return [...set]
  }, [activeAssets])

  const visible = useMemo(() => {
    const source = viewMode === 'active' ? activeAssets : trashedAssets
    const q = query.trim().toLowerCase()
    return source.filter((a) => {
      if (viewMode === 'active' && folderFilter !== 'all' && a.folder !== folderFilter) {
        return false
      }
      if (!q) return true
      return (
        a.name.toLowerCase().includes(q) ||
        a.folder.toLowerCase().includes(q) ||
        a.path.toLowerCase().includes(q)
      )
    })
  }, [viewMode, activeAssets, trashedAssets, folderFilter, query])

  async function handleImport(e: React.FormEvent) {
    e.preventDefault()
    const ok = await importAsset({
      path: pathInput,
      name: nameInput.trim() ? nameInput : undefined,
      folder: folderInput,
    })
    if (ok) {
      setPathInput('')
      setNameInput('')
    }
  }

  function beginEdit(a: Asset) {
    setEditing(a)
    setEditName(a.name)
    setEditFolder(a.folder)
  }

  async function handleUpdate(e: React.FormEvent) {
    e.preventDefault()
    if (!editing) return
    const ok = await updateAsset(editing.id, {
      name: editName,
      folder: editFolder,
    })
    if (ok) setEditing(null)
  }

  return (
    <div className="split-grid">
      <section className="card">
        <h2>导入本地图片素材</h2>
        <p className="muted">
          只登记本地文件索引与尺寸元数据，不复制或覆盖原文件；支持中文目录与文件名。
        </p>
        <form onSubmit={handleImport} className="stack">
          <div className="field">
            <div className="row between">
              <span>本地图片绝对路径</span>
              <button
                type="button"
                className="btn small primary"
                onClick={async () => {
                  const picked = await pickImageFiles(true)
                  if (picked.length === 1) {
                    setPathInput(picked[0])
                  } else if (picked.length > 1) {
                    for (const p of picked) {
                      await importAsset({ path: p, folder: folderInput })
                    }
                  }
                }}
              >
                浏览本地图片（支持多选直接导入）…
              </button>
            </div>
            <input
              value={pathInput}
              onChange={(e) => setPathInput(e.target.value)}
              placeholder="例如：D:\商品素材\主图01.png"
              required
            />
          </div>
          <div className="two-col">
            <label className="field">
              <span>显示名称（留空则取文件名）</span>
              <input
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                placeholder="主图01.png"
              />
            </label>
            <label className="field">
              <span>所属文件夹分类</span>
              <input
                value={folderInput}
                onChange={(e) => setFolderInput(e.target.value)}
                placeholder="例如：护肤品 / 春季"
              />
            </label>
          </div>
          <button type="submit" className="btn primary">
            导入素材库
          </button>
        </form>

        {editing && (
          <form onSubmit={handleUpdate} className="stack" style={{ marginTop: 12 }}>
            <h2>重命名 / 移动分类</h2>
            <label className="field">
              <span>素材名称</span>
              <input
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                required
              />
            </label>
            <label className="field">
              <span>文件夹分类</span>
              <input
                value={editFolder}
                onChange={(e) => setEditFolder(e.target.value)}
              />
            </label>
            <div className="row">
              <button type="submit" className="btn primary">
                保存
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => setEditing(null)}
              >
                取消
              </button>
            </div>
          </form>
        )}
      </section>

      <section className="card">
        <div className="row between">
          <div className="segmented">
            <button
              type="button"
              className={viewMode === 'active' ? 'active' : ''}
              onClick={() => setViewMode('active')}
            >
              素材库（{activeAssets.length}）
            </button>
            <button
              type="button"
              className={viewMode === 'trash' ? 'active' : ''}
              onClick={() => setViewMode('trash')}
            >
              回收站（{trashedAssets.length}）
            </button>
          </div>
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索名称、分类或路径…"
          />
        </div>

        {viewMode === 'active' && folders.length > 0 && (
          <div className="chips">
            <button
              type="button"
              className={`btn small ${folderFilter === 'all' ? 'primary' : ''}`}
              onClick={() => setFolderFilter('all')}
            >
              全部分类
            </button>
            {folders.map((f) => (
              <button
                key={f}
                type="button"
                className={`btn small ${folderFilter === f ? 'primary' : ''}`}
                onClick={() => setFolderFilter(f)}
              >
                {f}
              </button>
            ))}
          </div>
        )}

        {visible.length === 0 ? (
          <p className="muted">
            {viewMode === 'active' ? '当前没有素材。' : '回收站为空。'}
          </p>
        ) : (
          <ul className="task-list">
            {visible.map((a) => (
              <li key={a.id} className="task-item">
                <div className="row between">
                  <div className="row">
                    {imageCache[a.path] && (
                      <img src={imageCache[a.path]} alt={a.name} className="thumb" />
                    )}
                    <div>
                      <strong>{a.name}</strong>
                      {a.folder && <span className="badge ok">{a.folder}</span>}
                      <div className="muted mono">{a.path}</div>
                      <div className="muted">
                        {a.width && a.height ? `${a.width}×${a.height} · ` : ''}
                        {formatSize(a.size)}
                      </div>
                    </div>
                  </div>
                  <div className="row">
                    {viewMode === 'active' ? (
                      <>
                        <button
                          type="button"
                          className="btn small primary"
                          onClick={() => attachAssetAsReference(a)}
                        >
                          设为图生图参考
                        </button>
                        <button
                          type="button"
                          className="btn small"
                          onClick={() => beginEdit(a)}
                        >
                          编辑
                        </button>
                        <button
                          type="button"
                          className="btn small danger"
                          onClick={() => trashAsset(a.id)}
                        >
                          移入回收站
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          className="btn small primary"
                          onClick={() => restoreAsset(a.id)}
                        >
                          恢复
                        </button>
                        <button
                          type="button"
                          className="btn small danger"
                          onClick={() => purgeAsset(a.id)}
                        >
                          移除索引
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
