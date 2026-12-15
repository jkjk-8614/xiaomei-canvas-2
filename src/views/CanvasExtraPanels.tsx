import { useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../api'
import { useDialogLightDismiss } from '../components/dialogLightDismiss'
import {
  IconCheck,
  IconDownload,
  IconEdit,
  IconLink,
  IconPlus,
  IconSearch,
  IconShare,
  IconStar,
  IconTrash,
  IconUpload,
  IconUsers,
  IconX,
} from '../components/NavIcons'
import { useWorkbench } from '../store'
import type { CanvasProject } from '../types'
import { downloadGraph } from './canvasGraph'
import { CanvasBotDrawer } from './CanvasBotDrawer'
import { PromptGroupBar } from './PromptGroupBar'
import {
  buildGroupRenameUpdate,
  importPromptFiles,
  mergePromptTemplates,
  type PromptLibraryScope,
  type UnifiedPromptTemplate,
} from './promptLibraryData'
import {
  FAVORITES_GROUP_KEY,
  promoteTemplateInOrder,
  removeGroupFromOrder,
  renameGroupInOrder,
  reorderVisibleItems,
  saveGroupOrder,
  saveTemplateOrder,
  setBuiltinPromptFavorite,
  sortPromptGroups,
  sortPromptTemplates,
  toggleBuiltinPromptFavorite,
  usePromptLibraryPrefs,
} from './promptLibraryPrefs'
import { useVerticalListReorder } from './useListReorder'
import './CanvasExtraPanels.css'

export { CanvasBotDrawer as CanvasAgentDrawer }

type PromptDisplayItem = UnifiedPromptTemplate

const COLLAB_NAME_KEY = 'xm_canvas_collab_display_name'

export function CanvasPromptQuickPanel({
  onInsertPromptNode,
  onClose,
}: {
  onInsertPromptNode: (title: string, body: string) => void
  onClose: () => void
}) {
  const { prompts, createPromptTemplate, updatePromptTemplate, deletePromptTemplate, refreshPrompts, pushToast } = useWorkbench()
  const prefs = usePromptLibraryPrefs()
  const [libraryScope, setLibraryScope] = useState<PromptLibraryScope>('all')
  const [query, setQuery] = useState('')
  const [activeGroup, setActiveGroup] = useState('')
  const [selectedId, setSelectedId] = useState('')
  const [editingMode, setEditingMode] = useState<'view' | 'create' | 'edit'>('view')
  const [draftTitle, setDraftTitle] = useState('')
  const [draftCategory, setDraftCategory] = useState('电商视觉')
  const [draftBody, setDraftBody] = useState('')
  const [draftFavorite, setDraftFavorite] = useState(false)
  const [saving, setSaving] = useState(false)
  const importInputRef = useRef<HTMLInputElement>(null)

  const allItems: PromptDisplayItem[] = useMemo(
    () => mergePromptTemplates(prompts, libraryScope, prefs.builtinFavoriteIds),
    [prompts, libraryScope, prefs.builtinFavoriteIds],
  )

  const favoriteCount = useMemo(
    () => allItems.filter((item) => item.favorite).length,
    [allItems],
  )

  const customGroupNames = useMemo(
    () => [...new Set(prompts.flatMap((item) => [item.category, ...item.tags].map((v) => v?.trim() ?? '').filter(Boolean)))],
    [prompts],
  )

  const sortedGroups = useMemo(() => {
    const counts = new Map<string, number>()
    for (const item of allItems) {
      const cat = item.category || item.tags[0] || '未分组'
      counts.set(cat, (counts.get(cat) ?? 0) + 1)
    }
    return sortPromptGroups([...counts.entries()], prefs.groupOrder)
  }, [allItems, prefs.groupOrder])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    const matched = allItems.filter((item) => {
      if (activeGroup === FAVORITES_GROUP_KEY) {
        if (!item.favorite) return false
      } else if (activeGroup && item.category !== activeGroup && !item.tags.includes(activeGroup)) {
        return false
      }
      if (!q) return true
      return (
        item.title.toLowerCase().includes(q) ||
        item.body.toLowerCase().includes(q) ||
        item.description?.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        item.tags.some((tag) => tag.toLowerCase().includes(q))
      )
    })
    return sortPromptTemplates(matched, prefs.templateOrder)
  }, [allItems, activeGroup, query, prefs.templateOrder])

  const activeItem =
    filtered.find((item) => item.id === selectedId) ??
    filtered[0] ??
    null

  const filteredIds = useMemo(() => filtered.map((item) => item.id), [filtered])
  const titleById = useMemo(
    () => new Map(filtered.map((item) => [item.id, item.title])),
    [filtered],
  )

  const {
    setListEl: setCardListEl,
    draggingKey: draggingCardId,
    announcement: cardReorderAnnouncement,
    shouldSuppressClick: shouldSuppressCardClick,
    bindItem: bindCardItem,
  } = useVerticalListReorder({
    keys: filteredIds,
    disabled: saving,
    getLabel: (id) => titleById.get(id) ?? '模板',
    onMove: (fromIndex, toIndex) => {
      const nextOrder = reorderVisibleItems(prefs.templateOrder, filteredIds, fromIndex, toIndex)
      saveTemplateOrder(nextOrder)
    },
  })

  function startCreate() {
    setDraftTitle('')
    setDraftCategory(activeGroup && activeGroup !== FAVORITES_GROUP_KEY ? activeGroup : '电商视觉')
    setDraftBody('')
    setDraftFavorite(activeGroup === FAVORITES_GROUP_KEY)
    setEditingMode('create')
  }

  function startEdit(item: PromptDisplayItem) {
    setDraftTitle(item.title)
    setDraftCategory(item.category)
    setDraftBody(item.body)
    setDraftFavorite(item.favorite)
    setEditingMode('edit')
  }

  async function toggleFavorite(item: PromptDisplayItem) {
    if (saving) return
    if (item.builtin) {
      const nextFav = toggleBuiltinPromptFavorite(item.id)
      pushToast({
        title: nextFav ? '已收藏提示词' : '已取消收藏',
        body: item.title,
        tone: 'success',
      })
      return
    }
    setSaving(true)
    try {
      const nextFav = !item.favorite
      const updated = await updatePromptTemplate(item.id, {
        title: item.title,
        body: item.body,
        negativeBody: item.negativeBody,
        description: item.description,
        parameters: item.parameters,
        category: item.category,
        favorite: nextFav,
        tags: item.tags,
      })
      if (updated) {
        if (nextFav) promoteTemplateInOrder(item.id)
        pushToast({
          title: nextFav ? '已收藏提示词' : '已取消收藏',
          body: item.title,
          tone: 'success',
        })
      }
    } finally {
      setSaving(false)
    }
  }

  async function handleChangeGroup(from: string, to: string) {
    if (saving) return
    setSaving(true)
    try {
      const trimmedTo = to.trim()
      const affected = prompts.filter((item) => item.category === from || item.tags.includes(from))
      const results = await Promise.allSettled(
        affected.map((item) => api.updatePromptTemplate(item.id, buildGroupRenameUpdate(item, from, trimmedTo))),
      )
      await refreshPrompts()
      if (results.some((r) => r.status === 'rejected')) {
        pushToast({ title: '部分模板分组未更新', body: from, tone: 'error' })
        return
      }
      saveGroupOrder(
        trimmedTo ? renameGroupInOrder(prefs.groupOrder, from, trimmedTo) : removeGroupFromOrder(prefs.groupOrder, from),
      )
      if (activeGroup === from) setActiveGroup(trimmedTo)
      pushToast({
        title: trimmedTo ? '已重命名分组' : '已移除分组',
        body: trimmedTo ? `${from} → ${trimmedTo}` : from,
        tone: 'success',
      })
    } finally {
      setSaving(false)
    }
  }

  async function handleSaveTemplate(event: React.FormEvent) {
    event.preventDefault()
    if (!draftTitle.trim() || !draftBody.trim() || saving) return
    setSaving(true)
    try {
      if (editingMode === 'edit' && activeItem && !activeItem.builtin) {
        await updatePromptTemplate(activeItem.id, {
          negativeBody: activeItem.negativeBody,
          description: activeItem.description,
          parameters: activeItem.parameters,
          title: draftTitle.trim(),
          body: draftBody.trim(),
          category: draftCategory.trim() || '我的预设',
          favorite: draftFavorite,
          tags: [draftCategory.trim() || '我的预设'],
        })
        if (draftFavorite) promoteTemplateInOrder(activeItem.id)
        pushToast({ title: '已更新模板', body: draftTitle.trim(), tone: 'success' })
      } else {
        const created = await createPromptTemplate({
          title: draftTitle.trim(),
          body: draftBody.trim(),
          category: draftCategory.trim() || '我的预设',
          favorite: draftFavorite,
          tags: [draftCategory.trim() || '我的预设'],
        })
        if (created) {
          if (editingMode === 'edit' && activeItem?.builtin && draftFavorite) {
            setBuiltinPromptFavorite(activeItem.id, false)
          }
          if (draftFavorite) promoteTemplateInOrder(created.id)
          setSelectedId(created.id)
        }
        pushToast({ title: '已新建模板', body: draftTitle.trim(), tone: 'success' })
      }
      setEditingMode('view')
    } finally {
      setSaving(false)
    }
  }

  async function handleDeleteTemplate(item: PromptDisplayItem) {
    if (item.builtin) {
      pushToast({ title: '内置模板不可删除', body: '可点「编辑」另存为你自己的预设模板。', tone: 'success' })
      return
    }
    if (!window.confirm(`删除提示词模板「${item.title}」？`)) return
    await deletePromptTemplate(item.id)
    setSelectedId('')
  }

  async function handleImportFiles(files: FileList | null) {
    if (!files || !files.length || saving) return
    setSaving(true)
    try {
      const summary = await importPromptFiles(Array.from(files), prompts, createPromptTemplate)
      if (summary.imported.length > 0) {
        setLibraryScope('all')
        setActiveGroup('')
        setQuery('')
        setSelectedId(summary.imported[0].id)
        setEditingMode('view')
        const detail = [
          `已导入 ${summary.imported.length} 条`,
          summary.skippedDuplicates ? `跳过 ${summary.skippedDuplicates} 条重复` : '',
        ].filter(Boolean).join('，')
        pushToast({ title: '个人提示词已导入', body: detail, tone: 'success' })
      } else if (summary.skippedDuplicates > 0) {
        pushToast({ title: '未新增提示词', body: `跳过 ${summary.skippedDuplicates} 条重复模板`, tone: 'success' })
      } else {
        pushToast({ title: '未能识别提示词文件', body: '请选择 .json、.txt 或 .md 格式的提示词文件', tone: 'error' })
      }
    } finally {
      setSaving(false)
      if (importInputRef.current) importInputRef.current.value = ''
    }
  }

  return (
    <section className="canvas-prompt-lib canvas-toolbar-surface" aria-label="提示词模板库">
      <header className="cpl-header">
        <div>
          <h2>提示词模板库</h2>
          <small>内置标准库 + 我的预设</small>
        </div>
        <button type="button" className="btn small canvas-panel-close" aria-label="关闭提示词面板" onClick={onClose}>
          <IconX size={15} />
        </button>
      </header>

      <div className="cpl-controls">
        <select
          className="cpl-scope-select"
          aria-label="选择提示词库"
          value={libraryScope}
          onChange={(e) => {
            setLibraryScope(e.target.value as typeof libraryScope)
            setActiveGroup('')
          }}
        >
          <option value="all">系统提示词库</option>
          <option value="custom">我的预设</option>
          <option value="system">仅内置标准库</option>
        </select>

        <label className="cpl-search-box">
          <IconSearch size={14} />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索模板..."
          />
        </label>

        <PromptGroupBar
          variant="panel"
          groups={sortedGroups}
          totalCount={allItems.length}
          favoriteCount={favoriteCount}
          activeGroup={activeGroup}
          onSelectGroup={setActiveGroup}
          groupOrder={prefs.groupOrder}
          customGroupNames={customGroupNames}
          busy={saving}
          onRenameGroup={(from, to) => handleChangeGroup(from, to)}
          onRemoveGroup={(name) => handleChangeGroup(name, '')}
        />
      </div>

      <div className="cpl-split">
        <aside className="cpl-left-list">
          <div className="cpl-left-actions">
            <button type="button" className="cpl-new-btn" onClick={startCreate}>
              <IconPlus size={14} /> 新模板
            </button>
            <button type="button" className="cpl-new-btn" disabled={saving}
              title="从本地 JSON / TXT / MD 批量导入个人提示词"
              onClick={() => importInputRef.current?.click()}>
              <IconUpload size={14} /> 导入
            </button>
            <input ref={importInputRef} type="file" multiple accept=".json,.txt,.md,application/json,text/plain,text/markdown" hidden
              onChange={(e) => void handleImportFiles(e.target.files)} />
          </div>
          <div ref={setCardListEl} className="cpl-cards-scroll" aria-label="提示词模板列表（可拖动调整顺序）">
            {filtered.length === 0 ? (
              <p className="cpl-empty">
                {activeGroup === FAVORITES_GROUP_KEY
                  ? '还没有收藏的提示词，点击模板右上角星标即可加入收藏。'
                  : '未找到匹配的提示词模板。'}
              </p>
            ) : (
              filtered.map((item) => {
                const isSelected = activeItem?.id === item.id && editingMode === 'view'
                const isDragging = draggingCardId === item.id
                return (
                  <div
                    key={item.id}
                    {...bindCardItem(item.id)}
                    className={`cpl-card-wrap${isSelected ? ' active' : ''}${isDragging ? ' is-drag-source' : ''}`}
                  >
                    <button
                      type="button"
                      data-reorder-focus="true"
                      className="cpl-card-main"
                      aria-pressed={isSelected}
                      aria-keyshortcuts={filtered.length > 1 ? 'Alt+ArrowUp Alt+ArrowDown' : undefined}
                      title={filtered.length > 1 ? `点击查看「${item.title}」，按住上下拖动或 Alt+方向键可排序` : item.title}
                      onClick={(event) => {
                        if (shouldSuppressCardClick(event.detail)) return
                        setSelectedId(item.id)
                        setEditingMode('view')
                      }}
                    >
                      <div className="cpl-card-head">
                        <strong>{item.title}</strong>
                        <span className="cpl-badge">{item.builtin ? '内置' : '预设'}</span>
                      </div>
                      <p>{item.body}</p>
                      <small>{item.category}</small>
                    </button>
                    <button
                      type="button"
                      data-no-drag="true"
                      className={`cpl-card-star${item.favorite ? ' is-fav' : ''}`}
                      aria-label={item.favorite ? `取消收藏 ${item.title}` : `收藏 ${item.title}`}
                      aria-pressed={item.favorite}
                      title={item.favorite ? '取消收藏' : '收藏到置顶'}
                      disabled={saving}
                      onClick={(event) => {
                        event.stopPropagation()
                        void toggleFavorite(item)
                      }}
                    >
                      <IconStar size={13} filled={item.favorite} />
                    </button>
                  </div>
                )
              })
            )}
          </div>
          <span className="pgb-sr-only" role="status" aria-live="polite">{cardReorderAnnouncement}</span>
        </aside>

        <div className="cpl-right-detail">
          {editingMode !== 'view' ? (
            <form className="cpl-edit-form" onSubmit={(e) => void handleSaveTemplate(e)}>
              <div className="cpl-detail-head">
                <div>
                  <h3>{editingMode === 'create' ? '新建提示词模板' : '编辑提示词模板'}</h3>
                  <small>{activeItem?.builtin && editingMode === 'edit' ? '编辑内置模板将另存为你的预设' : '保存后立即可在画布使用'}</small>
                </div>
                <button type="button" className="btn small" onClick={() => setEditingMode('view')}>取消</button>
              </div>
              <label className="field">
                <span>模板名称</span>
                <input value={draftTitle} onChange={(e) => setDraftTitle(e.target.value)} placeholder="如：商业主图棚拍规范" required autoFocus />
              </label>
              <label className="field">
                <span>分类分组</span>
                <input value={draftCategory} onChange={(e) => setDraftCategory(e.target.value)} placeholder="如：电商视觉" />
              </label>
              <label className="cpl-fav-check">
                <input type="checkbox" checked={draftFavorite} onChange={(e) => setDraftFavorite(e.target.checked)} />
                <span>加入我的收藏（置顶展示）</span>
              </label>
              <label className="field" style={{ flex: 1 }}>
                <span>正向提示词</span>
                <textarea rows={9} value={draftBody} onChange={(e) => setDraftBody(e.target.value)} placeholder="输入完整提示词内容…" required />
              </label>
              <div className="row" style={{ justifyContent: 'flex-end', gap: '8px' }}>
                <button type="button" className="btn" onClick={() => setEditingMode('view')}>取消</button>
                <button type="submit" className="btn primary" disabled={saving || !draftTitle.trim() || !draftBody.trim()}>
                  {saving ? '保存中…' : '保存模板'}
                </button>
              </div>
            </form>
          ) : activeItem ? (
            <>
              <div className="cpl-detail-head">
                <div>
                  <h3>{activeItem.title}</h3>
                  <small>{activeItem.category} · {activeItem.builtin ? '内置模板' : '我的预设'}</small>
                </div>
                <div className="cpl-detail-ops">
                  <button
                    type="button"
                    className={`cpl-icon-square${activeItem.favorite ? ' is-fav' : ''}`}
                    aria-pressed={activeItem.favorite}
                    title={activeItem.favorite ? '取消收藏' : '收藏此模板'}
                    disabled={saving}
                    onClick={() => void toggleFavorite(activeItem)}
                  >
                    <IconStar size={13} filled={activeItem.favorite} />
                    <span>{activeItem.favorite ? '已收藏' : '收藏'}</span>
                  </button>
                  <button type="button" className="cpl-icon-square" onClick={() => startEdit(activeItem)}>
                    <IconEdit size={13} />
                    <span>编辑</span>
                  </button>
                  <button type="button" className="cpl-icon-square" onClick={() => void handleDeleteTemplate(activeItem)}>
                    <IconTrash size={13} />
                    <span>删除</span>
                  </button>
                </div>
              </div>

              <div className="cpl-detail-body">
                <span className="cpl-body-label">正向提示词</span>
                <div className="cpl-body-text">{activeItem.body}</div>
              </div>

              <div className="cpl-detail-floating">
                <button
                  type="button"
                  className="btn small"
                  onClick={() => {
                    onInsertPromptNode(activeItem.title, activeItem.body)
                    onClose()
                  }}
                >
                  插入节点
                </button>
                <button
                  type="button"
                  className="cpl-copy-primary"
                  onClick={() => {
                    void navigator.clipboard?.writeText(activeItem.body).then(() => {
                      pushToast({ title: '已复制提示词', body: activeItem.title, tone: 'success' })
                    })
                  }}
                >
                  复制提示词
                </button>
              </div>
            </>
          ) : (
            <div className="cpl-empty">选择左侧任意模板查看正文，或点击「+ 新模板」创建预设。</div>
          )}
        </div>
      </div>
    </section>
  )
}

