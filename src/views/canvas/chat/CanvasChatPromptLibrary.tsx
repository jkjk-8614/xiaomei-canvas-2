import { useId, useMemo, useRef, useState } from 'react'
import { api } from '../../../api'
import { IconImageTool, IconLibrary, IconStar, IconTrash, IconUpload, IconX } from '../../../components/NavIcons'
import { useWorkbench } from '../../../store'
import { useNodeAction } from '../graph/canvasNodeData'
import { NodeError } from '../graph/CanvasNodeTools'
import { PromptGroupBar } from '../../prompts/PromptGroupBar'
import {
  buildGroupRenameUpdate,
  importPromptFiles,
  mergePromptTemplates,
  type PromptLibraryScope,
  type UnifiedPromptTemplate,
} from '../../prompts/promptLibraryData'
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
} from '../../prompts/promptLibraryPrefs'
import { useVerticalListReorder } from '../../shared/useListReorder'

type Draft = {
  id?: string
  fromBuiltin?: boolean
  sourceBuiltinId?: string
  title: string
  body: string
  negativeBody: string
  groups: string
  favorite: boolean
}
type LibraryProps = { current: string; onApply: (body: string) => void }

function PromptTemplates({ current, onApply }: LibraryProps) {
  const prompts = useWorkbench(state => state.prompts)
  const prefs = usePromptLibraryPrefs()
  const [scope, setScope] = useState<PromptLibraryScope>('all')
  const [query, setQuery] = useState('')
  const [group, setGroup] = useState('')
  const [selectedId, setSelectedId] = useState('')
  const [draft, setDraft] = useState<Draft>()
  const [deleting, setDeleting] = useState(false)
  const [message, setMessage] = useState('')
  const importInputRef = useRef<HTMLInputElement>(null)
  const action = useNodeAction()

  const allTemplates = useMemo(
    () => mergePromptTemplates(prompts, scope, prefs.builtinFavoriteIds),
    [prompts, scope, prefs.builtinFavoriteIds],
  )

  const totalAllCount = useMemo(
    () => mergePromptTemplates(prompts, 'all', prefs.builtinFavoriteIds).length,
    [prompts, prefs.builtinFavoriteIds],
  )
  const totalSystemCount = useMemo(
    () => mergePromptTemplates([], 'system', prefs.builtinFavoriteIds).length,
    [prefs.builtinFavoriteIds],
  )

  const favoriteCount = useMemo(
    () => allTemplates.filter(template => template.favorite).length,
    [allTemplates],
  )

  const customGroups = useMemo(
    () => [...new Set(prompts.flatMap(template => [template.category, ...template.tags].map(v => v?.trim() ?? '').filter(Boolean)))],
    [prompts],
  )

  const groups = useMemo(() => {
    const counts = new Map<string, number>()
    for (const template of allTemplates) {
      const cat = template.category || template.tags[0] || '未分组'
      counts.set(cat, (counts.get(cat) ?? 0) + 1)
    }
    return sortPromptGroups([...counts.entries()], prefs.groupOrder)
  }, [allTemplates, prefs.groupOrder])

  const term = query.trim().toLocaleLowerCase()
  const filtered = useMemo(() => {
    const matched = allTemplates.filter(template => {
      if (group === FAVORITES_GROUP_KEY) {
        if (!template.favorite) return false
      } else if (group && template.category !== group && !template.tags.includes(group)) {
        return false
      }
      if (!term) return true
      return [template.title, template.description ?? '', template.body, template.negativeBody, template.category, ...template.tags]
        .some(value => value.toLocaleLowerCase().includes(term))
    })
    return sortPromptTemplates(matched, prefs.templateOrder)
  }, [allTemplates, group, term, prefs.templateOrder])

  const selected = filtered.find(template => template.id === selectedId) ?? filtered[0]

  const filteredIds = useMemo(() => filtered.map(item => item.id), [filtered])
  const titleById = useMemo(
    () => new Map(filtered.map(item => [item.id, item.title])),
    [filtered],
  )

  const {
    setListEl: setTemplateListEl,
    draggingKey: draggingTemplateId,
    announcement: templateReorderAnnouncement,
    shouldSuppressClick: shouldSuppressTemplateClick,
    bindItem: bindTemplateItem,
  } = useVerticalListReorder({
    keys: filteredIds,
    disabled: action.busy,
    getLabel: (id) => titleById.get(id) ?? '模板',
    onMove: (fromIndex, toIndex) => {
      const nextOrder = reorderVisibleItems(prefs.templateOrder, filteredIds, fromIndex, toIndex)
      saveTemplateOrder(nextOrder)
    },
  })

  function edit(template?: UnifiedPromptTemplate, body = '', fromCurrent = false) {
    setDeleting(false)
    setMessage('')
    const isBuiltin = Boolean(template?.builtin)
    const fallbackGroup = group && group !== FAVORITES_GROUP_KEY ? group : ''
    setDraft({
      id: isBuiltin ? undefined : template?.id,
      fromBuiltin: isBuiltin,
      sourceBuiltinId: isBuiltin ? template?.id : undefined,
      title: template?.title ?? '',
      body: template?.body ?? body,
      negativeBody: template?.negativeBody ?? '',
      groups: template ? (template.category || template.tags.join('，')) : fallbackGroup,
      favorite: template ? template.favorite : fromCurrent || group === FAVORITES_GROUP_KEY,
    })
  }

  async function save(template: Draft) {
    const { createPromptTemplate, updatePromptTemplate } = useWorkbench.getState()
    const tags = template.groups.split(/[,，\n]/).map(item => item.trim()).filter(Boolean)
    const category = tags[0] ?? '我的预设'
    const input = {
      title: template.title,
      body: template.body,
      negativeBody: template.negativeBody,
      category,
      favorite: template.favorite,
      tags: tags.length ? tags : [category],
    }
    const saved = template.id ? await updatePromptTemplate(template.id, input) : await createPromptTemplate(input)
    if (!saved) throw new Error(useWorkbench.getState().bannerError || '无法保存模板')
    if (template.sourceBuiltinId && template.favorite) {
      setBuiltinPromptFavorite(template.sourceBuiltinId, false)
    }
    if (template.favorite) {
      promoteTemplateInOrder(saved.id)
    }
    setSelectedId(saved.id)
    setMessage(template.fromBuiltin ? '已另存为我的预设' : template.favorite ? '已保存并加入收藏' : '已保存模板')
    setDraft(undefined)
    if (!template.id) {
      setQuery('')
      if (group !== FAVORITES_GROUP_KEY || !template.favorite) setGroup('')
    }
  }

  async function toggleFavorite(template: UnifiedPromptTemplate) {
    if (template.builtin) {
      const nextFav = toggleBuiltinPromptFavorite(template.id)
      setMessage(nextFav ? `已收藏「${template.title}」` : `已取消收藏「${template.title}」`)
      return
    }
    const nextFav = !template.favorite
    const updated = await useWorkbench.getState().updatePromptTemplate(template.id, {
      title: template.title,
      body: template.body,
      negativeBody: template.negativeBody ?? '',
      description: template.description,
      parameters: template.parameters,
      category: template.category ?? '',
      favorite: nextFav,
      tags: template.tags,
    })
    if (!updated) throw new Error(useWorkbench.getState().bannerError || '无法更新收藏状态')
    if (nextFav) promoteTemplateInOrder(template.id)
    setMessage(nextFav ? `已收藏「${template.title}」` : `已取消收藏「${template.title}」`)
  }

  async function handleImport(files: FileList | null) {
    if (!files || !files.length) return
    const { createPromptTemplate, pushToast } = useWorkbench.getState()
    const summary = await importPromptFiles(Array.from(files), prompts, createPromptTemplate)
    if (summary.imported.length > 0) {
      setScope('all')
      setGroup('')
      setQuery('')
      setSelectedId(summary.imported[0].id)
      const detail = [
        `已导入 ${summary.imported.length} 条`,
        summary.skippedDuplicates ? `跳过 ${summary.skippedDuplicates} 条重复` : '',
        summary.invalidFiles.length ? `${summary.invalidFiles.length} 个文件无有效词条` : '',
      ].filter(Boolean).join('，')
      setMessage(detail)
      pushToast({ title: '个人提示词已导入', body: detail, tone: 'success' })
    } else if (summary.skippedDuplicates > 0) {
      setMessage(`所选提示词均已存在（跳过 ${summary.skippedDuplicates} 条重复）`)
    } else {
      throw new Error('未识别到有效提示词，请选择 .json、.txt 或 .md 文件')
    }
  }

  async function changeGroup(from: string, to: string) {
    const trimmedTo = to.trim()
    const affected = prompts.filter(template => template.category === from || template.tags.includes(from))
    const results = await Promise.allSettled(
      affected.map(template => api.updatePromptTemplate(template.id, buildGroupRenameUpdate(template, from, trimmedTo))),
    )
    await useWorkbench.getState().refreshPrompts()
    if (results.some(result => result.status === 'rejected')) throw new Error('部分模板的分组未能更新')
    saveGroupOrder(
      trimmedTo ? renameGroupInOrder(prefs.groupOrder, from, trimmedTo) : removeGroupFromOrder(prefs.groupOrder, from),
    )
    if (group === from) setGroup(trimmedTo)
    setMessage(trimmedTo ? `已将分组重命名为「${trimmedTo}」` : `已移除分组「${from}」`)
  }

  return <>
    <select aria-label="模板库" value={scope} onChange={event => {
      setScope(event.target.value as PromptLibraryScope)
      setGroup('')
    }}>
      <option value="all">系统提示词库（全部 {totalAllCount}）</option>
      <option value="custom">我的预设（{prompts.length}）</option>
      <option value="system">仅内置标准库（{totalSystemCount}）</option>
    </select>
    <label className="canvas-chat-template-search"><IconImageTool tool="search" size={15} />
      <input type="search" autoFocus aria-label="搜索模板" placeholder="搜索模板…" value={query}
        onChange={event => setQuery(event.target.value)} />
    </label>
    <PromptGroupBar
      variant="drawer"
      groups={groups}
      totalCount={allTemplates.length}
      favoriteCount={favoriteCount}
      activeGroup={group}
      onSelectGroup={setGroup}
      groupOrder={prefs.groupOrder}
      customGroupNames={customGroups}
      busy={action.busy}
      onRenameGroup={(from, to) => action.run(() => changeGroup(from, to))}
      onRemoveGroup={(name) => action.run(() => changeGroup(name, ''))}
    />
    <div className="canvas-chat-template-layout">
      <div className="canvas-chat-template-list">
        <div className="canvas-chat-template-list-tools">
          <button type="button" disabled={action.busy || !current.trim()} onClick={() => edit(undefined, current, true)}>
            <IconImageTool tool="favorite" size={13} />存当前
          </button>
          <button type="button" disabled={action.busy} onClick={() => edit()}>
            <IconImageTool tool="replace" size={13} />新模板
          </button>
          <button type="button" disabled={action.busy} title="从本地 JSON / TXT / MD 批量导入个人提示词"
            onClick={() => importInputRef.current?.click()}>
            <IconUpload size={13} />导入
          </button>
          <input ref={importInputRef} type="file" multiple accept=".json,.txt,.md,application/json,text/plain,text/markdown" hidden
            onChange={event => {
              const files = event.target.files
              void action.run(() => handleImport(files)).finally(() => {
                if (importInputRef.current) importInputRef.current.value = ''
              })
            }} />
        </div>
        <div ref={setTemplateListEl} className="canvas-chat-template-matches" aria-label="提示词模板列表（可拖动调整顺序）">
          {filtered.map(template => {
            const isSelected = !draft && template.id === selected?.id
            const isDragging = draggingTemplateId === template.id
            return (
              <div
                key={template.id}
                {...bindTemplateItem(template.id)}
                className={`canvas-chat-template-card${isSelected ? ' is-selected' : ''}${isDragging ? ' is-drag-source' : ''}`}
              >
                <button
                  type="button"
                  data-reorder-focus="true"
                  className="canvas-chat-template-card-main"
                  aria-pressed={isSelected}
                  aria-keyshortcuts={filtered.length > 1 ? 'Alt+ArrowUp Alt+ArrowDown' : undefined}
                  title={filtered.length > 1 ? `点击查看「${template.title}」，按住上下拖动或 Alt+方向键可排序` : template.title}
                  disabled={action.busy}
                  onClick={event => {
                    if (shouldSuppressTemplateClick(event.detail)) return
                    setSelectedId(template.id)
                    setDeleting(false)
                    setDraft(undefined)
                  }}
                >
                  <div className="canvas-chat-template-card-head">
                    <strong>{template.title}</strong>
                    <em className={template.builtin ? 'is-builtin' : 'is-custom'}>{template.builtin ? '内置' : '预设'}</em>
                  </div>
                  <span>{template.body}</span>
                  {!!template.category && <small>{template.category}</small>}
                </button>
                <button
                  type="button"
                  data-no-drag="true"
                  className={`canvas-chat-template-star${template.favorite ? ' is-fav' : ''}`}
                  aria-label={template.favorite ? `取消收藏 ${template.title}` : `收藏 ${template.title}`}
                  aria-pressed={template.favorite}
                  title={template.favorite ? '取消收藏' : '收藏到置顶'}
                  disabled={action.busy}
                  onClick={event => {
                    event.stopPropagation()
                    void action.run(() => toggleFavorite(template))
                  }}
                >
                  <IconStar size={13} filled={template.favorite} />
                </button>
              </div>
            )
          })}
          {!filtered.length && (
            <p className="canvas-chat-template-empty">
              {group === FAVORITES_GROUP_KEY
                ? '还没有收藏的提示词，点击模板右上角星标即可加入收藏'
                : allTemplates.length
                  ? '没有匹配的模板'
                  : '还没有个人预设模板，可点「导入」或「新模板」添加'}
            </p>
          )}
        </div>
        <span className="pgb-sr-only" role="status" aria-live="polite">{templateReorderAnnouncement}</span>
      </div>
      {draft ? <form className="canvas-chat-template-detail" onSubmit={event => {
        event.preventDefault(); void action.run(() => save(draft))
      }}>
        <strong>{draft.id ? '编辑模板' : draft.fromBuiltin ? '另存为我的预设' : '新模板'}</strong>
        <label>模板名称<input required value={draft.title} onChange={event => setDraft({ ...draft, title: event.target.value })} /></label>
        <label>所属分组<input value={draft.groups} placeholder="例如：对话助手、电商视觉" onChange={event => setDraft({ ...draft, groups: event.target.value })} /></label>
        <label className="canvas-chat-template-fav-check">
          <input
            type="checkbox"
            checked={draft.favorite}
            onChange={event => setDraft({ ...draft, favorite: event.target.checked })}
          />
          <span>加入我的收藏（置顶展示）</span>
        </label>
        <label>模板内容<textarea required value={draft.body} rows={9}
          onChange={event => setDraft({ ...draft, body: event.target.value })} /></label>
        <footer><button type="button" onClick={() => setDraft(undefined)}>取消</button>
          <button type="submit" className="primary" disabled={action.busy || !draft.title.trim() || !draft.body.trim()}>保存</button></footer>
      </form> : selected && <section className="canvas-chat-template-detail">
        <header>
          <div>
            <strong>{selected.title}</strong>
            <small>{selected.category} · {selected.builtin ? '内置标准库' : '我的预设'}</small>
          </div>
          <button
            type="button"
            className={selected.favorite ? 'is-fav-btn' : undefined}
            aria-pressed={selected.favorite}
            title={selected.favorite ? '取消收藏' : '收藏此模板'}
            aria-label={selected.favorite ? '取消收藏' : '收藏此模板'}
            disabled={action.busy}
            onClick={() => void action.run(() => toggleFavorite(selected))}
          >
            <IconStar size={14} filled={selected.favorite} />{selected.favorite ? '已收藏' : '收藏'}
          </button>
          <button type="button" title={selected.builtin ? '基于此内置模板另存为我的预设' : '编辑模板'}
            aria-label={selected.builtin ? '另存为我的预设' : '编辑模板'} onClick={() => edit(selected)}>
            <IconImageTool tool="pencil" size={14} />{selected.builtin ? '另存' : '编辑'}
          </button>
          {!selected.builtin && <button type="button" title="删除模板" aria-label="删除模板" onClick={() => setDeleting(true)}>
            <IconTrash size={14} />删除
          </button>}
        </header>
        <div className="canvas-chat-template-body">
          <small>提示词正文</small>
          <p>{selected.body}</p>
          {selected.negativeBody && <>
            <small className="canvas-chat-template-neg-label">负向提示词</small>
            <p>{selected.negativeBody}</p>
          </>}
        </div>
        {deleting ? <footer><span>删除此模板？</span><button type="button" onClick={() => setDeleting(false)}>取消</button>
          <button type="button" disabled={action.busy} onClick={() => void action.run(async () => {
            if (!await useWorkbench.getState().deletePromptTemplate(selected.id)) throw new Error('无法删除模板')
            setDeleting(false)
            setMessage('已删除模板')
          })}>删除</button></footer>
          : <footer>
            <button type="button" onClick={() => {
              void navigator.clipboard.writeText(selected.body).then(() => setMessage('已复制提示词'))
            }}><IconImageTool tool="copy" size={14} />复制</button>
            <button type="button" className="primary" onClick={() => onApply(selected.body)}>
              <IconImageTool tool="edit" size={14} />应用到系统提示词
            </button>
          </footer>}
      </section>}
    </div>
    <NodeError error={action.error} />
    {message && <small role="status">{message}</small>}
  </>
}

