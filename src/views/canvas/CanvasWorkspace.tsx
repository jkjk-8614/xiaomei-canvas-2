import { lazy, Suspense, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type PointerEvent } from 'react'
import { api } from '../../api'
import { IconCanvas, IconDoc, IconFolder, IconLink, IconRefresh, IconShare, IconTray, IconX } from '../../components/NavIcons'
import { useWorkbench } from '../../store'
import type { CanvasFolder, CanvasProject, CanvasWorkspace as Workspace } from '../../types'
import { CanvasCardContent, CanvasProjectCover } from './images/CanvasThumbnail'
import { lastCanvasUse, readCanvasRecents, recordCanvasUse } from './canvasRecents'
import { downloadGraph, formatCanvasDate } from './graph/canvasGraph'
import './CanvasWorkspace.css'

const CanvasCollabDialog = lazy(() => import('./CanvasExtraPanels').then(module => ({ default: module.CanvasCollabDialog })))

type Edit =
  | { kind: 'new-folder' | 'new-canvas' }
  | { kind: 'rename-folder'; item: CanvasFolder }
  | { kind: 'rename-canvas' | 'move'; item: CanvasProject }

type CanvasDrag = {
  canvas: CanvasProject
  pointerId: number
  startX: number
  startY: number
  x: number
  y: number
  active: boolean
}

function positionDragGhost(ghost: HTMLDivElement | null, x: number, y: number) {
  if (!ghost) return
  const left = Math.max(0, Math.min(x + 12, window.innerWidth - ghost.offsetWidth - 8))
  const top = Math.max(0, Math.min(y + 12, window.innerHeight - ghost.offsetHeight - 8))
  ghost.style.transform = `translate(${left}px, ${top}px)`
}