export function CanvasCollabPopover({
  onOpenShareModal,
  onClose,
}: {
  onOpenShareModal: () => void
  onClose: () => void
}) {
  const [memberName, setMemberName] = useState(() => {
    try {
      return localStorage.getItem(COLLAB_NAME_KEY) || '我'
    } catch {
      return '我'
    }
  })

  function updateName(next: string) {
    setMemberName(next)
    try {
      localStorage.setItem(COLLAB_NAME_KEY, next)
    } catch {
      // ignore storage errors
    }
  }

  return (
    <section className="canvas-collab-popover canvas-toolbar-surface" aria-label="在线成员">
      <header className="canvas-collab-pop-head">
        <strong>在线成员</strong>
        <button type="button" className="canvas-collab-pop-close" aria-label="关闭在线成员" onClick={onClose}>
          <IconX size={13} />
        </button>
      </header>
      <label className="canvas-collab-name-row">
        <span>你的名称</span>
        <input
          value={memberName}
          onChange={(e) => updateName(e.target.value)}
          placeholder="我"
        />
      </label>
      <div className="canvas-collab-member">
        <span className="canvas-collab-online-dot" aria-hidden="true" />
        <div>
          <strong>{memberName.trim() || '我'}（你）</strong>
          <small>主持人</small>
        </div>
      </div>
      <div className="canvas-collab-pop-foot">
        <button type="button" className="btn small" onClick={onOpenShareModal}>
          <IconShare size={12} /> 分享 / 加入协同
        </button>
      </div>
    </section>
  )
}

