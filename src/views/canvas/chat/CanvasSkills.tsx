import { useRef, useState } from 'react'
import { IconImageTool, IconLibrary } from '../../../components/NavIcons'
import { useWorkbench } from '../../../store'
import { type Skill } from '../../../types'
import { NodeDialog, NodeError } from '../graph/CanvasNodeTools'
import { useNodeAction } from '../graph/canvasNodeData'

export function CanvasSkillPicker({ onUse, button = 'Skill 库' }: { onUse: (prompt: string) => void; button?: string }) {
  const skills = useWorkbench(state => state.skills)
  const [query, setQuery] = useState('')
  const matches = skills.filter(skill => (skill.name + skill.description).toLowerCase().includes(query.trim().toLowerCase()))
  return <NodeDialog title="Skill 库" button={button} icon={<IconLibrary size={14} />}>
    <div className="canvas-node-tools">
      <input type="search" aria-label="搜索 Skill" placeholder="搜索 Skill" value={query} onChange={event => setQuery(event.target.value)} />
      <div className="paint-template-list">
        {matches.map(skill => <details key={skill.id}>
          <summary>{skill.name}</summary>
          {skill.description && <p>{skill.description}</p>}
          <pre>{skill.systemPrompt}</pre>
          <form method="dialog"><button type="submit" onClick={() => onUse(skill.systemPrompt)}>使用 Skill</button></form>
        </details>)}
        {!matches.length && <p className="muted">{skills.length ? '没有匹配的 Skill' : 'Skill 库为空'}</p>}
      </div>
    </div>
  </NodeDialog>
}

export function CanvasSkillInstaller({ onInstalled }: { onInstalled: (systemPrompt: string, skillId: string) => void }) {
  const createSkill = useWorkbench(state => state.createSkill)
  const input = useRef<HTMLInputElement>(null)
  const action = useNodeAction()

  async function install(files: File[]) {
    const sources = files.filter(file => file.name.toLowerCase() === 'skill.md')
    if (!sources.length) throw new Error('所选文件夹没有 SKILL.md，请选择 Skill 所在的文件夹')
    const skills = await Promise.all(sources.map(async file => {
      if (file.size > 1024 * 1024) throw new Error(`${file.webkitRelativePath || file.name} 超过 1 MB`)
      const source = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
      const header = source.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)
      const name = header?.[1].match(/^name:\s*(.+)$/m)?.[1].trim().replace(/^['"]|['"]$/g, '')
        || file.webkitRelativePath.split('/').at(-2) || '自定义 Skill'
      const description = header?.[1].match(/^description:\s*(.+)$/m)?.[1].trim().replace(/^['"]|['"]$/g, '')
      const systemPrompt = (header ? source.slice(header[0].length) : source).trim()
      if (!systemPrompt) throw new Error(`${name} 的 SKILL.md 缺少指令内容`)
      return { name, description, systemPrompt }
    }))
    let first: Skill | undefined
    for (const skill of skills) {
      const installed = await createSkill(skill)
      if (!installed) throw new Error(`无法安装 ${skill.name}，请查看应用提示后重试`)
      first ??= installed
    }
    if (first) onInstalled(first.systemPrompt, first.id)
  }

  return <>
    <input ref={input} type="file" hidden multiple {...({ webkitdirectory: '' } as Record<string, string>)}
      onChange={event => {
        const files = Array.from(event.currentTarget.files ?? [])
        event.currentTarget.value = ''
        if (files.length) void action.run(() => install(files))
      }} />
    <button type="button" disabled={action.busy} className="tool-pill-btn" onClick={() => input.current?.click()}>
      <IconImageTool tool="replace" size={14} />{action.busy ? '安装中…' : '安装 Skill'}
    </button>
    <NodeError error={action.error} />
  </>
}
