import { useEffect, useState, type FormEvent } from 'react'
import { api } from '../api'
import { useWorkbench } from '../store'
import type { CliStatus, CliTransport, Provider, ProviderInput } from '../types'
import './SettingsView.css'

type PresetKey =
  | '6789api'
  | 'comfly'
  | 'openrouter'
  | 'qianwen'
  | 'soon'
  | 'scnet'
  | 'amd'
  | 'inferx'

interface PresetItem {
  key: PresetKey
  name: string
  address: string
  types: string[]
}

const presets: PresetItem[] = [
  { key: '6789api', name: '6789API', address: 'https://www.6789api.top', types: ['图像', '视频', 'LLM'] },
  { key: 'comfly', name: 'comfly', address: 'https://ai.comfly.org', types: ['图像', '视频', 'LLM'] },
  { key: 'openrouter', name: 'openrouter', address: 'https://openrouter.ai/api/v1', types: ['视频', 'LLM'] },
  { key: 'qianwen', name: '千问', address: 'https://maas.qianwenaiapi.com/compatible-mode/v1', types: ['LLM'] },
  { key: 'soon', name: 'soon', address: 'https://api.soonstudio.ai/v1', types: ['图像'] },
  { key: 'scnet', name: '超算互联网', address: 'https://api.scnet.cn/api/llm/v1', types: ['视频'] },
  { key: 'amd', name: 'amd', address: 'https://developer.amd.com.cn/radeon/api/v1', types: ['LLM'] },
  { key: 'inferx', name: 'inferx', address: 'https://model.inferx.net/endpoints/v1', types: ['LLM'] },
]

const cliMeta = {
  dreamina: {
    name: '即梦 CLI',
    shortName: '即梦 CLI',
    badge: 'DREAMINA',
    type: '文生图与图生图',
    versionLabel: '最新版本',
    versionTone: 'ok' as const,
    version: '1.2.0',
    login: 'dreamina login',
    docs: 'https://dreamina.capcut.com/ai-tool/install',
  },
  codex: {
    name: 'GPT CLI (Codex)',
    shortName: 'GPT CLI',
    badge: 'CODEX',
    type: '文本对话与参考图分析',
    versionLabel: '有新版本',
    versionTone: 'warn' as const,
    version: '0.167.2',
    login: 'codex login',
    docs: 'https://developers.openai.com/codex/cli/',
  },
  antigravity: {
    name: 'Antigravity CLI',
    shortName: 'Antigravity CLI',
    badge: 'GEMINI-CLI',
    type: '文本对话',
    versionLabel: '最新版本',
    versionTone: 'ok' as const,
    version: '1.5.8',
    login: 'agy acp --login',
    docs: 'https://antigravity.google/docs/getting-started?tab=cli',
  },
} satisfies Record<
  CliTransport,
  {
    name: string
    shortName: string
    badge: string
    type: string
    versionLabel: string
    versionTone: 'ok' | 'warn'
    version: string
    login: string
    docs: string
  }
>