export function CanvasCollabDialog({
  open,
  mode,
  currentCanvas,
  canvases,
  onClose,
}: {
  open: boolean
  mode: 'join' | 'share'
  currentCanvas?: { title: string; graphJson: string }
  canvases?: CanvasProject[]
  onClose: () => void
}) {
  const [tab, setTab] = useState<'join' | 'share'>(mode)
  const [shareUrl, setShareUrl] = useState('')
  const [feedback, setFeedback] = useState('')
  const dialogRef = useRef<HTMLDialogElement>(null)
  const lightDismiss = useDialogLightDismiss()

  useEffect(() => {
    const el = dialogRef.current
    if (!el) return
    if (open && !el.open) el.showModal()
    if (!open && el.open) el.close()
  }, [open])

  function handleJoinSubmit() {
    const raw = shareUrl.trim()
    if (!raw) {
      setFeedback('请先粘贴分享者发来的完整协同链接。')
      return
    }
    try {
      const parsed = new URL(raw)
      if (!['http:', 'https:'].includes(parsed.protocol)) {
        setFeedback('协同链接必须以 http:// 或 https:// 开头。')
        return
      }
      setFeedback(
        `已校验协同链接格式（${parsed.host}）。当前 Next 干净室版采用本地优先架构，实时局域网联机协同服务将在后续联机插件提供；现可通过「导出画布 JSON」无损交换完整画布与工作流。`,
      )
    } catch {
      setFeedback('链接格式无效，请粘贴完整的分享地址（例如 http://192.168.x.x:3300/share/...）。')
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="ec-modal-dialog"
      aria-labelledby="canvas-collab-title"
      {...({ closedby: 'any' } as Record<string, string>)}
      onClose={onClose}
      onPointerDown={lightDismiss.onPointerDown}
      onPointerUp={lightDismiss.onPointerUp}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <header className="ec-picker-head">
        <h2 id="canvas-collab-title">
          {tab === 'join' ? '加入协同画布' : '分享画布'}
        </h2>
        <button type="button" className="btn small" aria-label="关闭画布协作" onClick={onClose}>
          <IconX size={15} />
        </button>
      </header>
      <div className="ec-modal-body">
        <div className="segmented" style={{ alignSelf: 'flex-start' }}>
          <button
            type="button"
            className={tab === 'join' ? 'active' : ''}
            onClick={() => {
              setTab('join')
              setFeedback('')
            }}
          >
            <IconLink size={14} /> 加入协同
          </button>
          <button
            type="button"
            className={tab === 'share' ? 'active' : ''}
            onClick={() => {
              setTab('share')
              setFeedback('')
            }}
          >
            <IconShare size={14} /> 分享画布
          </button>
        </div>

        {tab === 'join' ? (
          <>
            <p className="muted" style={{ margin: 0 }}>
              粘贴分享者复制的完整协同链接，或导入对方导出的画布 JSON 文件。
            </p>
            <label className="field">
              <span>分享链接</span>
              <input
                value={shareUrl}
                onChange={(e) => setShareUrl(e.target.value)}
                placeholder="http://192.168.x.x:3300/share/...?...token=..."
              />
            </label>
            <div className="canvas-collab-notice">
              <IconUsers size={15} />
              <span>
                在线协作不是导入副本：分享者的小美画布必须保持运行；「可编辑」链接会修改对方的原画布。
              </span>
            </div>
            {feedback && (
              <p className="muted" role="status" style={{ margin: 0 }}>
                {feedback}
              </p>
            )}
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="btn" onClick={onClose}>
                取消
              </button>
              <button type="button" className="btn primary" onClick={handleJoinSubmit}>
                打开协同画布
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="muted" style={{ margin: 0 }}>
              选择要分享的画布，导出为完整 JSON 画布包发送给协作者，对方可在工作流面板直接导入。
            </p>
            {currentCanvas ? (
              <div className="task-item row between">
                <div>
                  <strong>{currentCanvas.title}</strong>
                  <div className="muted">当前正在编辑的画布</div>
                </div>
                <button
                  type="button"
                  className="btn small primary"
                  onClick={() => {
                    downloadGraph(currentCanvas.title, currentCanvas.graphJson)
                    setFeedback(`已导出「${currentCanvas.title}」的画布 JSON。`)
                  }}
                >
                  <IconDownload size={14} /> 导出分享 JSON
                </button>
              </div>
            ) : (
              <ul className="nx-task-list">
                {(canvases ?? []).slice(0, 12).map((c) => (
                  <li key={c.id} className="task-item row between">
                    <strong>{c.title}</strong>
                    <button
                      type="button"
                      className="btn small primary"
                      onClick={() => {
                        downloadGraph(c.title, c.graphJson)
                        setFeedback(`已导出「${c.title}」的画布 JSON。`)
                      }}
                    >
                      <IconDownload size={14} /> 导出分享 JSON
                    </button>
                  </li>
                ))}
                {(!canvases || canvases.length === 0) && (
                  <li className="muted">当前项目暂无可分享的画布。</li>
                )}
              </ul>
            )}
            {feedback && (
              <p className="muted" role="status" style={{ margin: 0 }}>
                {feedback}
              </p>
            )}
          </>
        )}
      </div>
    </dialog>
  )
}

export interface ProviderProbeResult {
  status: 'ok' | 'warn'
  latencyMs: number
  detail: string
}

export function CanvasNetworkPopover({
  aboveMap = false,
  probes = {},
  probing = false,
  onProbeAll,
  onClose,
}: {
  aboveMap?: boolean
  probes?: Record<string, ProviderProbeResult>
  probing?: boolean
  onProbeAll?: () => void
  onClose: () => void
}) {
  const { providers, setTab } = useWorkbench()
  const readyHttp = providers.filter((p) => p.transport === 'http' && p.hasKey)
  const cliProviders = providers.filter((p) => p.transport !== 'http')
  const monitored = [...readyHttp, ...cliProviders]

  return (
    <section
      className={`canvas-net-popover canvas-toolbar-surface${aboveMap ? ' is-above-map' : ''}`}
      style={aboveMap ? { bottom: '15.2rem' } : undefined}
      aria-label="服务与模型状态"
    >
      <header className="canvas-panel-header">
        <h2>服务与接口状态</h2>
        <div className="row" style={{ gap: '0.35rem' }}>
          {onProbeAll && (
            <button type="button" className="btn small" disabled={probing} onClick={onProbeAll}>
              {probing ? '检测中…' : '测速'}
            </button>
          )}
          <button type="button" className="btn small canvas-panel-close" aria-label="关闭网络监测" onClick={onClose}>
            <IconX size={14} />
          </button>
        </div>
      </header>
      <div className="canvas-net-body">
        <div className="canvas-net-row">
          <span>已配置密钥 HTTP 平台</span>
          <strong>{readyHttp.length} 个</strong>
        </div>
        <div className="canvas-net-row">
          <span>本机 CLI 通道</span>
          <strong>{cliProviders.length} 个</strong>
        </div>
        <div className="canvas-net-list">
          {monitored.slice(0, 6).map((p) => {
            const probe = probes[p.id]
            const tone = probe ? probe.status : 'ok'
            const detail = probe ? `${probe.latencyMs}ms · ${probe.detail}` : `${p.models.length} 个模型`
            return (
              <div key={p.id} className="canvas-net-chip" title={detail}>
                <i className={tone} /> {p.name} ({detail})
              </div>
            )
          })}
          {monitored.length === 0 && (
            <p className="muted" style={{ margin: 0 }}>
              尚未配置带密钥的 HTTP 平台或 CLI 通道。
            </p>
          )}
        </div>
        <button
          type="button"
          className="btn small primary"
          onClick={() => {
            onClose()
            setTab('settings')
          }}
        >
          打开 API 设置
        </button>
      </div>
    </section>
  )
}

export function CanvasCollabBadgeCheck() {
  return <IconCheck size={12} />
}
