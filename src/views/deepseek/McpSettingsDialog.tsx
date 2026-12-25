import { useEffect, useRef, useState } from 'react'
import { useDialogLightDismiss } from '../../components/dialogLightDismiss'
import { type McpServerItem } from './chatPreferences'

export function McpSettingsDialog({
  open,
  servers,
  onSave,
  onClose,
}: {
  open: boolean
  servers: McpServerItem[]
  onSave: (next: McpServerItem[]) => void
  onClose: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const lightDismiss = useDialogLightDismiss()
  const [name, setName] = useState('')
  const [command, setCommand] = useState('')

  useEffect(() => {
    const el = ref.current
    if (!el) return
    if (open && !el.open) el.showModal()
    if (!open && el.open) el.close()
  }, [open])

  return (
    <dialog
      ref={ref}
      className="ds-modal"
      aria-labelledby="ds-mcp-title"
      {...({ closedby: 'any' } as Record<string, string>)}
      onCancel={(e) => { e.preventDefault(); onClose() }}
      onClose={onClose}
      onPointerDown={lightDismiss.onPointerDown}
      onPointerUp={lightDismiss.onPointerUp}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <div className="ds-modal-card">
        <header className="ds-modal-head">
          <div>
            <h2 id="ds-mcp-title">MCP 设置</h2>
            <p>管理 DeepSeek HARNESS 关联的本地 MCP 服务与画布上下文桥接。</p>
          </div>
          <button type="button" className="ds-modal-close" aria-label="关闭 MCP 设置" onClick={onClose}>×</button>
        </header>

        <ul className="ds-mcp-list">
          {servers.map((item) => (
            <li key={item.id} className="ds-mcp-item">
              <div>
                <strong>{item.name}</strong>
                <code>{item.command}</code>
              </div>
              <div className="ds-mcp-ops">
                <label className="ds-switch">
                  <input
                    type="checkbox"
                    checked={item.enabled}
                    onChange={(e) =>
                      onSave(servers.map((s) => s.id === item.id ? { ...s, enabled: e.target.checked } : s))
                    }
                  />
                  <span>{item.enabled ? '已启用' : '已停用'}</span>
                </label>
                {!item.id.startsWith('mcp-') && (
                  <button
                    type="button"
                    className="btn small"
                    onClick={() => onSave(servers.filter((s) => s.id !== item.id))}
                  >
                    删除
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>

        <form
          className="ds-mcp-add"
          onSubmit={(e) => {
            e.preventDefault()
            if (!name.trim() || !command.trim()) return
            onSave([
              ...servers,
              { id: crypto.randomUUID(), name: name.trim(), command: command.trim(), enabled: true },
            ])
            setName('')
            setCommand('')
          }}
        >
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="服务名称（如：本地文件系统）" />
          <input value={command} onChange={(e) => setCommand(e.target.value)} placeholder="命令或端点（如：npx -y @modelcontextprotocol/server-filesystem）" />
          <button type="submit" className="btn small primary" disabled={!name.trim() || !command.trim()}>添加</button>
        </form>
      </div>
    </dialog>
  )
}
