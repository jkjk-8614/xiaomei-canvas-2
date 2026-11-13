import { useState } from 'react'
import { useWorkbench } from '../store'
import type { Provider } from '../types'

interface RecommendedPreset {
  name: string
  baseUrl: string
  models: string[]
  protocol: string
  note: string
}

const RECOMMENDED_PRESETS: RecommendedPreset[] = [
  {
    name: 'OpenAI 官方兼容',
    baseUrl: 'https://api.openai.com/v1',
    models: ['gpt-image-1', 'gpt-4o', 'gpt-4o-mini'],
    protocol: 'OpenAI Images & Chat',
    note: '标准 /v1/images/generations 与 /v1/chat/completions 接口',
  },
  {
    name: 'DeepSeek 官方',
    baseUrl: 'https://api.deepseek.com/v1',
    models: ['deepseek-chat', 'deepseek-reasoner'],
    protocol: 'OpenAI Chat 兼容',
    note: '用于智能对话、商品分析与设计大脑策划',
  },
  {
    name: 'Gemini / 聚合网关',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    models: ['gemini-2.5-flash', 'gemini-2.5-pro'],
    protocol: 'OpenAI 兼容多模态',
    note: '支持多张参考图对比与视觉分析',
  },
]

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

  const [selectedId, setSelectedId] = useState<string | null>(
    providers[0]?.id ?? null,
  )
  const [sideMode, setSideMode] = useState<'list' | 'recommend' | 'search'>('list')
  const [showAddModal, setShowAddModal] = useState(false)

  const [name, setName] = useState('')
  const [baseUrl, setBaseUrl] = useState('https://api.openai.com/v1')
  const [modelsText, setModelsText] = useState('gpt-image-1')
  const [noteText, setNoteText] = useState('')
  const [keyDrafts, setKeyDrafts] = useState<Record<string, string>>({})
  const [busyId, setBusyId] = useState<string | null>(null)

  const activeProvider =
    providers.find((p) => p.id === selectedId) ?? providers[0] ?? null

  function openNewModal(preset?: RecommendedPreset) {
    setName(preset?.name ?? '')
    setBaseUrl(preset?.baseUrl ?? 'https://api.openai.com/v1')
    setModelsText((preset?.models ?? ['gpt-image-1']).join('\n'))
    setNoteText(preset?.note ?? '')
    setShowAddModal(true)
  }

  async function handleCreateSubmit(e: React.FormEvent) {
    e.preventDefault()
    const created = await createProvider({
      name,
      baseUrl,
      models: parseModels(modelsText),
    })
    if (created) {
      setSelectedId(created.id)
      setShowAddModal(false)
    }
  }

  async function handleUpdateActive(p: Provider, nextModels: string[], nextUrl: string, nextName: string) {
    await updateProvider(p.id, {
      name: nextName,
      baseUrl: nextUrl,
      models: nextModels,
    })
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
    <div className="page-container">
      {/* 原版顶部 Banner */}
      <header className="page-banner">
        <div>
          <h1>API 设置</h1>
          <p className="muted">
            管理平台地址、模型列表和 Key。Key 写入系统安全凭据库，页面不会回显完整内容。
          </p>
        </div>
        <span className="badge ok">已就绪 · {providers.length} 个平台</span>
      </header>

      <div className="api-layout">
        {/* 原版左侧：平台列表 + 新增平台 / 推荐API / 联网搜索 */}
        <aside className="card api-sidebar">
          <div className="row between">
            <strong>平台列表</strong>
            <button
              type="button"
              className="btn small primary"
              onClick={() => openNewModal()}
            >
              ＋ 新增平台
            </button>
          </div>

          <div className="segmented">
            <button
              type="button"
              className={sideMode === 'list' ? 'active' : ''}
              onClick={() => setSideMode('list')}
            >
              已配平台
            </button>
            <button
              type="button"
              className={sideMode === 'recommend' ? 'active' : ''}
              onClick={() => setSideMode('recommend')}
            >
              推荐API
            </button>
            <button
              type="button"
              className={sideMode === 'search' ? 'active' : ''}
              onClick={() => setSideMode('search')}
            >
              联网搜索
            </button>
          </div>

          {sideMode === 'list' && (
            <ul className="provider-list">
              {providers.length === 0 ? (
                <li className="muted">暂无平台，点击上方「新增平台」或切到「推荐API」一键添加。</li>
              ) : (
                providers.map((p) => (
                  <li
                    key={p.id}
                    className={`provider-nav-item ${activeProvider?.id === p.id ? 'active' : ''}`}
                    onClick={() => setSelectedId(p.id)}
                  >
                    <div className="row between">
                      <strong>{p.name}</strong>
                      <span className={`badge ${p.hasKey ? 'ok' : 'warn'}`}>
                        {p.hasKey ? '已配 Key' : '未配 Key'}
                      </span>
                    </div>
                    <div className="muted mono">{p.baseUrl}</div>
                  </li>
                ))
              )}
            </ul>
          )}

          {sideMode === 'recommend' && (
            <div className="stack">
              <p className="muted">选择平台后可以一键填写请求地址和协议。</p>
              {RECOMMENDED_PRESETS.map((preset) => (
                <div key={preset.name} className="provider-item">
                  <div className="row between">
                    <strong>{preset.name}</strong>
                    <button
                      type="button"
                      className="btn small primary"
                      onClick={() => openNewModal(preset)}
                    >
                      一键填入
                    </button>
                  </div>
                  <div className="muted mono">{preset.baseUrl}</div>
                  <div className="muted">{preset.note}</div>
                </div>
              ))}
              <p className="muted">
                提示：账户内需要至少 0.05 元余额，才能验证地址并拉取模型。
              </p>
            </div>
          )}

          {sideMode === 'search' && (
            <div className="stack">
              <p className="muted">
                支持为智能对话与商品分析开启联网检索增强。
              </p>
            </div>
          )}
        </aside>

        {/* 原版右侧：选中平台的详细配置面板 */}
        <section className="card">
          {!activeProvider ? (
            <div className="empty-box">
              <p>请先在左侧选择或新增一个 API 平台。</p>
              <button
                type="button"
                className="btn primary"
                onClick={() => openNewModal()}
              >
                添加推荐 API
              </button>
            </div>
          ) : (
            <div className="stack">
              <div className="row between">
                <div>
                  <h2>{activeProvider.name}</h2>
                  <span className="muted mono">{activeProvider.baseUrl}</span>
                </div>
                <div className="row">
                  <button
                    type="button"
                    className="btn small primary"
                    disabled={busyId === activeProvider.id}
                    onClick={() => handleFetchModels(activeProvider.id)}
                  >
                    ↻ 验证地址并拉取模型
                  </button>
                  <button
                    type="button"
                    className="btn small danger"
                    onClick={() => deleteProvider(activeProvider.id)}
                  >
                    删除平台
                  </button>
                </div>
              </div>

              <label className="field">
                <span>请求地址 (Base URL)</span>
                <input
                  value={activeProvider.baseUrl}
                  onChange={(e) =>
                    void handleUpdateActive(
                      activeProvider,
                      activeProvider.models,
                      e.target.value,
                      activeProvider.name,
                    )
                  }
                />
              </label>

              <div className="field">
                <span>API 密钥 (写入系统凭据库，不回显明文)</span>
                <div className="row key-row">
                  <input
                    type="password"
                    placeholder={
                      activeProvider.hasKey
                        ? '已保存密钥，输入新密钥可覆盖…'
                        : '输入 sk-... 密钥'
                    }
                    value={keyDrafts[activeProvider.id] ?? ''}
                    onChange={(e) =>
                      setKeyDrafts((prev) => ({
                        ...prev,
                        [activeProvider.id]: e.target.value,
                      }))
                    }
                  />
                  <button
                    type="button"
                    className="btn primary"
                    disabled={
                      busyId === activeProvider.id ||
                      !keyDrafts[activeProvider.id]?.trim()
                    }
                    onClick={() => handleSaveKey(activeProvider.id)}
                  >
                    保存 Key
                  </button>
                  {activeProvider.hasKey && (
                    <button
                      type="button"
                      className="btn"
                      onClick={() => clearProviderKey(activeProvider.id)}
                    >
                      清除 Key
                    </button>
                  )}
                </div>
              </div>

              <label className="field">
                <span>
                  模型列表（共 {activeProvider.models.length} 个，每行一个或点击上方「拉取模型」）
                </span>
                <textarea
                  rows={6}
                  value={activeProvider.models.join('\n')}
                  onChange={(e) =>
                    void handleUpdateActive(
                      activeProvider,
                      parseModels(e.target.value),
                      activeProvider.baseUrl,
                      activeProvider.name,
                    )
                  }
                />
              </label>

              <div className="chips">
                {activeProvider.models.map((m) => (
                  <span key={m} className="chip">
                    {m}
                  </span>
                ))}
              </div>
            </div>
          )}
        </section>
      </div>

      {/* 原版「添加推荐 API」弹窗 */}
      {showAddModal && (
        <div className="lightbox" onClick={() => setShowAddModal(false)}>
          <div
            className="lightbox-inner"
            style={{ width: 520 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="row between">
              <h2>添加推荐 API</h2>
              <button
                type="button"
                className="btn small"
                onClick={() => setShowAddModal(false)}
              >
                关闭
              </button>
            </div>
            <form onSubmit={handleCreateSubmit} className="stack">
              <label className="field">
                <span>平台名称</span>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="例如：OpenAI / DeepSeek / 聚合网关"
                  required
                />
              </label>
              <label className="field">
                <span>请求地址</span>
                <input
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                  placeholder="https://api.example.com/v1"
                  required
                />
              </label>
              <label className="field">
                <span>模型列表（每行一个，保存密钥后可自动拉取）</span>
                <textarea
                  rows={4}
                  value={modelsText}
                  onChange={(e) => setModelsText(e.target.value)}
                />
              </label>
              <label className="field">
                <span>平台说明（可选）</span>
                <input
                  value={noteText}
                  onChange={(e) => setNoteText(e.target.value)}
                  placeholder="备注协议或用途"
                />
              </label>
              <div className="row" style={{ justifyContent: 'flex-end' }}>
                <button
                  type="button"
                  className="btn"
                  onClick={() => setShowAddModal(false)}
                >
                  取消
                </button>
                <button type="submit" className="btn primary">
                  保存
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