function BrandIcon({ presetKey, isCli }: { presetKey?: PresetKey; isCli?: boolean }) {
  if (isCli) {
    return (
      <span className="api-platform-icon is-cli" aria-hidden="true">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
          <rect x="2" y="3" width="20" height="18" rx="4" fill="#3b3e45" />
          <path d="M7 9l3.5 3L7 15" stroke="#ffffff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M12.5 15h4.5" stroke="#ffffff" strokeWidth="2" strokeLinecap="round" />
        </svg>
      </span>
    )
  }

  switch (presetKey) {
    case '6789api':
      return (
        <span className="api-platform-icon" aria-hidden="true">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
            <defs>
              <linearGradient id="g6789" x1="3" y1="3" x2="21" y2="21" gradientUnits="userSpaceOnUse">
                <stop stopColor="#ff4db8" />
                <stop offset="0.5" stopColor="#7c4dff" />
                <stop offset="1" stopColor="#00d2ff" />
              </linearGradient>
            </defs>
            <circle cx="12" cy="12" r="7.5" stroke="url(#g6789)" strokeWidth="3.2" />
            <circle cx="15" cy="9" r="2" fill="#ff4db8" />
          </svg>
        </span>
      )
    case 'comfly':
      return (
        <span className="api-platform-icon" aria-hidden="true">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
            <circle cx="12" cy="12" r="8" fill="#18181b" />
            <circle cx="12" cy="12" r="4.8" stroke="#facc15" strokeWidth="2.4" />
            <circle cx="12" cy="12" r="1.6" fill="#facc15" />
          </svg>
        </span>
      )
    case 'openrouter':
      return (
        <span className="api-platform-icon" aria-hidden="true">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
            <rect x="2.5" y="2.5" width="19" height="19" rx="4.5" fill="#111317" />
            <path d="M7.5 12a4.5 4.5 0 0 1 7.6-3.2L17 10.5M16.5 12a4.5 4.5 0 0 1-7.6 3.2L7 13.5" stroke="#ffffff" strokeWidth="2" strokeLinecap="round" />
          </svg>
        </span>
      )
    case 'qianwen':
      return (
        <span className="api-platform-icon" aria-hidden="true">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
            <path d="M12 3.5l2.7 4.7 5.3.9-3.8 3.9.9 5.3L12 15.8l-5.1 2.5.9-5.3-3.8-3.9 5.3-.9L12 3.5z" stroke="#3b49df" strokeWidth="2" fill="#e0e7ff" />
          </svg>
        </span>
      )
    case 'soon':
      return (
        <span className="api-platform-icon" aria-hidden="true">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
            <circle cx="12" cy="12" r="8.5" fill="#facc15" />
            <path d="M8.5 10.2c1.2-1.4 5.8-1.4 7 0M8.2 13.8c1.5 1.4 6.1 1.4 7.6 0" stroke="#18181b" strokeWidth="2.2" strokeLinecap="round" />
          </svg>
        </span>
      )
    case 'scnet':
      return (
        <span className="api-platform-icon" aria-hidden="true">
          <svg width="26" height="24" viewBox="0 0 28 24" fill="none">
            <text x="2" y="15" fontSize="8.2" fontWeight="800" fill="#dc2626">SC</text>
            <text x="13.5" y="15" fontSize="7.6" fontWeight="700" fill="#1f2937">Net</text>
          </svg>
        </span>
      )
    case 'amd':
      return (
        <span className="api-platform-icon" aria-hidden="true">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
            <rect x="2.5" y="2.5" width="19" height="19" rx="3.5" fill="#141414" />
            <path d="M7 7h10v10l-3.2-3.2V10.2H10.2L7 7zM9.5 11.8l-2.5 2.5V17h2.7l2.5-2.5-2.7-2.7z" fill="#ffffff" />
          </svg>
        </span>
      )
    case 'inferx':
      return (
        <span className="api-platform-icon" aria-hidden="true">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
            <rect x="2.5" y="2.5" width="19" height="19" rx="4" fill="#4b5563" />
            <text x="5.5" y="16" fontSize="10.5" fontWeight="800" fill="#ffffff">iX</text>
          </svg>
        </span>
      )
    default:
      return <span className="api-platform-icon" aria-hidden="true">↗</span>
  }
}

type Panel =
  | { kind: 'recommend' }
  | { kind: 'provider'; id: string }
  | { kind: 'new'; preset?: PresetItem }
  | { kind: 'cli'; transport: CliTransport }

type Filter = 'all' | 'pending' | 'configured'

function normalizedAddress(address: string) {
  return address.trim().toLowerCase().replace(/\/+$/, '').replace(/\/v1$/, '')
}

function parseModels(text: string) {
  return [...new Set(text.split(/[\n,]/).map((model) => model.trim()).filter(Boolean))]
}