export function CanvasWorkspace({ folderId, onFolderChange, onOpen }: {
  folderId: string | null
  onFolderChange: (id: string | null) => void
  onOpen: (canvas: CanvasProject) => void
}) {
  const [workspace, setWorkspace] = useState<Workspace | null>(null)
  const [trash, setTrash] = useState(false)
  const [edit, setEdit] = useState<Edit | null>(null)
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [selection, setSelection] = useState<Set<string> | null>(null)
  const [collabMode, setCollabMode] = useState<'join' | 'share' | null>(null)
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set())
  const [dragging, setDragging] = useState<CanvasProject | null>(null)
  const [dropFolderId, setDropFolderId] = useState<string | null>(null)
  const [arrival, setArrival] = useState<{ folderId: string; canvasId: string } | null>(null)
  const pushToast = useWorkbench((state) => state.pushToast)
  const treeId = useId()
  const request = useRef(0)
  const mutation = useRef(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const board = useRef<HTMLDivElement>(null)
  const root = useRef<HTMLElement>(null)
  const ghost = useRef<HTMLDivElement>(null)
  const drag = useRef<CanvasDrag | null>(null)
  const sweep = useRef<{ pointerId: number; x: number; y: number; active: boolean } | null>(null)
  useLayoutEffect(() => {
    const point = drag.current
    if (dragging && point) positionDragGhost(ghost.current, point.x, point.y)
  }, [dragging])
  const skipPointerClick = useRef(false)

  const refresh = useCallback(async () => {
    const id = ++request.current
    try {
      const data = await api.getCanvasWorkspace()
      if (request.current === id) {
        setWorkspace(data)
        return true
      }
    } catch (err) {
      if (request.current === id) setError(String(err))
    }
    return false
  }, [])

  useEffect(() => {
    const timer = window.setTimeout(() => void refresh(), 0)
    const onImport = () => void refresh()
    window.addEventListener('canvas-projects-imported', onImport)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('canvas-projects-imported', onImport)
    }
  }, [refresh])
  useEffect(() => {
    if (edit && !dialog.current?.open) dialog.current?.showModal()
    if (!edit && dialog.current?.open) dialog.current.close()
  }, [edit])

  const { folders, activeFolders, activeCanvases, byFolder, deletedFolders, deletedCanvases } = useMemo(() => {
    const folders = workspace?.folders ?? []
    const canvases = workspace?.canvases ?? []
    const activeFolders = folders.filter((folder) => folder.deletedAt === null)
    const byFolder = new Map<string, CanvasProject[]>(activeFolders.map((folder) => [folder.id, []]))
    const activeCanvases = canvases.filter((canvas) => canvas.deletedAt === null && byFolder.has(canvas.folderId))
    for (const canvas of activeCanvases) byFolder.get(canvas.folderId)?.push(canvas)
    return {
      folders, activeFolders, activeCanvases, byFolder,
      deletedFolders: folders.filter((item) => item.deletedAt !== null),
      deletedCanvases: canvases.filter((item) => item.deletedAt !== null),
    }
  }, [workspace])
  const folder = activeFolders.find((item) => item.id === folderId)
  const defaultFolder = activeFolders.find((item) => item.id === 'default') ?? activeFolders[0]
  const recent = useMemo(() => {
    const times = readCanvasRecents()
    const sorted = [...activeCanvases].sort((a, b) => lastCanvasUse(b, times) - lastCanvasUse(a, times))
    return { times, sorted, titles: new Map(activeFolders.map(item => [item.id, item.title])) }
  }, [activeCanvases, activeFolders])
  const search = query.trim().toLocaleLowerCase()
  const projectCanvases = folder ? byFolder.get(folder.id) ?? [] : recent.sorted
  const visibleCanvases = search
    ? projectCanvases.filter((canvas) => canvas.title.toLocaleLowerCase().includes(search))
    : projectCanvases
  const showRecent = !folder && !search
  const selectedIds = selection ? visibleCanvases.filter(item => selection.has(item.id)).map(item => item.id) : []
  const allSelected = selectedIds.length > 0 && selectedIds.length === visibleCanvases.length
  const showProjects = !selection && showRecent && activeFolders.length > 0
  const sectionTitle = search ? '搜索结果' : folder ? '画布' : '最近使用'
  const deletedCount = deletedFolders.length + deletedCanvases.length

  function startEdit(next: Edit, initialValue = '') {
    setError('')
    setValue(initialValue)
    setEdit(next)
  }

  async function mutate(action: () => Promise<void>, onRefreshed?: () => void) {
    if (mutation.current) return
    mutation.current = true
    setBusy(true)
    setError('')
    try {
      await action()
      setEdit(null)
      if (await refresh()) onRefreshed?.()
    } catch (err) {
      setError(String(err))
    } finally {
      mutation.current = false
      setBusy(false)
    }
  }

  function trashSelected() {
    if (!selectedIds.length || !window.confirm(`将选中的 ${selectedIds.length} 张画布移入回收站？30 天内可恢复。`)) return
    void mutate(async () => {
      await api.trashCanvases(selectedIds)
      setSelection(null)
      pushToast({ tone: 'success', title: `${selectedIds.length} 张画布已移入回收站`, body: '30 天内可在回收站恢复。' })
    })
  }

  function selectFolder(id: string | null) {
    setSelection(null)
    onFolderChange(id)
    setTrash(false)
    setQuery('')
    setArrival(null)
    board.current?.scrollTo({ top: 0 })
  }

  function moveCanvas(canvas: CanvasProject, targetId: string) {
    const target = activeFolders.find((item) => item.id === targetId)
    if (!target || canvas.folderId === targetId) return
    const fromMenu = edit?.kind === 'move'
    void mutate(
      () => api.manageCanvas(canvas.id, { kind: 'move', folderId: target.id }),
      () => {
        setArrival({ folderId: target.id, canvasId: canvas.id })
        pushToast({ tone: 'success', title: '画布已移动', body: `「${canvas.title}」已移到「${target.title}」` })
        if (fromMenu) root.current?.querySelector<HTMLButtonElement>(
          `.workspace-folder[data-workspace-folder="${CSS.escape(target.id)}"] .workspace-folder-title`,
        )?.focus()
      },
    )
  }

  function startSweep(event: PointerEvent<HTMLDivElement>) {
    skipPointerClick.current = false
    if (busy || event.pointerType !== 'mouse' || event.button !== 0) return
    // Capture on the label so a stationary click still toggles its checkbox.
    const target = (event.target as Element).closest('.workspace-selectable') ?? event.currentTarget
    target.setPointerCapture(event.pointerId)
    sweep.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, active: false }
  }

  function trackSweep(event: PointerEvent<HTMLDivElement>) {
    const current = sweep.current
    if (!current || current.pointerId !== event.pointerId || busy || !selection) return
    const dx = event.clientX - current.x
    const dy = event.clientY - current.y
    const distance = Math.hypot(dx, dy)
    if (!current.active && distance < 5) return
    current.active = true
    skipPointerClick.current = true
    // Sample between events so fast strokes also cover the intervening cards.
    const steps = Math.max(1, Math.ceil(distance / 16))
    const hits = new Set<string>()
    for (let i = 0; i <= steps; i++) {
      const tile = document.elementFromPoint(current.x + dx * i / steps, current.y + dy * i / steps)
        ?.closest<HTMLElement>('[data-sweep-id]')
      if (tile?.dataset.sweepId && event.currentTarget.contains(tile) && !selection.has(tile.dataset.sweepId)) {
        hits.add(tile.dataset.sweepId)
      }
    }
    current.x = event.clientX
    current.y = event.clientY
    if (hits.size) setSelection(previous => previous && new Set([...previous, ...hits]))
  }

  function endSweep(event: PointerEvent) {
    if (sweep.current?.pointerId === event.pointerId) sweep.current = null
  }

  function startDrag(event: PointerEvent<HTMLButtonElement>, canvas: CanvasProject) {
    skipPointerClick.current = false
    if (busy || activeFolders.length < 2 || event.button !== 0 || !event.isPrimary || event.pointerType === 'touch') return
    // In-app dragging uses pointer capture so Tauri can handle files dropped from Explorer.
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = {
      canvas, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY,
      x: event.clientX, y: event.clientY, active: false,
    }
  }

  function findDropFolder(event: PointerEvent, canvas: CanvasProject) {
    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-workspace-folder]')
    const id = target?.dataset.workspaceFolder
    return id && id !== canvas.folderId && root.current?.contains(target) ? id : null
  }

  function trackDrag(event: PointerEvent) {
    const current = drag.current
    if (!current || current.pointerId !== event.pointerId) return
    if (!current.active) {
      if (Math.hypot(event.clientX - current.startX, event.clientY - current.startY) < 5) return
      current.active = true
      skipPointerClick.current = true
      setDragging(current.canvas)
      setArrival(null)
    }
    current.x = event.clientX
    current.y = event.clientY
    positionDragGhost(ghost.current, current.x, current.y)
    setDropFolderId(findDropFolder(event, current.canvas))
  }

  function clearDrag(pointerId?: number) {
    if (!drag.current || (pointerId !== undefined && drag.current.pointerId !== pointerId)) return
    drag.current = null
    setDragging(null)
    setDropFolderId(null)
  }

  function finishDrag(event: PointerEvent) {
    const current = drag.current
    if (!current || current.pointerId !== event.pointerId) return
    const target = current.active ? findDropFolder(event, current.canvas) : null
    clearDrag(event.pointerId)
    if (target) moveCanvas(current.canvas, target)
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    if (!edit || busy) return
    if (edit.kind === 'move') {
      moveCanvas(edit.item, value)
      return
    }
    void mutate(async () => {
      const title = value.trim()
      switch (edit.kind) {
        case 'new-folder': {
          const id = await api.manageCanvasFolder({ kind: 'create', title })
          if (id) selectFolder(id)
          break
        }
        case 'new-canvas': {
          const time = new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
          const created = await api.createCanvas({ title: title || `智能画布 ${time}`, folderId: (folder ?? defaultFolder)?.id })
          recordCanvasUse(created.id)
          setQuery('')
          break
        }
        case 'rename-folder':
          await api.manageCanvasFolder({ kind: 'rename', id: edit.item.id, title })
          break
        case 'rename-canvas':
          await api.renameCanvas(edit.item.id, title)
          break
      }
    })
  }

  function renderDeleted(item: CanvasFolder | CanvasProject, type: 'folder' | 'canvas') {
    const source = 'folderId' in item ? folders.find((entry) => entry.id === item.folderId)?.title : ''
    function apply(kind: 'restore' | 'purge') {
      if (kind === 'purge' && !window.confirm(`彻底删除「${item.title}」？此操作无法撤销。`)) return
      void mutate(async () => {
        if (type === 'folder') await api.manageCanvasFolder({ kind, id: item.id })
        else await api.manageCanvas(item.id, { kind })
      })
    }
    return (
      <article key={item.id} className="workspace-card workspace-deleted-card">
        <span className="workspace-tag">{type === 'folder' ? '项目' : '智能画布'}</span>
        <strong>{item.title}</strong>
        <small>{source && `${source} · `}{formatCanvasDate(item.deletedAt ?? 0)}</small>
        <div className="workspace-trash-actions">
          <button disabled={busy} onClick={() => apply('restore')}>恢复</button>
          <button disabled={busy} onClick={() => apply('purge')}>彻底删除</button>
        </div>
      </article>
    )
  }

  const editTitle = edit && {
    'new-folder': '新建项目',
    'new-canvas': '新建画布',
    'rename-folder': '重命名项目',
    'rename-canvas': '重命名画布',
    move: '移动到其他项目',
  }[edit.kind]

  return (
    <section ref={root} className="canvas-workspace" aria-label="画布项目" data-dragging={Boolean(dragging)}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && drag.current) {
          event.preventDefault()
          clearDrag()
        }
      }}>
      <aside className="workspace-projects">
        <header>
          <strong>画布库</strong>
        </header>
        <button type="button" className="workspace-home"
          aria-current={!folder && !trash ? 'page' : undefined} onClick={() => selectFolder(null)}>
          <IconCanvas size={16} /> 全部画布
        </button>
        <div className="workspace-project-heading">
          <span>项目</span>
          <button type="button" className="workspace-icon" aria-label="新建项目" disabled={busy || !workspace}
            title="新建项目" onClick={() => startEdit({ kind: 'new-folder' })}>＋</button>
        </div>
        <nav aria-label="项目列表" className="workspace-folders">
          {activeFolders.map((item) => {
            const members = byFolder.get(item.id) ?? []
            const isExpanded = expanded.has(item.id)
            const selected = item.id === folder?.id && !trash
            const childrenId = `${treeId}-${item.id}`
            return (
              <div key={item.id}>
                <div className={`workspace-folder${selected ? ' selected' : ''}`}
                  data-workspace-folder={item.id} data-drop-target={dropFolderId === item.id}>
                  <button type="button" className="workspace-project-action workspace-expand"
                    aria-label={`${isExpanded ? '收起' : '展开'}项目 ${item.title}`}
                    aria-expanded={isExpanded} aria-controls={childrenId}
                    onClick={() => setExpanded((previous) => {
                      const next = new Set(previous)
                      if (next.has(item.id)) next.delete(item.id)
                      else next.add(item.id)
                      return next
                    })}><span aria-hidden="true" /></button>
                  <button type="button" className="workspace-folder-title" title={item.title}
                    aria-current={selected ? 'page' : undefined} onClick={() => selectFolder(item.id)}>
                    <IconFolder size={15} />
                    <span>{item.title}</span>
                    <small>{members.length}</small>
                  </button>
                  <button type="button" className="workspace-project-action" aria-label={`重命名项目 ${item.title}`}
                    disabled={busy} onClick={() => startEdit({ kind: 'rename-folder', item }, item.title)}>✎</button>
                  {item.id === 'default' ? <span className="workspace-project-action-space" aria-hidden="true" /> : <button type="button" className="workspace-project-action"
                    aria-label={`删除项目 ${item.title}`} disabled={busy}
                    onClick={() => {
                      if (window.confirm(`将项目「${item.title}」及其中的画布移入回收站？`)) {
                        void mutate(async () => {
                          await api.manageCanvasFolder({ kind: 'trash', id: item.id })
                          if (folder?.id === item.id) selectFolder(null)
                        })
                      }
                    }}><IconX /></button>}
                </div>
                <div id={childrenId} className="workspace-folder-children" hidden={!isExpanded}>
                  {isExpanded && (members.length ? members.map((canvas) => (
                    <button type="button" key={canvas.id} className="workspace-child" title={canvas.title}
                      disabled={busy} onClick={() => onOpen(canvas)}><IconDoc size={14} /><span>{canvas.title}</span></button>
                  )) : <small>暂无画布</small>)}
                </div>
              </div>
            )
          })}
        </nav>
        <footer>
          <button type="button" aria-current={trash ? 'page' : undefined}
            onClick={() => { setSelection(null); setTrash(true); board.current?.scrollTo({ top: 0 }) }}>
            <IconTray /> 回收站 <small>{deletedCount}</small>
          </button>
        </footer>
      </aside>
      <div className="workspace-main">
        <header className="nx-workspace-toolbar">
          <h1>{trash ? '回收站' : (folder?.title ?? '全部画布')}
            {!trash && workspace && <small>
              {showProjects ? `${activeFolders.length} 个项目 · ` : ''}
              {folder || search ? visibleCanvases.length : activeCanvases.length} 张画布
            </small>}
          </h1>
          <div className="nx-workspace-toolbar-actions">
            {trash ? <button type="button" className="workspace-icon" aria-label="关闭回收站" onClick={() => setTrash(false)}><IconX /></button> : <>
              <input type="search" className="workspace-search" aria-label="搜索画布" placeholder="搜索画布"
                disabled={!workspace || busy} value={query} onChange={(event) => {
                  if (selection) setSelection(new Set())
                  setQuery(event.target.value)
                  setArrival(null)
                  board.current?.scrollTo({ top: 0 })
                }} />
              {selection ? <>
                <span role="status">已选 {selectedIds.length} 张</span>
                <button type="button" className="btn small" disabled={busy || !visibleCanvases.length}
                  onClick={() => setSelection(new Set(allSelected ? [] : visibleCanvases.map(item => item.id)))}>
                  {allSelected ? '取消全选' : search ? '全选搜索结果' : '全选'}
                </button>
                <button type="button" className="btn small workspace-danger" disabled={busy || !selectedIds.length}
                  onClick={trashSelected}>删除所选</button>
                <button type="button" className="btn small" disabled={busy} onClick={() => setSelection(null)}>取消</button>
              </> : <>
                <button type="button" className="btn small" disabled={busy || !visibleCanvases.length}
                  onClick={() => setSelection(new Set())}>批量删除</button>
                <button type="button" className="btn small" title="加入协同画布"
                  onClick={() => setCollabMode('join')}><IconLink size={14} /> 加入协同</button>
                <button type="button" className="workspace-icon" aria-label="分享画布" title="分享画布"
                  onClick={() => setCollabMode('share')}><IconShare size={15} /></button>
                <button type="button" className="workspace-icon" aria-label="刷新画布" title="刷新画布" disabled={busy}
                  onClick={() => { setError(''); void refresh() }}><IconRefresh size={15} /></button>
                <button type="button" className="workspace-primary" disabled={busy || !defaultFolder}
                  onClick={() => startEdit({ kind: 'new-canvas' })}>＋ 新建画布</button>
              </>}
            </>}
          </div>
        </header>
        {error && !edit && <div className="workspace-error" role="alert">{error}</div>}
        <div ref={board} className={`workspace-board ${trash ? 'workspace-trash' : ''}`}>
          {trash ? <>
            <div className="workspace-trash-note">回收站中的项目和画布会在 30 天后自动清理。</div>
            {deletedCount === 0 && <div className="workspace-empty">回收站为空</div>}
            <div className="workspace-grid">
              {deletedFolders.map((item) => renderDeleted(item, 'folder'))}
              {deletedCanvases.map((item) => renderDeleted(item, 'canvas'))}
            </div>
          </> : workspace === null ? (
            <div className="workspace-empty">{error ? '画布读取失败' : '正在读取画布'}</div>
          ) : <>
            {showProjects && <section className="workspace-library-section" aria-label="项目">
              <h2>项目</h2>
              <div className="workspace-grid">
                {activeFolders.map((item) => {
                  const members = byFolder.get(item.id) ?? []
                  return (
                    <button type="button" className="workspace-tile-open workspace-project-tile" key={item.id}
                      data-workspace-folder={item.id} data-drop-target={dropFolderId === item.id}
                      data-arrived={arrival?.folderId === item.id} title={item.title} onClick={() => selectFolder(item.id)}>
                      <CanvasProjectCover graphJson={members[0]?.graphJson} stacked={members.length > 1} />
                      <strong className="workspace-tile-title">{item.title}</strong>
                      <small className="workspace-tile-meta">{members.length} 张画布</small>
                    </button>
                  )
                })}
              </div>
            </section>}
            {visibleCanvases.length ? <section className="workspace-library-section"
              aria-label={sectionTitle}>
              {(search || !folder) && <h2>{sectionTitle}</h2>}
              <div className="workspace-grid" {...(selection && {
                onPointerDown: startSweep,
                onPointerMove: trackSweep,
                onPointerUp: (event) => { trackSweep(event); endSweep(event) },
                onPointerCancel: endSweep,
                onLostPointerCapture: endSweep,
                onClickCapture: (event) => {
                  if (event.detail > 0 && skipPointerClick.current) event.preventDefault()
                },
              })}>
                {visibleCanvases.map((item) => {
                  const content = <CanvasCardContent canvas={item}
                    project={showRecent ? recent.titles.get(item.folderId) : undefined}
                    timestamp={showRecent ? lastCanvasUse(item, recent.times) : item.updatedAt} />
                  if (selection) return (
                    <label key={item.id} data-sweep-id={item.id} className="workspace-tile workspace-tile-open workspace-selectable">
                      <input type="checkbox" checked={selection.has(item.id)} disabled={busy}
                        aria-label={item.title} onChange={event => {
                          const next = new Set(selection)
                          if (event.target.checked) next.add(item.id)
                          else next.delete(item.id)
                          setSelection(next)
                        }} />
                      {content}
                    </label>
                  )
                  return (
                    <article className="workspace-tile" key={item.id} data-drag-source={dragging?.id === item.id}
                      data-arrived={arrival?.canvasId === item.id}>
                      <button type="button" className="workspace-tile-open workspace-canvas-open" disabled={busy}
                        aria-label={item.title} title={activeFolders.length > 1 ? `${item.title}\n拖到项目可移动画布` : item.title}
                        data-can-drag={activeFolders.length > 1}
                        onPointerDown={(event) => startDrag(event, item)}
                        onPointerMove={trackDrag} onPointerUp={finishDrag}
                        onPointerCancel={(event) => clearDrag(event.pointerId)}
                        onLostPointerCapture={(event) => clearDrag(event.pointerId)}
                        onClick={(event) => {
                          if (event.detail > 0 && skipPointerClick.current) {
                            skipPointerClick.current = false
                            return
                          }
                          onOpen(item)
                        }}>
                        {content}
                      </button>
                      <details className="workspace-card-menu" onBlur={(event) => {
                        if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false
                      }}>
                        <summary aria-label={`${item.title} 的操作`}>···</summary>
                        <div>
                          <button type="button" disabled={busy} onClick={() => startEdit({ kind: 'rename-canvas', item }, item.title)}>重命名</button>
                          <button type="button" onClick={() => downloadGraph(item.title, item.graphJson)}>导出画布</button>
                          <button type="button" disabled={busy || activeFolders.length < 2} onClick={() => {
                            startEdit({ kind: 'move', item }, activeFolders.find((entry) => entry.id !== item.folderId)?.id)
                          }}>移动到其他项目</button>
                          <button type="button" className="workspace-danger" disabled={busy}
                            onClick={() => void mutate(() => api.manageCanvas(item.id, { kind: 'trash' }))}>删除</button>
                        </div>
                      </details>
                    </article>
                  )
                })}
              </div>
            </section> : (
              <div className={`workspace-empty${showProjects ? ' workspace-empty-compact' : ''}`}>
                <span className="workspace-empty-icon" aria-hidden="true"><IconCanvas size={20} /></span>
                <strong>{search ? '没有匹配的画布' : '暂无画布'}</strong>
                {!search && <button type="button" className="workspace-primary" disabled={busy || !defaultFolder}
                  onClick={() => startEdit({ kind: 'new-canvas' })}>＋ 新建画布</button>}
              </div>
            )}
          </>}
        </div>
      </div>
      <div ref={ghost} className="workspace-drag-ghost" hidden={!dragging} aria-hidden="true">
        <IconCanvas size={16} /><span>{dragging?.title}</span>
      </div>
      <dialog ref={dialog} className="workspace-dialog" aria-labelledby="workspace-dialog-title"
        onCancel={(event) => { event.preventDefault(); if (!busy) setEdit(null) }}>
        {edit && <form onSubmit={submit}>
          <strong id="workspace-dialog-title">{editTitle}</strong>
          {edit.kind === 'move' ? (
            <select aria-label="目标项目" value={value} onChange={(event) => setValue(event.target.value)} disabled={busy}>
              {activeFolders.filter((item) => item.id !== edit.item.folderId).map((item) => (
                <option key={item.id} value={item.id}>{item.title}</option>
              ))}
            </select>
          ) : (
            <input autoFocus aria-label="名称" placeholder={edit.kind === 'new-canvas' ? '画布名称（可留空）' : '名称'}
              value={value} disabled={busy} onChange={(event) => setValue(event.target.value)} />
          )}
          {error && <div className="workspace-error" role="alert">{error}</div>}
          <div className="workspace-trash-actions">
            <button type="submit" className="workspace-primary"
              disabled={busy || (edit.kind !== 'new-canvas' && !value.trim())}>
              {edit.kind.startsWith('new') ? '创建' : '确认'}
            </button>
            <button type="button" disabled={busy} onClick={() => { setError(''); setEdit(null) }}>取消</button>
          </div>
        </form>}
      </dialog>
      {collabMode && <Suspense fallback={<p role="status">正在打开协作面板…</p>}>
        <CanvasCollabDialog
          key={collabMode}
          open
          mode={collabMode}
          canvases={visibleCanvases}
          onClose={() => setCollabMode(null)}
        />
      </Suspense>}
    </section>
  )
}
