import { useState } from 'react'
import { useWorkbench } from '../../store'
import { activeRoles, insertRole, missingRoles, referenceRoles, type ReferenceRole, type RoleBindings } from './referenceRoles'
import './ReferenceRoles.css'

function Thumb({ path }: { path: string }) {
  const src = useWorkbench(s => s.canvasPreviewCache[path]?.url ?? s.imageCache[path])
  return src ? <img src={src} draggable={false} alt="" /> : null
}

export function ReferenceRoles({ paths, bindings = {}, onChange, prompt, setPrompt, editor, expand }: {
  paths: string[]; bindings?: RoleBindings; onChange: (bindings: RoleBindings) => void
  prompt: string; setPrompt: (text: string) => void
  editor: () => HTMLTextAreaElement | null; expand?: () => void
}) {
  const [open, setOpen] = useState(false)
  const groups = activeRoles(paths, bindings)
  const missing = missingRoles(prompt, paths, bindings)
  if (!paths.length && !missing.length) return null
  function mention(role: ReferenceRole) {
    const el = editor()
    const next = insertRole(prompt, role, el?.selectionStart ?? prompt.length, el?.selectionEnd ?? prompt.length)
    expand?.()
    setPrompt(next.text)
    requestAnimationFrame(() => {
      const target = editor()
      if (!target) return
      const parent = target.closest('details')
      if (parent) parent.open = true
      target.focus()
      target.setSelectionRange(next.cursor, next.cursor)
    })
  }
  return <div className="xm-reference-roles nodrag nopan nowheel">
    <div className="xm-role-line">
      {!!paths.length && <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        素材用途 {open ? '⌃' : '⌄'}
      </button>}
      {[...groups].map(([role, indices]) => <button type="button" key={role}
        title={'插入 @' + role + ' · 当前素材 ' + indices.join('、')} onClick={() => mention(role)}>
        @{role}<small>{indices.join('、')}</small>
      </button>)}
      {!groups.size && !!paths.length && <small>为图片指定用途后，点击 @标签 插入提示词</small>}
    </div>
    {!!missing.length && <small role="alert">缺少素材 {missing.map(r => '@' + r).join('、')}</small>}
    {open && !!paths.length && <div className="xm-role-grid">
      {[...new Set(paths)].map((path, i) => <label key={path} title={path.split(/[\\/]/).pop()}>
        <Thumb path={path} /><span>图 {i + 1}</span>
        <select aria-label={'图 ' + (i + 1) + ' 的素材用途'} value={bindings[path] ?? ''}
          onChange={event => {
            const next = { ...bindings }
            const value = event.target.value as ReferenceRole
            if (value) next[path] = value
            else delete next[path]
            onChange(next)
          }}>
          <option value="">未指定</option>
          {referenceRoles.map(role => <option key={role} value={role}>{role}</option>)}
        </select>
      </label>)}
    </div>}
  </div>
}