export function SettingsView() {
  const { providers, createProvider, refreshProviders } = useWorkbench()
  const [panel, setPanel] = useState<Panel>({ kind: 'recommend' })
  const [filter, setFilter] = useState<Filter>('all')
  const [searchOpen, setSearchOpen] = useState(false)
  const [enabling, setEnabling] = useState(false)
  const [message, setMessage] = useState('已保存')

  const active =
    panel.kind === 'provider'
      ? providers.find((item) => item.id === panel.id)
      : panel.kind === 'cli'
        ? providers.find((item) => item.transport === panel.transport)
        : undefined

  const cliKind =
    panel.kind === 'cli'
      ? panel.transport
      : active?.transport === 'http'
        ? undefined
        : active?.transport

  const catalog = presets.map((preset) => {
    const provider = providers.find(
      (item) =>
        item.transport === 'http' &&
        normalizedAddress(item.baseUrl) === normalizedAddress(preset.address),
    )
    return { preset, provider, configured: Boolean(provider) }
  })

  const configuredCount = catalog.filter((item) => item.configured).length
  const shown = catalog.filter(
    (item) =>
      filter === 'all' ||
      (filter === 'configured' ? item.configured : !item.configured),
  )

  function select(next: Panel) {
    setMessage('已保存')
    setPanel(next)
  }

  async function enable(kind: CliTransport) {
    setEnabling(true)
    setMessage('')
    try {
      await api.enableCliProvider(kind)
      await refreshProviders()
      setMessage('已保存')
    } catch (err) {
      setMessage(String(err))
    } finally {
      setEnabling(false)
    }
  }

  return (
    <div className="api-settings">
      <header className="api-settings-heading">
        <div>
          <h1>API 设置</h1>
          <p>管理平台地址、模型列表和 Key。Key 写入后端 env，页面不会回显完整内容。</p>
        </div>
        <span role="status">{message || '已保存'}</span>
      </header>

      <div className="api-settings-grid">
        <aside className="api-settings-sidebar" aria-label="API 和 CLI 导航">
          <header>
            <span>平台列表</span>
            <small>{providers.length}</small>
          </header>

          <div className="api-provider-list">
            {!providers.length && <p>暂无平台</p>}
            {providers.map((item) => {
              const preset = catalog.find(
                (entry) => entry.provider?.id === item.id,
              )?.preset
              const isHttp = item.transport === 'http'
              const cliInfo =
                item.transport !== 'http' ? cliMeta[item.transport] : undefined
              const badge = isHttp ? 'OPENAI' : cliInfo?.badge ?? 'CLI'
              const isSelected = active?.id === item.id

              return (
                <button
                  key={item.id}
                  type="button"
                  className="api-provider-nav"
                  aria-current={isSelected ? 'true' : undefined}
                  disabled={enabling}
                  onClick={() => select({ kind: 'provider', id: item.id })}
                >
                  <span className="api-drag-dots" aria-hidden="true">
                    ⋮⋮
                  </span>
                  <BrandIcon presetKey={preset?.key} isCli={!isHttp} />
                  <span className="api-provider-name">
                    <strong>{isHttp ? item.name : cliInfo?.shortName ?? item.name}</strong>
                    {isHttp ? (
                      <small>{item.baseUrl.replace(/^https?:\/\//, '')}</small>
                    ) : (
                      <span className="api-cli-meta-lines">
                        <em className="cli-ok">已安装</em>
                        <em className={cliInfo?.versionTone === 'warn' ? 'cli-warn' : 'cli-ok'}>
                          {cliInfo?.versionLabel}
                        </em>
                        <b>{cliInfo?.version}</b>
                      </span>
                    )}
                  </span>
                  <span className="api-nav-right">
                    <span className={`api-protocol ${isSelected ? 'is-active' : ''}`}>
                      {badge}
                    </span>
                    <i className="api-nav-arrow" aria-hidden="true">
                      ›
                    </i>
                  </span>
                </button>
              )
            })}
          </div>

          <button
            type="button"
            className="api-add"
            disabled={enabling}
            onClick={() => select({ kind: 'new' })}
          >
            ＋ 新增平台
          </button>

          <button
            type="button"
            className="api-side-action api-recommend-btn"
            aria-current={panel.kind === 'recommend' ? 'true' : undefined}
            disabled={enabling}
            onClick={() => select({ kind: 'recommend' })}
          >
            <span>✨ 推荐API</span>
          </button>

          <button
            type="button"
            className="api-side-action"
            onClick={() => setSearchOpen(true)}
          >
            <span className="api-side-left">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="11" cy="11" r="7" />
                <path d="M20 20l-3.5-3.5" />
              </svg>
              <span>联网搜索</span>
            </span>
            <span aria-hidden="true">›</span>
          </button>

          <div className="api-cli-label">CLI 设置</div>
          {(['dreamina', 'codex', 'antigravity'] as CliTransport[]).map((transport) => (
            <button
              key={transport}
              className="api-side-action"
              type="button"
              aria-current={cliKind === transport ? 'true' : undefined}
              disabled={enabling}
              onClick={() => select({ kind: 'cli', transport })}
            >
              <span>›_　{cliMeta[transport].name}</span>
              <span aria-hidden="true">›</span>
            </button>
          ))}
        </aside>

        <section className="api-settings-panel">
          {panel.kind === 'recommend' && (
            <>
              <header className="api-panel-heading">
                <div>
                  <h2>推荐 API</h2>
                  <p>选择平台获取 Key，或管理已有配置。</p>
                </div>
                <div className="api-filters" aria-label="配置状态">
                  {(
                    [
                      ['all', '全部', catalog.length],
                      ['pending', '待配置', catalog.length - configuredCount],
                      ['configured', '已配置', configuredCount],
                    ] as const
                  ).map(([key, label, count]) => (
                    <button
                      key={key}
                      type="button"
                      aria-pressed={filter === key}
                      onClick={() => setFilter(key)}
                    >
                      {label} <strong>{count}</strong>
                    </button>
                  ))}
                </div>
              </header>

              <table className="api-catalog">
                <thead>
                  <tr>
                    <th>API 平台</th>
                    <th>模型类型</th>
                    <th>配置状态与操作</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map(({ preset, provider, configured }) => (
                    <tr key={preset.name}>
                      <td>
                        <div className="api-catalog-platform">
                          <BrandIcon presetKey={preset.key} />
                          <div>
                            <strong>{preset.name}</strong>{' '}
                            <span className="api-catalog-protocol">OPENAI</span>
                            <small>{preset.address.replace('https://', '')}</small>
                          </div>
                        </div>
                      </td>
                      <td>
                        <div className="api-model-types">
                          {preset.types.map((type) => (
                            <span key={type}>{type}模型</span>
                          ))}
                        </div>
                      </td>
                      <td>
                        <div className="api-catalog-action">
                          <span className={configured ? 'api-configured' : 'api-pending'}>
                            {configured ? '● 已配置' : '○ 待配置'}
                          </span>
                          <button
                            type="button"
                            className="api-button"
                            onClick={() =>
                              select(
                                provider
                                  ? { kind: 'provider', id: provider.id }
                                  : { kind: 'new', preset },
                              )
                            }
                          >
                            {provider ? '管理配置' : '添加平台'}　›
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                  {!shown.length && (
                    <tr>
                      <td colSpan={3} className="api-empty">
                        此筛选下暂无平台
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </>
          )}

          {panel.kind === 'new' && (
            <ProviderForm
              key={panel.preset?.name ?? 'new'}
              preset={panel.preset}
              onCancel={() => select({ kind: 'recommend' })}
              onSave={async (input) => {
                const saved = await createProvider(input)
                if (saved) {
                  setPanel({ kind: 'provider', id: saved.id })
                  setMessage('已保存')
                }
                return saved
              }}
            />
          )}

          {cliKind && (
            <CliSettings
              key={cliKind}
              kind={cliKind}
              active={Boolean(active)}
              enabling={enabling}
              onEnable={() => void enable(cliKind)}
            />
          )}

          {active && (
            <ProviderForm
              key={active.id}
              provider={active}
              onCancel={() => select({ kind: 'recommend' })}
              onSave={async (input) => {
                const saved = await useWorkbench
                  .getState()
                  .updateProvider(active.id, input)
                if (saved) setMessage('已保存')
                return saved
              }}
            />
          )}
        </section>
      </div>

      {searchOpen && <SearchSettings onClose={() => setSearchOpen(false)} />}
    </div>
  )
}

function ProviderForm({
  provider,
  preset,
  onSave,
  onCancel,
}: {
  provider?: Provider
  preset?: PresetItem
  onSave: (input: ProviderInput) => Promise<Provider | null>
  onCancel: () => void
}) {
  const {
    deleteProvider,
    setProviderKey,
    clearProviderKey,
    fetchProviderModels,
  } = useWorkbench()
  const [name, setName] = useState(provider?.name ?? preset?.name ?? '')
  const [address, setAddress] = useState(
    provider?.baseUrl ?? preset?.address ?? '',
  )
  const [models, setModels] = useState(provider?.models.join('\n') ?? '')
  const [secret, setSecret] = useState('')
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState('')
  const isHttp = !provider || provider.transport === 'http'
  const addressChanged = provider && address.trim() !== provider.baseUrl

  async function perform(operation: () => Promise<void>) {
    setBusy(true)
    setFeedback('')
    try {
      await operation()
    } finally {
      setBusy(false)
    }
  }

  function save(event: FormEvent) {
    event.preventDefault()
    void perform(async () => {
      const saved = await onSave({
        name,
        baseUrl: address,
        models: parseModels(models),
      })
      if (saved) {
        setName(saved.name)
        setAddress(saved.baseUrl)
        setModels(saved.models.join('\n'))
      }
    })
  }

  return (
    <form onSubmit={save} className="api-provider-form">
      <header className="api-panel-heading">
        <div>
          <h2>{provider?.name ?? (preset ? '添加推荐 API' : '新增平台')}</h2>
          <p>配置平台和可用模型。</p>
        </div>
        <div className="row">
          {provider ? (
            <button
              type="button"
              className="api-button"
              disabled={busy}
              onClick={() => {
                if (
                  !window.confirm(
                    '删除此平台？关联任务仍在历史中时无法删除。',
                  )
                )
                  return
                void perform(async () => {
                  if (await deleteProvider(provider.id)) onCancel()
                })
              }}
            >
              删除
            </button>
          ) : (
            <button
              type="button"
              className="api-button"
              disabled={busy}
              onClick={onCancel}
            >
              取消
            </button>
          )}
          <button
            type="submit"
            className="api-button api-button-primary"
            disabled={busy}
          >
            {busy ? '处理中…' : '保存'}
          </button>
        </div>
      </header>

      <div className="api-form-body">
        <section>
          <h3>基本信息</h3>
          <label>
            平台名称
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              disabled={busy}
              required
            />
          </label>
          {isHttp && (
            <label>
              请求地址
              <input
                type="url"
                value={address}
                onChange={(event) => setAddress(event.target.value)}
                disabled={busy}
                required
                placeholder="https://api.example.com/v1"
              />
            </label>
          )}
          {provider && isHttp && (
            <div>
              <label>
                API Key
                <input
                  type="password"
                  autoComplete="off"
                  value={secret}
                  onChange={(event) => setSecret(event.target.value)}
                  disabled={busy}
                  placeholder={
                    provider.hasKey
                      ? '已保存，输入新 Key 可替换'
                      : '输入 API Key'
                  }
                />
              </label>
              <div className="row">
                <button
                  type="button"
                  className="api-button"
                  disabled={busy || !secret.trim() || Boolean(addressChanged)}
                  onClick={() =>
                    void perform(async () => {
                      if (await setProviderKey(provider.id, secret)) {
                        setSecret('')
                        setFeedback('Key 已保存')
                      }
                    })
                  }
                >
                  保存 Key
                </button>
                {provider.hasKey && (
                  <button
                    type="button"
                    className="api-button"
                    disabled={busy}
                    onClick={() =>
                      void perform(async () => {
                        if (await clearProviderKey(provider.id)) {
                          setSecret('')
                          setFeedback('Key 已清除')
                        }
                      })
                    }
                  >
                    清除 Key
                  </button>
                )}
                {addressChanged && <small>请先保存新地址。</small>}
              </div>
            </div>
          )}
        </section>

        <section>
          <div className="row between">
            <h3>模型列表</h3>
            {provider && (
              <button
                type="button"
                className="api-button"
                disabled={
                  busy ||
                  Boolean(addressChanged) ||
                  (isHttp && !provider.hasKey)
                }
                onClick={() =>
                  void perform(async () => {
                    const result = await fetchProviderModels(provider.id)
                    if (result) {
                      setModels(
                        [
                          ...new Set([
                            ...parseModels(models),
                            ...result.models,
                          ]),
                        ].join('\n'),
                      )
                      setFeedback('模型已拉取')
                    }
                  })
                }
              >
                {isHttp ? '验证地址并拉取模型' : '拉取模型'}
              </button>
            )}
          </div>
          <label>
            模型名称（每行一个）
            <textarea
              rows={6}
              value={models}
              disabled={busy}
              onChange={(event) => setModels(event.target.value)}
            />
          </label>
          {feedback && <small role="status">{feedback}</small>}
        </section>
      </div>
    </form>
  )
}

function CliSettings({
  kind,
  active,
  enabling,
  onEnable,
}: {
  kind: CliTransport
  active: boolean
  enabling: boolean
  onEnable: () => void
}) {
  const profile = cliMeta[kind]
  const [status, setStatus] = useState<CliStatus>()
  const [check, setCheck] = useState(0)
  const [completeCheck, setCompleteCheck] = useState(-1)
  const [error, setError] = useState('')

  useEffect(() => {
    let mounted = true
    void api
      .detectCli(kind)
      .then(
        (result) => {
          if (mounted) {
            setStatus(result)
            setError('')
          }
        },
        (err) => {
          if (mounted) {
            setStatus(undefined)
            setError(String(err))
          }
        },
      )
      .finally(() => {
        if (mounted) setCompleteCheck(check)
      })
    return () => {
      mounted = false
    }
  }, [kind, check])

  const checking = completeCheck !== check
  const login =
    status?.environment === 'Ubuntu WSL'
      ? 'wsl -d Ubuntu --exec ~/.local/bin/dreamina login'
      : profile.login

  return (
    <div className="api-cli-panel">
      <header className="api-panel-heading">
        <div>
          <h2>{profile.name}</h2>
          <p>{profile.type} · 使用本机 CLI 登录</p>
        </div>
        {!active && (
          <button
            type="button"
            className="api-button api-button-primary"
            disabled={enabling}
            onClick={onEnable}
          >
            {enabling ? '添加中…' : '添加到平台列表'}
          </button>
        )}
      </header>
      <section className="api-cli-status">
        <div className="row between">
          <strong>
            {checking ? '正在检测 CLI…' : status ? '已安装' : 'CLI 检测失败'}
          </strong>
          <button
            type="button"
            className="api-button"
            disabled={checking}
            onClick={() => setCheck(check + 1)}
          >
            重新检测
          </button>
        </div>
        {status && (
          <p>
            {status.version} · {status.environment} ·{' '}
            {status.loggedIn === true
              ? '已登录'
              : status.loggedIn === false
                ? '未登录'
                : '登录状态由 CLI 确认'}
          </p>
        )}
        {error && <p role="alert">{error}</p>}
        <div className="row">
          <button
            type="button"
            className="api-button"
            disabled={!status || checking}
            onClick={() => {
              void api
                .openCliLogin(kind)
                .catch((err) => setError(String(err)))
            }}
          >
            打开登录窗口
          </button>
          <a href={profile.docs} target="_blank" rel="noreferrer">
            安装与更新说明 ↗
          </a>
        </div>
        <p>
          终端登录命令 <code>{login}</code>
        </p>
      </section>
    </div>
  )
}

function SearchSettings({ onClose }: { onClose: () => void }) {
  const [saved, setSaved] = useState(false)
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')

  useEffect(() => {
    let mounted = true
    void api.webSearchKeyStatus().then(
      (result) => {
        if (mounted) setSaved(result)
      },
      (err) => {
        if (mounted) setMessage(String(err))
      },
    )
    return () => {
      mounted = false
    }
  }, [])

  async function run(action: 'save' | 'clear' | 'test') {
    setBusy(true)
    setMessage('')
    try {
      if (action === 'save') {
        await api.saveWebSearchKey(key)
        setSaved(true)
        setKey('')
        setMessage('Key 已保存')
      } else if (action === 'clear') {
        await api.clearWebSearchKey()
        setSaved(false)
        setMessage('Key 已移除')
      } else {
        await api.searchWeb(
          'Tavily search documentation',
          key.trim() || undefined,
        )
        setMessage('Tavily 连接成功')
      }
    } catch (err) {
      setMessage(String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      className="lightbox"
      onClick={() => {
        if (!busy) onClose()
      }}
    >
      <form
        className="lightbox-inner api-search-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="api-search-title"
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && !busy) onClose()
        }}
        onSubmit={(event) => {
          event.preventDefault()
          if (key.trim() && !busy) void run('save')
        }}
      >
        <div className="row between">
          <h2 id="api-search-title">联网搜索</h2>
          <button
            type="button"
            className="api-button"
            aria-label="关闭"
            disabled={busy}
            onClick={onClose}
          >
            ×
          </button>
        </div>
        <p>使用 Tavily 为商品分析查找公开资料。</p>
        <label>
          搜索服务
          <input value="Tavily" readOnly />
        </label>
        <label>
          API Key
          <input
            type="password"
            autoComplete="off"
            autoFocus
            value={key}
            disabled={busy}
            placeholder={saved ? 'Key 已保存' : '输入 Tavily API Key'}
            onChange={(event) => setKey(event.target.value)}
          />
        </label>
        <a href="https://app.tavily.com/" target="_blank" rel="noreferrer">
          获取 Tavily Key ↗
        </a>
        {message && <small role="status">{message}</small>}
        <div className="row">
          {saved && (
            <button
              type="button"
              className="api-button"
              disabled={busy}
              onClick={() => void run('clear')}
            >
              移除密钥
            </button>
          )}
          <button
            type="button"
            className="api-button"
            disabled={busy || (!saved && !key.trim())}
            onClick={() => void run('test')}
          >
            测试连接
          </button>
          <button
            type="submit"
            className="api-button api-button-primary"
            disabled={busy || !key.trim()}
          >
            保存
          </button>
        </div>
      </form>
    </div>
  )
}
