import { useEffect, useMemo, useRef, useState } from 'react'
import { useDialogLightDismiss } from '../../components/dialogLightDismiss'
import {
  IconDownload,
  IconEdit,
  IconPlus,
  IconSearch,
  IconStar,
  IconTasks,
  IconTrash,
  IconUpload,
  IconX,
} from '../../components/NavIcons'
import { useWorkbench } from '../../store'
import {
  hasImportedLibrary,
  importPromptFiles,
  mergePromptTemplates,
  type UnifiedPromptTemplate,
} from './promptLibraryData'
import {
  pinItemToFront,
  promoteTemplateInOrder,
  reorderVisibleItems,
  resetGroupOrder,
  saveGroupOrder,
  saveTemplateOrder,
  setBuiltinPromptFavorite,
  sortPromptGroups,
  sortPromptTemplates,
  toggleBuiltinPromptFavorite,
  usePromptLibraryPrefs,
} from './promptLibraryPrefs'
import { useVerticalListReorder } from '../shared/useListReorder'
import './PromptGroupBar.css'
import '../assets/AssetHubPanels.css'

function parseTags(raw: string): string[] {
  return raw
    .split(/[\n,，]/)
    .map((s) => s.trim())
    .filter(Boolean)
}

export function PromptsView() {
  const {
    prompts,
    createPromptTemplate,
    updatePromptTemplate,
    deletePromptTemplate,
    applyPromptTemplate,
    pushToast,
  } = useWorkbench()

  const [query, setQuery] = useState('')
  const [activeFilter, setActiveFilter] = useState<string>('all')
  const [selectedId, setSelectedId] = useState<string>('')
  const [manageMode, setManageMode] = useState(false)
  const [checkedIds, setCheckedIds] = useState<string[]>([])

  // 新增 / 编辑弹窗状态
  const [editorOpen, setEditorOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editingBuiltinId, setEditingBuiltinId] = useState<string | null>(null)
  const [title, setTitle] = useState('')
  const [category, setCategory] = useState('')
  const [body, setBody] = useState('')
  const [negativeBody, setNegativeBody] = useState('')
  const [tagsText, setTagsText] = useState('')
  const [draftFavorite, setDraftFavorite] = useState(false)
  const [importing, setImporting] = useState(false)
  const editorRef = useRef<HTMLDialogElement>(null)
  const importInputRef = useRef<HTMLInputElement>(null)
  const lightDismiss = useDialogLightDismiss()
  const prefs = usePromptLibraryPrefs()

  const imported = hasImportedLibrary(prompts)
  const [standard, setStandard] = useState(false)
  const allPrompts = useMemo(
    () => mergePromptTemplates(prompts, standard ? 'system' : 'all', prefs.builtinFavoriteIds),
    [prompts, standard, prefs.builtinFavoriteIds],
  )

  useEffect(() => {
    const el = editorRef.current
    if (!el) return
    if (editorOpen && !el.open) el.showModal()
    if (!editorOpen && el.open) el.close()
  }, [editorOpen])

  const categoriesAndTags = useMemo(() => {
    const counts = new Map<string, number>()
    for (const p of allPrompts) {
      const keys = new Set<string>([...p.tags, ...(p.category ? [p.category] : [])])
      for (const k of keys) {
        counts.set(k, (counts.get(k) ?? 0) + 1)
      }
    }
    const base = imported && !standard
      ? (() => {
          const order = ['视角', '产品', '光影', '买家秀-评论', '电商视觉', '分镜', '角色']
          const rank = (name: string) => (order.includes(name) ? order.indexOf(name) : order.length)
          return [...counts.entries()].sort(([a], [b]) => rank(a) - rank(b))
        })()
      : [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN'))
    return sortPromptGroups(base, prefs.groupOrder)
  }, [allPrompts, imported, standard, prefs.groupOrder])

  const groupKeys = useMemo(() => categoriesAndTags.map(([label]) => label), [categoriesAndTags])
  const {
    setListEl: setGroupListEl,
    draggingKey: draggingGroupKey,
    announcement: groupAnnouncement,
    shouldSuppressClick: shouldSuppressGroupClick,
    bindItem: bindGroupItem,
  } = useVerticalListReorder({
    keys: groupKeys,
    getLabel: (key) => `分组 ${key}`,
    onMove: (fromIndex, toIndex) => {
      saveGroupOrder(reorderVisibleItems(prefs.groupOrder, groupKeys, fromIndex, toIndex))
    },
  })

  const favCount = useMemo(() => allPrompts.filter((p) => p.favorite).length, [allPrompts])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    const matched = allPrompts.filter((p) => {
      if (activeFilter === 'custom' && p.builtin) return false
      if (activeFilter === 'favorites' && !p.favorite) return false
      if (
        activeFilter !== 'all' &&
        activeFilter !== 'custom' &&
        activeFilter !== 'favorites' &&
        p.category !== activeFilter &&
        !p.tags.includes(activeFilter)
      ) {
        return false
      }
      if (!q) return true
      return (
        p.title.toLowerCase().includes(q) ||
        p.description?.toLowerCase().includes(q) ||
        p.body.toLowerCase().includes(q) ||
        (p.negativeBody ?? '').toLowerCase().includes(q) ||
        (p.category ?? '').toLowerCase().includes(q) ||
        p.tags.some((t) => t.toLowerCase().includes(q))
      )
    })
    return sortPromptTemplates(matched, prefs.templateOrder)
  }, [allPrompts, query, activeFilter, prefs.templateOrder])

  const filteredIds = useMemo(() => filtered.map((p) => p.id), [filtered])
  const titleById = useMemo(() => new Map(filtered.map((p) => [p.id, p.title])), [filtered])
  const {
    setListEl: setCardListEl,
    draggingKey: draggingCardId,
    announcement: cardAnnouncement,
    shouldSuppressClick: shouldSuppressCardClick,
    bindItem: bindCardItem,
  } = useVerticalListReorder({
    keys: filteredIds,
    disabled: manageMode,
    getLabel: (id) => titleById.get(id) ?? '提示词',
    onMove: (fromIndex, toIndex) => {
      saveTemplateOrder(reorderVisibleItems(prefs.templateOrder, filteredIds, fromIndex, toIndex))
    },
  })

  const selected = useMemo(
    () => filtered.find((p) => p.id === selectedId) ?? filtered[0] ?? null,
    [filtered, selectedId],
  )

  function openCreate() {
    setEditingId(null)
    setEditingBuiltinId(null)
    setTitle('')
    setCategory(activeFilter !== 'all' && activeFilter !== 'custom' && activeFilter !== 'favorites' ? activeFilter : '')
    setBody('')
    setNegativeBody('')
    setTagsText('')
    setDraftFavorite(activeFilter === 'favorites')
    setEditorOpen(true)
  }

  function openEdit(tpl: UnifiedPromptTemplate) {
    setEditingId(tpl.builtin ? null : tpl.id)
    setEditingBuiltinId(tpl.builtin ? tpl.id : null)
    setTitle(tpl.title)
    setCategory(tpl.category ?? '')
    setBody(tpl.body)
    setNegativeBody(tpl.negativeBody ?? '')
    setTagsText(tpl.tags.join(', '))
    setDraftFavorite(tpl.favorite)
    setEditorOpen(true)
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    const payload = {
      title,
      body,
      negativeBody,
      category,
      favorite: draftFavorite,
      tags: parseTags(tagsText),
    }
    const saved = editingId
      ? await updatePromptTemplate(editingId, payload)
      : await createPromptTemplate(payload)
    if (saved) {
      if (editingBuiltinId && draftFavorite) {
        setBuiltinPromptFavorite(editingBuiltinId, false)
      }
      if (draftFavorite) promoteTemplateInOrder(saved.id)
      setStandard(false)
      setActiveFilter('all')
      setQuery('')
      setSelectedId(saved.id)
      setEditorOpen(false)
    }
  }

  async function toggleFavorite(tpl: UnifiedPromptTemplate) {
    if (tpl.builtin) {
      const nextFav = toggleBuiltinPromptFavorite(tpl.id)
      pushToast({
        title: nextFav ? '已加入我的收藏' : '已取消收藏',
        body: tpl.title,
        tone: 'success',
      })
      return
    }
    const nextFav = !tpl.favorite
    const updated = await updatePromptTemplate(tpl.id, {
      title: tpl.title,
      body: tpl.body,
      negativeBody: tpl.negativeBody ?? '',
      description: tpl.description,
      parameters: tpl.parameters,
      category: tpl.category ?? '',
      favorite: nextFav,
      tags: tpl.tags,
    })
    if (updated && nextFav) promoteTemplateInOrder(tpl.id)
  }

  async function handleImportFiles(files: FileList | null) {
    if (!files || !files.length || importing) return
    setImporting(true)
    try {
      const summary = await importPromptFiles(Array.from(files), prompts, createPromptTemplate)
      if (summary.imported.length > 0) {
        setStandard(false)
        setActiveFilter(imported ? 'all' : 'custom')
        setQuery('')
        setSelectedId(summary.imported[0].id)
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
      setImporting(false)
      if (importInputRef.current) importInputRef.current.value = ''
    }
  }

  function exportPrompt(tpl: UnifiedPromptTemplate) {
    const content = JSON.stringify(
      {
        title: tpl.title,
        category: tpl.category ?? '',
        tags: tpl.tags,
        description: tpl.description,
        parameters: tpl.parameters,
        positive: tpl.body,
        negative: tpl.negativeBody ?? '',
      },
      null,
      2,
    )
    const blob = new Blob([content], { type: 'application/json;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${tpl.title.replace(/[\\/:*?"<>|]/g, '_') || 'prompt'}.json`
    a.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    pushToast({ title: '已导出提示词', body: tpl.title, tone: 'success' })
  }

  async function handleBulkDelete() {
    if (checkedIds.length === 0) return
    if (!window.confirm(`确认删除选中的 ${checkedIds.length} 条提示词模板？`)) return
    for (const id of checkedIds) {
      await deletePromptTemplate(id)
    }
    setCheckedIds([])
    setManageMode(false)
  }

  return (
    <div className="am-three-col prompt-library">
      {/* 左栏：提示词模板库分类树 */}
      <aside className="card am-sidebar" aria-label="提示词分类">
        <div className="am-sidebar-top">
          <div>
            <h2>提示词模板库</h2>
            <small>按分组浏览和管理提示词</small>
          </div>
          <button type="button" className="am-icon-sq-btn" aria-label="新增提示词模板" title="新增提示词模板" onClick={openCreate}>
            <IconPlus size={14} />
          </button>
        </div>

        <div className="am-sidebar-scroll">
          <div className="am-tree-section">
            <div className="am-tree-section-title-row">
              {imported ? (
                <select aria-label="选择提示词库" value={standard ? 'system' : 'all'}
                  onChange={event => {
                    setStandard(event.target.value === 'system')
                    setActiveFilter('all')
                    setQuery('')
                    setCheckedIds([])
                    setManageMode(false)
                  }}>
                  <option value="all">系统提示词库</option>
                  <option value="system">新版内置库</option>
                </select>
              ) : <strong>系统提示词库</strong>}
              <span className="am-tree-badge">{allPrompts.length}</span>
            </div>

            <button
              type="button"
              className={`am-tree-root-card ${activeFilter === 'all' ? 'is-active' : ''}`}
              onClick={() => setActiveFilter('all')}
            >
              <span className="am-tree-row-left">
                <span>全部提示词</span>
              </span>
              <span className={`am-tree-badge ${activeFilter === 'all' ? 'is-active' : ''}`}>{allPrompts.length}</span>
            </button>

            {!imported && (
              <button
                type="button"
                className={`am-tree-sub-row ${activeFilter === 'custom' ? 'is-active' : ''}`}
                onClick={() => setActiveFilter('custom')}
              >
                <span className="am-tree-row-left">
                  <span className="am-tree-dash" aria-hidden="true">—</span>
                  <span>我的预设</span>
                </span>
                <span className={`am-tree-badge ${activeFilter === 'custom' ? 'is-active' : ''}`}>{prompts.length}</span>
              </button>
            )}

            <button
              type="button"
              className={`am-tree-sub-row ${activeFilter === 'favorites' ? 'is-active' : ''}`}
              onClick={() => setActiveFilter('favorites')}
            >
              <span className="am-tree-row-left">
                <span className="am-tree-dash" aria-hidden="true">—</span>
                <IconStar size={12} filled={activeFilter === 'favorites'} />
                <span>我的收藏</span>
              </span>
              <span className={`am-tree-badge ${activeFilter === 'favorites' ? 'is-active' : ''}`}>{favCount}</span>
            </button>

            <div className="prompt-group-divider">
              <small>分组（可拖动排序）</small>
              {prefs.groupOrder.length > 0 && (
                <button
                  type="button"
                  className="prompt-group-reset"
                  onClick={() => {
                    resetGroupOrder()
                    pushToast({ title: '已恢复默认分组顺序', body: '', tone: 'success' })
                  }}
                >
                  恢复默认
                </button>
              )}
            </div>

            <div ref={setGroupListEl} className="prompt-group-sortable-list">
              {categoriesAndTags.map(([label, count], idx) => (
                <div
                  key={label}
                  {...bindGroupItem(label)}
                  className={`prompt-group-tree-item${draggingGroupKey === label ? ' is-drag-source' : ''}`}
                >
                  <button
                    type="button"
                    data-reorder-focus="true"
                    className={`am-tree-sub-row prompt-group-tree-btn ${activeFilter === label ? 'is-active' : ''}`}
                    aria-keyshortcuts={categoriesAndTags.length > 1 ? 'Alt+ArrowUp Alt+ArrowDown' : undefined}
                    title={categoriesAndTags.length > 1 ? `点击筛选「${label}」，按住拖动或 Alt+方向键可调整顺序` : label}
                    onClick={(event) => {
                      if (shouldSuppressGroupClick(event.detail)) return
                      setActiveFilter(label)
                    }}
                  >
                    <span className="am-tree-row-left">
                      <span className="am-tree-dash" aria-hidden="true">—</span>
                      <span className="am-tree-label">{label}</span>
                    </span>
                    <span className={`am-tree-badge ${activeFilter === label ? 'is-active' : ''}`}>{count}</span>
                  </button>
                  {idx > 0 && (
                    <button
                      type="button"
                      data-no-drag="true"
                      className="prompt-group-pin-btn"
                      title={`置顶分组「${label}」`}
                      aria-label={`置顶分组 ${label}`}
                      onClick={(event) => {
                        event.stopPropagation()
                        saveGroupOrder(pinItemToFront(prefs.groupOrder, groupKeys, label))
                      }}
                    >
                      置顶
                    </button>
                  )}
                </div>
              ))}
            </div>
            <span className="pgb-sr-only" role="status" aria-live="polite">{groupAnnouncement}</span>
          </div>
        </div>
      </aside>

      {/* 中栏：提示词卡片列表 */}
      <section className="card am-main-pane" aria-label="提示词列表">
        <header className="am-main-header">
          <div className="am-main-title-block">
            <h2>
              {activeFilter === 'all'
                ? (standard ? '新版内置库' : '系统提示词库')
                : activeFilter === 'custom'
                  ? '我的预设'
                  : activeFilter === 'favorites'
                    ? '我的收藏'
                    : activeFilter}
            </h2>
            <small>共 {filtered.length} 条提示词</small>
          </div>
          <div className="am-main-controls">
            <label className="am-search-input-wrap">
              <IconSearch size={14} />
              <input
                type="search"
                aria-label="搜索提示词模板"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜索名称、说明或正文"
              />
            </label>
            <button type="button" className="btn small dark-run" onClick={openCreate}>
              <IconPlus size={13} /> 新增
            </button>
            <button
              type="button"
              className="btn small"
              disabled={importing}
              title="从本地 JSON / TXT / MD 批量导入个人提示词"
              onClick={() => importInputRef.current?.click()}
            >
              <IconUpload size={13} /> {importing ? '导入中…' : '导入'}
            </button>
            <input
              ref={importInputRef}
              type="file"
              multiple
              accept=".json,.txt,.md,application/json,text/plain,text/markdown"
              hidden
              onChange={(e) => void handleImportFiles(e.target.files)}
            />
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
            {manageMode && checkedIds.length > 0 && (
              <button type="button" className="btn small danger" onClick={() => void handleBulkDelete()}>
                删除 ({checkedIds.length})
              </button>
            )}
          </div>
        </header>

        <div className="am-main-scroll">
          <div ref={setCardListEl} className="prompt-card-stack">
            {filtered.length === 0 ? (
              <div className="nx-desktop-empty">
                <span>暂无匹配的提示词模板</span>
                <button type="button" className="btn small primary" onClick={openCreate}>
                  新增第一条提示词
                </button>
              </div>
            ) : (
              filtered.map((tpl) => {
                const isSelected = selected?.id === tpl.id
                const isDragging = draggingCardId === tpl.id
                return (
                  <article
                    key={tpl.id}
                    {...bindCardItem(tpl.id)}
                    data-reorder-focus="true"
                    tabIndex={0}
                    className={`prompt-card-item ${isSelected ? 'selected' : ''}${isDragging ? ' is-drag-source' : ''}`}
                    title={!manageMode && filtered.length > 1 ? '点击查看，按住拖动或 Alt+方向键可调整顺序' : undefined}
                    onClick={(event) => {
                      if (shouldSuppressCardClick(event.detail)) return
                      setSelectedId(tpl.id)
                    }}
                  >
                    <div className="row between">
                      <div className="row" style={{ gap: '0.45rem', minWidth: 0 }}>
                        {manageMode && !tpl.builtin && (
                          <input
                            type="checkbox"
                            data-no-drag="true"
                            checked={checkedIds.includes(tpl.id)}
                            onClick={(e) => e.stopPropagation()}
                            onChange={() =>
                              setCheckedIds((curr) =>
                                curr.includes(tpl.id)
                                  ? curr.filter((x) => x !== tpl.id)
                                  : [...curr, tpl.id],
                              )
                            }
                          />
                        )}
                        <strong>{tpl.title}</strong>
                        <span className="chip">{tpl.category || tpl.tags[0] || '预设'}</span>
                      </div>
                      <button
                        type="button"
                        data-no-drag="true"
                        className={`star-btn ${tpl.favorite ? 'active' : ''}`}
                        aria-label={tpl.favorite ? '取消收藏' : '收藏提示词'}
                        onClick={(e) => {
                          e.stopPropagation()
                          void toggleFavorite(tpl)
                        }}
                      >
                        <IconStar size={14} filled={Boolean(tpl.favorite)} />
                      </button>
                    </div>
                    {tpl.description && <small className="muted">{tpl.description}</small>}
                    <p className="prompt-card-snippet">{tpl.body}</p>
                  </article>
                )
              })
            )}
          </div>
          <span className="pgb-sr-only" role="status" aria-live="polite">{cardAnnouncement}</span>
        </div>
      </section>

      {/* 右栏：提示词预览（正向 + 负向独立展示） */}
      <aside className="card am-detail-pane" aria-label="提示词预览">
        <header className="am-detail-header">
          <div>
            <h2>提示词预览</h2>
            <small>{selected ? (selected.category || selected.tags[0] || '提示词模板') : '未选择'}</small>
          </div>
          {selected && (
            <div className="am-detail-top-actions">
              <button
                type="button"
                className={`am-icon-sq-btn ${selected.favorite ? 'is-star-active' : ''}`}
                title={selected.favorite ? '取消收藏' : '收藏'}
                aria-label={selected.favorite ? '取消收藏' : '收藏'}
                onClick={() => void toggleFavorite(selected)}
              >
                <IconStar size={13} filled={Boolean(selected.favorite)} />
              </button>
              <button type="button" className="btn small" onClick={() => exportPrompt(selected)}>
                <IconDownload size={12} /> 导出
              </button>
              <button type="button" className="btn small" onClick={() => openEdit(selected)}>
                <IconEdit size={12} /> {selected.builtin ? '另存' : '编辑'}
              </button>
              {!selected.builtin && (
                <button
                  type="button"
                  className="am-icon-sq-btn is-danger"
                  title="删除提示词"
                  aria-label="删除提示词"
                  onClick={() => {
                    if (window.confirm(`确认删除「${selected.title}」？`)) {
                      void deletePromptTemplate(selected.id)
                    }
                  }}
                >
                  <IconTrash size={13} />
                </button>
              )}
            </div>
          )}
        </header>

        {selected ? (
          <div className="am-detail-scroll">
            <h3 className="prompt-detail-title">{selected.title}</h3>
            {selected.tags.some(tag => tag !== selected.category) && (
              <div className="am-tag-chips">
                {selected.tags.map((tag) => (
                  <span key={tag} className="chip">{tag}</span>
                ))}
              </div>
            )}
            <div className="prompt-preview-box">
              <div className="row between">
                <strong style={{ fontSize: 'var(--c-font-caption)' }}>正向提示词</strong>
                <small className="muted">{selected.body.length} 字符</small>
              </div>
              <textarea aria-label="正向提示词" readOnly value={selected.body} />
            </div>
            <div className="prompt-preview-box">
              <div className="row between">
                <strong style={{ fontSize: 'var(--c-font-caption)' }}>负向提示词</strong>
                <small className="muted">{(selected.negativeBody ?? '').length} 字符</small>
              </div>
              <textarea aria-label="负向提示词" readOnly value={selected.negativeBody} placeholder="未填写" />
            </div>
            {selected.parameters && <pre className="prompt-parameters">{selected.parameters}</pre>}
            <div className="row" style={{ gap: '0.45rem' }}>
              <button
                type="button"
                className="btn small primary"
                onClick={() => applyPromptTemplate(selected)}
              >
                填入生图工作台
              </button>
              <button
                type="button"
                className="btn small"
                onClick={() => {
                  void navigator.clipboard.writeText(selected.body).then(() => {
                    pushToast({ title: '已复制正向提示词', body: selected.title, tone: 'success' })
                  })
                }}
              >
                复制正文
              </button>
            </div>
          </div>
        ) : (
          <div className="asset-detail-empty">
            <small>选择一条提示词模板查看正负向内容</small>
          </div>
        )}
      </aside>

      {/* 新增 / 编辑提示词弹窗 */}
      <dialog
        ref={editorRef}
        className="ec-modal-dialog"
        aria-labelledby="prompt-editor-title"
        {...({ closedby: 'any' } as Record<string, string>)}
        onClose={() => setEditorOpen(false)}
        onPointerDown={lightDismiss.onPointerDown}
        onPointerUp={lightDismiss.onPointerUp}
      >
        <header className="ec-picker-head">
          <h2 id="prompt-editor-title">{editingId ? '编辑提示词模板' : '新建提示词模板'}</h2>
          <button type="button" className="btn small" onClick={() => setEditorOpen(false)}>
            <IconX size={15} />
          </button>
        </header>
        <form onSubmit={handleSubmit} className="ec-modal-body">
          <div className="two-col">
            <label className="field">
              <span>模板标题</span>
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="例如：护肤品柔光棚拍主图"
                required
              />
            </label>
            <label className="field">
              <span>所属分类</span>
              <input
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                placeholder="例如：电商视觉 / 光影 / 分镜"
              />
            </label>
          </div>
          <label className="field">
            <span>正向提示词</span>
            <textarea
              rows={6}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder="填写完整正向生图提示词…"
              required
            />
          </label>
          <label className="field">
            <span>负向提示词（可选）</span>
            <textarea
              rows={3}
              value={negativeBody}
              onChange={(e) => setNegativeBody(e.target.value)}
              placeholder="例如：低画质、多余文字水印、手指畸变、画面杂乱"
            />
          </label>
          <label className="field">
            <span>标签（逗号或换行分隔）</span>
            <input
              value={tagsText}
              onChange={(e) => setTagsText(e.target.value)}
              placeholder="电商, 护肤, 白底"
            />
          </label>
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn" onClick={() => setEditorOpen(false)}>
              取消
            </button>
            <button type="submit" className="btn primary">
              {editingId ? '保存修改' : '保存模板'}
            </button>
          </div>
        </form>
      </dialog>
    </div>
  )
}