export function CanvasChatPromptLibrary({ current, onApply }: LibraryProps) {
  const pane = useRef<HTMLDialogElement>(null)
  const id = useId()
  const [visible, setVisible] = useState(false)
  function dismiss() {
    const dialog = pane.current
    if (!dialog) return
    if (typeof dialog.hidePopover === 'function') dialog.hidePopover()
    else dialog.close()
  }
  return <>
    <button type="button" className="tool-pill-btn" popoverTarget={id} aria-expanded={visible} aria-haspopup="dialog"
      onClick={() => {
        const dialog = pane.current
        if (!dialog || typeof dialog.showPopover === 'function') return
        dialog.showModal()
        setVisible(true)
      }}><IconLibrary size={14} />提示词助手</button>
    <dialog id={id} popover="auto" ref={pane} aria-labelledby={`${id}-title`}
      className="canvas-node-edit-dialog canvas-chat-template-drawer canvas-node-tools nodrag nopan nowheel"
      onToggle={event => setVisible(event.newState === 'open')} onClose={() => setVisible(false)}
      onKeyDown={event => event.stopPropagation()}>
      {visible && <>
        <header><h2 id={`${id}-title`}>提示词模板库</h2>
          <button type="button" aria-label="关闭提示词模板库" onClick={dismiss}><IconX size={15} /></button></header>
        <PromptTemplates current={current} onApply={body => { onApply(body); dismiss() }} />
      </>}
    </dialog>
  </>
}
