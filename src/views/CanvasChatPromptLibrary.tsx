import { useId, useMemo, useRef, useState } from 'react'
import { api } from '../api'
import { IconImageTool, IconLibrary, IconTrash, IconUpload, IconX } from '../components/NavIcons'
import { useWorkbench } from '../store'
import { useNodeAction } from './canvasNodeData'
import { NodeError } from './CanvasNodeTools'
import {
  importPromptFiles,
  mergePromptTemplates,
  type PromptLibraryScope,
  type UnifiedPromptTemplate,
} from './promptLibraryData'

type Draft = { id?: string; fromBuiltin?: boolean; title: string; body: string; negativeBody: string; groups: string }
type LibraryProps = { current: string; onApply: (body: string) => void }

function PromptTemplates({ current, onApply }: LibraryProps) {
  const prompts = useWorkbench(state => state.prompts)
  const [scope, setScope] = useState<PromptLibraryScope>('all')
  const [query, setQuery] = useState('')
  const [group, setGroup] = useState('')
  const [selectedId, setSelectedId] = useState('')
  const [draft, setDraft] = useState<Draft>()
  const [deleting, setDeleting] = useState(false)
  const [groupEdit, setGroupEdit] = useState<{ from: string; to: string }>()
  const [message, setMessage] = useState('')
  const importInputRef = useRef<HTMLInputElement>(null)
  const action = useNodeAction()

  const allTemplates = useMemo(() => mergePromptTemplates(prompts, scope), [prompts, scope])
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
    return [...counts.entries()]
  }, [allTemplates])

  const term = query.trim().toLocaleLowerCase()
  const filtered = useMemo(
    () =>
      allTemplates.filter(template => {
        if (group && template.category !== group && !template.tags.includes(group)) return false
        if (!term) return true
        return [template.title, template.description ?? '', template.body, template.negativeBody, template.category, ...template.tags]
          .some(value => value.toLocaleLowerCase().includes(term))
      }),
    [allTemplates, group, term],
  )
  const selected = filtered.find(template => template.id === selectedId) ?? filtered[0]

  function edit(template?: UnifiedPromptTemplate, body = '') {
    setDeleting(false)
    setMessage('')
    const isBuiltin = Boolean(template?.builtin)
    setDraft({
      id: isBuiltin ? undefined : template?.id,
      fromBuiltin: isBuiltin,
      title: template?.title ?? '',
      body: template?.body ?? body,
      negativeBody: template?.negativeBody ?? '',
      groups: template ? (template.category || template.tags.join('，')) : group,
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
      tags: tags.length ? tags : [category],
    }
    const saved = template.id ? await updatePromptTemplate(template.id, input) : await createPromptTemplate(input)
    if (!saved) throw new Error(useWorkbench.getState().bannerError || '无法保存模板')
    setSelectedId(saved.id)
    setMessage(template.fromBuiltin ? '已另存为我的预设' : '已保存模板')
    setDraft(undefined)
    if (!template.id) {
      setQuery('')
      setGroup('')
    }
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
    const affected = prompts.filter(template => template.category === from || template.tags.includes(from))
    const results = await Promise.allSettled(affected.map(template => api.updatePromptTemplate(template.id, {
      title: template.title,
      body: template.body,
      negativeBody: template.negativeBody ?? '',
      category: template.category === from ? to : (template.category ?? ''),
      tags: template.tags.flatMap(tag => tag !== from ? [tag] : to ? [to] : []),
    })))
    await useWorkbench.getState().refreshPrompts()
    if (results.some(result => result.status === 'rejected')) throw new Error('部分模板的分组未能更新')
    if (group === from) setGroup(to)
    setGroupEdit(undefined)
    setMessage(to ? '已重命名分组' : '已移除分组')
  }

  return <>
    <select aria-label="模板库" value={scope} onChange={event => {
      setScope(event.target.value as PromptLibraryScope)
      setGroup('')
    }}>
      <option value="all">系统提示词库（全部 {mergePromptTemplates(prompts).length}）</option>
      <option value="custom">我的预设（{prompts.length}）</option>
      <option value="system">仅内置标准库（{mergePromptTemplates([], 'system').length}）</option>
    </select>
    <label className="canvas-chat-template-search"><IconImageTool tool="search" size={15} />
      <input type="search" autoFocus aria-label="搜索模板" placeholder="搜索模板…" value={query}
        onChange={event => setQuery(event.target.value)} />
    </label>
    <div className="canvas-chat-template-groups">
      <div className="canvas-chat-template-chips" aria-label="模板分组">
        <button type="button" aria-pressed={!group} onClick={() => setGroup('')}>全部 <small>{allTemplates.length}</small></button>
        {groups.map(([tag, count]) => <button type="button" key={tag} aria-pressed={group === tag} onClick={() => setGroup(tag)}>
          {tag} <small>{count}</small>
        </button>)}
      </div>
      <button type="button" aria-expanded={!!groupEdit} disabled={!customGroups.length} onClick={() =>
        setGroupEdit(editing => editing ? undefined : { from: customGroups.includes(group) ? group : customGroups[0], to: customGroups.includes(group) ? group : customGroups[0] })}>
        <IconImageTool tool="settings" size={13} />管理分组
      </button>
    </div>
    {groupEdit && <form className="canvas-chat-group-edit" onSubmit={event => {
      event.preventDefault()
      void action.run(() => changeGroup(groupEdit.from, groupEdit.to.trim()))
    }}>
      <select aria-label="当前分组" value={groupEdit.from} onChange={event =>
        setGroupEdit({ from: event.target.value, to: event.target.value })}>
        {customGroups.map(tag => <option key={tag}>{tag}</option>)}
      </select>
      <input aria-label="分组新名称" value={groupEdit.to} onChange={event =>
        setGroupEdit({ ...groupEdit, to: event.target.value })} />
      <button type="submit" disabled={action.busy || !groupEdit.to.trim() || groupEdit.to.trim() === groupEdit.from}>重命名</button>
      <button type="button" disabled={action.busy} onClick={() => void action.run(() => changeGroup(groupEdit.from, ''))}>移除分组</button>
    </form>}
    <div className="canvas-chat-template-layout">
      <div className="canvas-chat-template-list">
        <div className="canvas-chat-template-list-tools">
          <button type="button" disabled={action.busy || !current.trim()} onClick={() => edit(undefined, current)}>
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
        <div className="canvas-chat-template-matches">
          {filtered.map(template => <button type="button" key={template.id} aria-pressed={!draft && template.id === selected?.id}
            disabled={action.busy} onClick={() => { setSelectedId(template.id); setDeleting(false); setDraft(undefined) }}>
            <div className="canvas-chat-template-card-head">
              <strong>{template.title}</strong>
              <em className={template.builtin ? 'is-builtin' : 'is-custom'}>{template.builtin ? '内置' : '预设'}</em>
            </div>
            <span>{template.body}</span>
            {!!template.category && <small>{template.category}</small>}
          </button>)}
          {!filtered.length && <p>{allTemplates.length ? '没有匹配的模板' : '还没有个人预设模板，可点「导入」或「新模板」添加'}</p>}
        </div>
      </div>
      {draft ? <form className="canvas-chat-template-detail" onSubmit={event => {
        event.preventDefault(); void action.run(() => save(draft))
      }}>
        <strong>{draft.id ? '编辑模板' : draft.fromBuiltin ? '另存为我的预设' : '新模板'}</strong>
        <label>模板名称<input required value={draft.title} onChange={event => setDraft({ ...draft, title: event.target.value })} /></label>
        <label>所属分组<input value={draft.groups} placeholder="例如：对话助手、电商视觉" onChange={event => setDraft({ ...draft, groups: event.target.value })} /></label>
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
