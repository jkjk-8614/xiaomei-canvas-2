import { useId, useRef, useState } from 'react'
import { api } from '../api'
import { IconImageTool, IconLibrary, IconTrash, IconX } from '../components/NavIcons'
import { useWorkbench } from '../store'
import type { PromptTemplate } from '../types'
import { useNodeAction } from './canvasNodeData'
import { NodeError } from './CanvasNodeTools'

type Draft = { id?: string; title: string; body: string; groups: string }
type LibraryProps = { current: string; onApply: (body: string) => void }

function PromptTemplates({ current, onApply }: LibraryProps) {
  const prompts = useWorkbench(state => state.prompts)
  const [query, setQuery] = useState('')
  const [group, setGroup] = useState('')
  const [selectedId, setSelectedId] = useState('')
  const [draft, setDraft] = useState<Draft>()
  const [deleting, setDeleting] = useState(false)
  const [groupEdit, setGroupEdit] = useState<{ from: string; to: string }>()
  const [message, setMessage] = useState('')
  const groups = [...new Set(prompts.flatMap(template => template.tags))]
  const action = useNodeAction()
  const term = query.trim().toLocaleLowerCase()
  const filtered = prompts.filter(template => (!group || template.tags.includes(group)) &&
    [template.title, template.body, ...template.tags].some(value => value.toLocaleLowerCase().includes(term)))
  const selected = filtered.find(template => template.id === selectedId) ?? filtered[0]

  function edit(template?: PromptTemplate, body = '') {
    setDeleting(false)
    setMessage('')
    setDraft({ id: template?.id, title: template?.title ?? '', body: template?.body ?? body,
      groups: template?.tags.join('，') ?? group })
  }

  async function save(template: Draft) {
    const { createPromptTemplate, updatePromptTemplate } = useWorkbench.getState()
    const input = { title: template.title, body: template.body, tags: template.groups.split(/[,，\n]/) }
    const saved = template.id ? await updatePromptTemplate(template.id, input) : await createPromptTemplate(input)
    if (!saved) throw new Error(useWorkbench.getState().bannerError || '无法保存模板')
    setSelectedId(saved.id)
    setMessage('已保存模板')
    setDraft(undefined)
    if (!template.id) { setQuery(''); setGroup(saved.tags[0] ?? '') }
  }

  async function changeGroup(from: string, to: string) {
    const affected = prompts.filter(template => template.tags.includes(from))
    const results = await Promise.allSettled(affected.map(template => api.updatePromptTemplate(template.id, {
      title: template.title, body: template.body,
      tags: template.tags.flatMap(tag => tag !== from ? [tag] : to ? [to] : []),
    })))
    await useWorkbench.getState().refreshPrompts()
    if (results.some(result => result.status === 'rejected')) throw new Error('部分模板的分组未能更新')
    if (group === from) setGroup(to)
    setGroupEdit(undefined)
    setMessage(to ? '已重命名分组' : '已移除分组')
  }

  return <>
    <select aria-label="模板库"><option>系统提示词库</option></select>
    <label className="canvas-chat-template-search"><IconImageTool tool="search" size={15} />
      <input type="search" autoFocus aria-label="搜索模板" placeholder="搜索模板…" value={query}
        onChange={event => setQuery(event.target.value)} />
    </label>
    <div className="canvas-chat-template-groups">
      <div className="canvas-chat-template-chips" aria-label="模板分组">
        <button type="button" aria-pressed={!group} onClick={() => setGroup('')}>全部 <small>{prompts.length}</small></button>
        {groups.map(tag => <button type="button" key={tag} aria-pressed={group === tag} onClick={() => setGroup(tag)}>
          {tag} <small>{prompts.filter(template => template.tags.includes(tag)).length}</small>
        </button>)}
      </div>
      <button type="button" aria-expanded={!!groupEdit} disabled={!groups.length} onClick={() =>
        setGroupEdit(editing => editing ? undefined : { from: group || groups[0], to: group || groups[0] })}>
        <IconImageTool tool="settings" size={13} />管理分组
      </button>
    </div>
    {groupEdit && <form className="canvas-chat-group-edit" onSubmit={event => {
      event.preventDefault()
      void action.run(() => changeGroup(groupEdit.from, groupEdit.to.trim()))
    }}>
      <select aria-label="当前分组" value={groupEdit.from} onChange={event =>
        setGroupEdit({ from: event.target.value, to: event.target.value })}>
        {groups.map(tag => <option key={tag}>{tag}</option>)}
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
            <IconImageTool tool="favorite" size={14} />存当前
          </button>
          <button type="button" disabled={action.busy} onClick={() => edit()}>
            <IconImageTool tool="replace" size={14} />新模板
          </button>
        </div>
        <div className="canvas-chat-template-matches">
          {filtered.map(template => <button type="button" key={template.id} aria-pressed={!draft && template.id === selected?.id}
            disabled={action.busy} onClick={() => { setSelectedId(template.id); setDeleting(false); setDraft(undefined) }}>
            <strong>{template.title}</strong><span>{template.body}</span>
            {!!template.tags.length && <small>{template.tags.join(' · ')}</small>}
          </button>)}
          {!filtered.length && <p>{prompts.length ? '没有匹配的模板' : '还没有提示词模板'}</p>}
        </div>
      </div>
      {draft ? <form className="canvas-chat-template-detail" onSubmit={event => {
        event.preventDefault(); void action.run(() => save(draft))
      }}>
        <strong>{draft.id ? '编辑模板' : '新模板'}</strong>
        <label>模板名称<input required value={draft.title} onChange={event => setDraft({ ...draft, title: event.target.value })} /></label>
        <label>所属分组<input value={draft.groups} onChange={event => setDraft({ ...draft, groups: event.target.value })} /></label>
        <label>模板内容<textarea required value={draft.body} rows={9}
          onChange={event => setDraft({ ...draft, body: event.target.value })} /></label>
        <footer><button type="button" onClick={() => setDraft(undefined)}>取消</button>
          <button type="submit" className="primary" disabled={action.busy || !draft.title.trim() || !draft.body.trim()}>保存</button></footer>
      </form> : selected && <section className="canvas-chat-template-detail">
        <header><div><strong>{selected.title}</strong>{!!selected.tags.length && <small>{selected.tags.join(' · ')}</small>}</div>
          <button type="button" title="编辑模板" aria-label="编辑模板" onClick={() => edit(selected)}>
            <IconImageTool tool="pencil" size={14} />编辑
          </button>
          <button type="button" title="删除模板" aria-label="删除模板" onClick={() => setDeleting(true)}>
            <IconTrash size={14} />删除
          </button></header>
        <div className="canvas-chat-template-body"><small>正向提示词</small><p>{selected.body}</p></div>
        {deleting ? <footer><span>删除此模板？</span><button type="button" onClick={() => setDeleting(false)}>取消</button>
          <button type="button" disabled={action.busy} onClick={() => void action.run(async () => {
            if (!await useWorkbench.getState().deletePromptTemplate(selected.id)) throw new Error('无法删除模板')
            setDeleting(false)
            setMessage('已删除模板')
          })}>删除</button></footer>
          : <footer>
            <button type="button" onClick={() => onApply(selected.body)}><IconImageTool tool="cornerArrow" size={14} />正向</button>
            <button type="button" className="primary" onClick={() => onApply(selected.body)}><IconImageTool tool="edit" size={14} />完整应用</button>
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
