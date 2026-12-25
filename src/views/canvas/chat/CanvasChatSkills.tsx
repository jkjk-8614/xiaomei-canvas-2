import { useState } from 'react'
import { api } from '../../../api'
import { IconImageTool, IconTrash } from '../../../components/NavIcons'
import { useWorkbench } from '../../../store'
import type { Skill, SkillUpdate } from '../../../types'
import { useNodeAction } from '../graph/canvasNodeData'
import { NodeDialog, NodeError } from '../graph/CanvasNodeTools'

type SkillListProps = { activeId?: string; onUse: (id: string) => void }

export function CanvasChatSkillLibrary({ activeId, onUse, manage }: SkillListProps & { manage?: boolean }) {
  const skills = useWorkbench(state => state.skills)
  const action = useNodeAction()
  const [query, setQuery] = useState('')
  const [managerOpen, setManagerOpen] = useState(false)
  const [rename, setRename] = useState<{ id: string; name: string }>()
  const [removal, setRemoval] = useState<string>()
  const term = query.trim().toLocaleLowerCase()
  const matching = skills.filter(skill => `${skill.name} ${skill.description}`.toLocaleLowerCase().includes(term))
    .sort((a, b) => Number(Boolean(b.favorite)) - Number(Boolean(a.favorite)) || a.name.localeCompare(b.name, 'zh-CN'))

  async function update(skill: Skill, input: SkillUpdate) {
    const updated = await api.updateSkill(skill.id, input)
    useWorkbench.setState(state => ({ skills: state.skills.map(item => item.id === skill.id ? updated : item) }))
  }

  return <section className="canvas-chat-skill-library canvas-node-tools nowheel" aria-label="Skill 库列表">
    <header className="canvas-chat-skill-heading">
      <strong>Skill 库</strong><span>{term ? `${matching.length} / ${skills.length}` : `${skills.length} 个`}</span>
      {!manage && <NodeDialog title="Skill 管理" button="管理" className="canvas-chat-skill-manager"
        onOpenChange={setManagerOpen} icon={<IconImageTool tool="settings" size={12} />}>
        {managerOpen && <CanvasChatSkillLibrary activeId={activeId} onUse={onUse} manage />}
      </NodeDialog>}
    </header>
    <label className="canvas-chat-skill-search"><IconImageTool tool="search" size={13} />
      <input type="search" aria-label="搜索 Skill 名称或说明" placeholder="搜索 Skill 名称或说明"
        value={query} onChange={event => setQuery(event.target.value)} />
    </label>
    <ul className="canvas-chat-skill-items nowheel">
      {matching.map(skill => <li key={skill.id} className="canvas-chat-skill-item" aria-label={skill.name}>
        <button type="button" aria-label={`${skill.favorite ? '取消收藏' : '收藏'} Skill「${skill.name}」`}
          aria-pressed={Boolean(skill.favorite)} title={skill.favorite ? '取消收藏' : '收藏并置顶'}
          disabled={action.busy} onClick={() => void action.run(() => update(skill, { favorite: !skill.favorite }))}>
          <IconImageTool tool="favorite" size={14} />
        </button>
        <div className="canvas-chat-skill-name" title={skill.description || skill.name}>
          <strong>{skill.name}</strong><small>已保存</small>
        </div>
        <button type="button" aria-pressed={skill.id === activeId} onClick={() => onUse(skill.id)}>
          {skill.id === activeId ? '已调用' : '调用'}
        </button>
        <button type="button" title="重命名 Skill" aria-label={`重命名 ${skill.name}`} disabled={action.busy}
          onClick={() => { setRemoval(undefined); setRename({ id: skill.id, name: skill.name }) }}>
          <IconImageTool tool="pencil" size={13} />
        </button>
        <button type="button" title="从 Skill 库删除" aria-label={`删除 ${skill.name}`} disabled={action.busy}
          onClick={() => { setRename(undefined); setRemoval(skill.id) }}><IconTrash size={13} /></button>
        {rename?.id === skill.id && <form className="canvas-chat-skill-edit" onSubmit={event => {
          event.preventDefault()
          void action.run(async () => { await update(skill, { name: rename.name }); setRename(undefined) })
        }}><input aria-label="Skill 名称" autoFocus required value={rename.name}
          onChange={event => setRename({ id: skill.id, name: event.target.value })} />
          <button type="submit" disabled={action.busy || !rename.name.trim()}>保存</button>
          <button type="button" onClick={() => setRename(undefined)}>取消</button></form>}
        {removal === skill.id && <div className="canvas-chat-skill-edit">
          <span>从 Skill 库删除此项？</span>
          <button type="button" disabled={action.busy} onClick={() => void action.run(async () => {
            await api.deleteSkill(skill.id)
            useWorkbench.setState(state => ({ skills: state.skills.filter(item => item.id !== skill.id) }))
            setRemoval(undefined)
          })}>删除</button>
          <button type="button" onClick={() => setRemoval(undefined)}>取消</button>
        </div>}
      </li>)}
    </ul>
    {!matching.length && <small>{skills.length ? '没有匹配的 Skill' : 'Skill 库为空'}</small>}
    <NodeError error={action.error} />
  </section>
}
