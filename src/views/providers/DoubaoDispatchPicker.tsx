import { useEffect, useState } from 'react'
import { api } from '../../api'

export function DoubaoDispatchPicker({ value, onChange }: {
  value?: string
  onChange: (id?: string) => void
}) {
  const [models, setModels] = useState<{ id: string; name: string }[]>([])
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading')

  useEffect(() => {
    if (status !== 'loading') return
    let active = true
    api.doubaoDispatchModels().then(rows => {
      if (!active) return
      setModels(rows.filter(row => row.name !== 'Auto'))
      setStatus(rows.length ? 'ready' : 'failed')
    }).catch(() => {
      if (active) setStatus('failed')
    })
    return () => { active = false }
  }, [status])

  const missing = value && !models.some(model => model.id === value)
  return (
    <div className="stack">
      <label className="field">
        <span>调度模型</span>
        <select value={value ?? ''} onChange={event => onChange(event.target.value || undefined)}
          style={{ width: '100%', minWidth: 0 }}>
          <option value="">Auto{status === 'loading' ? '（正在加载模型…）' : ''}</option>
          {missing && <option value={value}>{value}{status === 'ready' ? '（当前账号不可用）' : ''}</option>}
          {models.map(model => <option key={model.id} value={model.id}>{model.name}</option>)}
        </select>
      </label>
      {status === 'failed' && (
        <small role="alert">无法读取模型，请检查豆包 CLI 登录状态。
          <button type="button" onClick={() => setStatus('loading')}>重试</button>
        </small>
      )}
    </div>
  )
}
