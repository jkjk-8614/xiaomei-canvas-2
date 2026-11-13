import { useState } from 'react'
import { useWorkbench } from '../store'
import type { Provider } from '../types'

function parseModels(text: string): string[] {
  return text
    .split(/[\n,]/)
    .map((s) => s.trim())
    .filter(Boolean)
}

export function SettingsView() {
  const {
    providers,
    createProvider,
    updateProvider,
    deleteProvider,
    setProviderKey,
    clearProviderKey,
    fetchProviderModels,
  } = useWorkbench()

  const [editingId, setEditingId] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [baseUrl, setBaseUrl] = useState('https://api.openai.com')
  const [modelsText, setModelsText] = useState('gpt-image-1')
  const [keyDrafts, setKeyDrafts] = useState<Record<string, string>>({})
  const [busyId, setBusyId] = useState<string | null>(null)

  function beginEdit(p: Provider) {
    setEditingId(p.id)
    setName(p.name)
    setBaseUrl(p.baseUrl)
    setModelsText(p.models.join('\n'))
  }

  function resetForm() {
    setEditingId(null)
    setName('')
    setBaseUrl('https://api.openai.com')
    setModelsText('gpt-image-1')
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    const payload = {
      name,
      baseUrl,
      models: parseModels(modelsText),
    }
    if (editingId) {
      const ok = await updateProvider(editingId, payload)
      if (ok) resetForm()
    } else {
      const ok = await createProvider(payload)
      if (ok) resetForm()
    }
  }

  async function handleSaveKey(id: string) {
    const key = keyDrafts[id]?.trim() ?? ''
    if (!key) return
    setBusyId(id)
    const ok = await setProviderKey(id, key)
    setBusyId(null)
    if (ok) {
      setKeyDrafts((prev) => ({ ...prev, [id]: '' }))
    }
  }

  async function handleFetchModels(id: string) {
    setBusyId(id)
    await fetchProviderModels(id)
    setBusyId(null)
  }

  return (
    <div className="split-grid">
      <section className="card">
        <h2>{editingId ? '编辑 API 平台' : '新增 API 平台'}</h2>
        <p className="muted">
          支持任意 OpenAI 兼容图片接口（文生图 <code>/v1/images/generations</code>、图生图{' '}
          <code>/v1/images/edits</code>）。密钥单独保存在系统凭据库中。
        </p>
        <form onSubmit={handleSubmit} className="stack">
          <label className="field">
            <span>平台名称</span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="例如：OpenAI 官方 / 本地网关"
              required
            />
          </label>
          <label className="field">
            <span>接口根地址</span>
            <input
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder="https://api.example.com"
              required
            />
          </label>
          <label className="field">
            <span>可用模型（每行或逗号分隔一个，也可保存密钥后自动拉取）</span>
            <textarea
              rows={4}
              value={modelsText}
              onChange={(e) => setModelsText(e.target.value)}
              placeholder="gpt-image-1"
            />
          </label>
          <div className="row">
            <button type="submit" className="btn primary">
              {editingId ? '保存修改' : '添加平台'}
            </button>
            {editingId && (
              <button type="button" className="btn" onClick={resetForm}>
                取消编辑
              </button>
            )}
          </div>
        </form>
      </section>

      <section className="card">
        <h2>已配置的平台（{providers.length}）</h2>
        {providers.length === 0 ? (
          <p className="muted">还没有配置任何平台，请先在左侧添加。</p>
        ) : (
          <ul className="provider-list">
            {providers.map((p) => (
              <li key={p.id} className="provider-item">
                <div className="provider-head">
                  <div>
                    <strong>{p.name}</strong>
                    <span className={`badge ${p.hasKey ? 'ok' : 'warn'}`}>
                      {p.hasKey ? '已存密钥' : '未设密钥'}
                    </span>
                  </div>
                  <div className="row">
                    <button type="button" className="btn small" onClick={() => beginEdit(p)}>
                      编辑
                    </button>
                    <button
                      type="button"
                      className="btn small"
                      disabled={busyId === p.id}
                      onClick={() => handleFetchModels(p.id)}
                    >
                      拉取模型
                    </button>
                    <button
                      type="button"
                      className="btn small danger"
                      onClick={() => deleteProvider(p.id)}
                    >
                      删除
                    </button>
                  </div>
                </div>
                <div className="muted mono">{p.baseUrl}</div>
                <div className="chips">
                  {p.models.length === 0 ? (
                    <span className="muted">未配置模型</span>
                  ) : (
                    p.models.map((m) => (
                      <span key={m} className="chip">
                        {m}
                      </span>
                    ))
                  )}
                </div>
                <div className="row key-row">
                  <input
                    type="password"
                    placeholder={p.hasKey ? '输入新密钥以覆盖…' : '输入 API Key…'}
                    value={keyDrafts[p.id] ?? ''}
                    onChange={(e) =>
                      setKeyDrafts((prev) => ({ ...prev, [p.id]: e.target.value }))
                    }
                  />
                  <button
                    type="button"
                    className="btn small primary"
                    disabled={busyId === p.id || !(keyDrafts[p.id]?.trim())}
                    onClick={() => handleSaveKey(p.id)}
                  >
                    保存密钥
                  </button>
                  {p.hasKey && (
                    <button
                      type="button"
                      className="btn small"
                      disabled={busyId === p.id}
                      onClick={() => clearProviderKey(p.id)}
                    >
                      清除密钥
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
