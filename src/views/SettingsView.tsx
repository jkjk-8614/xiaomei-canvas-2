import { useEffect, useId, useImperativeHandle, useRef, useState, type FormEvent, type Ref } from 'react'
import { api } from '../api'
import { IconTrash } from '../components/NavIcons'
import { WebProviders } from './WebProviders'
import { useWorkbench } from '../store'
import type { CliUpdate, CliStatus, CliTransport, FlowBrowser, FlowBrowserSelection, DiscoveredModel, Provider, ProviderInput } from '../types'
import './SettingsView.css'

type PresetKey = '6789api'

interface PresetItem {
  key: PresetKey
  name: string
  address: string
  types: string[]
}

const presets: PresetItem[] = [
  { key: '6789api', name: '6789API', address: 'https://www.6789api.top', types: ['图像', '视频', 'LLM'] },
]

const cliMeta = {
  flow: {
    name: 'Google Flow',
    shortName: 'Google Flow',
    type: '图片与视频生成',
    login: '',
    docs: 'https://support.google.com/flow/',
  },
  dreamina: {
    name: '即梦 CLI',
    shortName: '即梦 CLI',
    type: '文生图与图生图',
    login: 'dreamina login',
    docs: 'https://dreamina.capcut.com/ai-tool/install',
  },
  codex: {
    name: 'GPT CLI (Codex)',
    shortName: 'GPT CLI',
    type: '文本对话与参考图分析',
    login: 'codex login',
    docs: 'https://developers.openai.com/codex/cli/',
  },
  antigravity: {
    name: 'Antigravity CLI',
    shortName: 'Antigravity CLI',
    type: '视觉与文本对话',
    login: 'agy login',
    docs: 'https://antigravity.google/docs/getting-started?tab=cli',
  },
} satisfies Record<
  CliTransport,
  {
    name: string
    shortName: string
    type: string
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

  if (presetKey === '6789api') {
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
  }
  return <span className="api-platform-icon" aria-hidden="true">↗</span>
}


type Panel =
  | { kind: 'web' }
  | { kind: 'recommend' }
  | { kind: 'provider'; id: string }
  | { kind: 'new'; preset?: PresetItem }
  | { kind: 'cli'; transport: CliTransport }

type Filter = 'all' | 'pending' | 'configured'

function normalizedAddress(address: string) {
  return address.trim().toLowerCase().replace(/\/+$/, '').replace(/\/v1$/, '')
}

type ModelKind = DiscoveredModel['kind']
type ModelRow = DiscoveredModel & { key: number }
type ProviderFormHandle = { hasUnsavedChanges: boolean }

function SettingsIcon({ name }: { name: 'download' | 'refresh' | 'list' | 'plus' | 'terminal' | 'search' | 'close' }) {
  const paths = {
    download: 'M7 17a4 4 0 1 1 .7-7.94 5 5 0 0 1 9.55-1.38A4.5 4.5 0 0 1 18 17m-6-5v9m-3-3 3 3 3-3',
    refresh: 'M20 11a8 8 0 0 0-14.5-4.6M4 4v4h4M4 13a8 8 0 0 0 14.5 4.6M20 20v-4h-4',
    list: 'm3 6 2 2 4-4m-6 8 2 2 4-4m-6 8 2 2 4-4M13 6h8m-8 6h8m-8 6h8',
    plus: 'M12 5v14M5 12h14',
    terminal: 'm4 6 6 6-6 6m9 0h7',
    search: 'M16.5 16.5 21 21M18 11a7 7 0 1 1-14 0 7 7 0 0 1 14 0Z',
    close: 'M18 6 6 18M6 6l12 12',
  }
  return (
    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d={paths[name]} />
    </svg>
  )
}

export function SettingsView() {
  const { providers, createProvider, refreshProviders } = useWorkbench()
  // 在首个 CLI 的位置集中展示本机平台，保留各自原有顺序。
  const firstCli = providers.findIndex((item) => item.transport !== 'http')
  const sidebarProviders = firstCli < 0 ? providers : [
    ...providers.slice(0, firstCli),
    ...providers.filter((item) => item.transport !== 'http'),
    ...providers.slice(firstCli).filter((item) => item.transport === 'http'),
  ]
  const [panel, setPanel] = useState<Panel>({ kind: 'recommend' })
  const [filter, setFilter] = useState<Filter>('all')
  const [enabling, setEnabling] = useState(false)
  const [enableError, setEnableError] = useState('')
  const detailRef = useRef<HTMLElement>(null)
  const formRef = useRef<ProviderFormHandle>(null)

  const active =
    panel.kind === 'provider'
      ? providers.find((item) => item.id === panel.id)
      : panel.kind === 'cli'
        ? providers.find((item) => item.transport === panel.transport)
        : undefined

  const updates = useCliUpdates()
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
    return { preset, provider, configured: provider?.hasKey === true }
  })

  const configuredCount = catalog.filter((item) => item.configured).length
  const shown = catalog.filter(
    (item) =>
      filter === 'all' ||
      (filter === 'configured' ? item.configured : !item.configured),
  )

  function select(next: Panel, providerDeleted = false) {
    if ((next.kind === 'provider' && panel.kind === 'provider' && next.id === panel.id) ||
      (next.kind === 'new' && panel.kind === 'new' && next.preset === panel.preset)) return
    if (!providerDeleted && formRef.current?.hasUnsavedChanges &&
      !window.confirm('有未保存的更改。放弃更改并离开当前配置？')) return
    setEnableError('')
    setPanel(next)
    const detail = detailRef.current
    const scroller = detail?.closest('main')
    if (detail && scroller) {
      const { top, bottom } = scroller.getBoundingClientRect()
      const detailTop = detail.getBoundingClientRect().top
      if (detailTop < top || detailTop + 96 > bottom) scroller.scrollTop += detailTop - top - 16
    }
  }

  async function enable(kind: CliTransport) {
    setEnabling(true)
    setEnableError('')
    try {
      await api.enableCliProvider(kind)
      await refreshProviders()
    } catch (err) {
      setEnableError(String(err))
    } finally {
      setEnabling(false)
    }
  }

  return (
    <div className="api-settings">
      <header className="api-settings-heading">
        <h1>API 设置</h1>
      </header>

      <div className="api-settings-grid">
        <nav className="api-settings-sidebar" aria-label="API 和 CLI 设置">
          <header className="api-sidebar-heading">
            <h2>平台 <small>{providers.length}</small></h2>
            <button type="button" className="api-button api-add" disabled={enabling}
              aria-current={panel.kind === 'new' ? 'true' : undefined}
              onClick={() => select({ kind: 'new' })}>
              <SettingsIcon name="plus" /> 新增平台
            </button>
          </header>

          <div className="api-provider-list">
            {!providers.length && <p>暂无平台</p>}
            {sidebarProviders.map((item) => {
              const preset = catalog.find(
                (entry) => entry.provider?.id === item.id,
              )?.preset
              const isHttp = item.transport === 'http'
              const cliInfo =
                item.transport !== 'http' ? cliMeta[item.transport] : undefined
              const isSelected = active?.id === item.id
              const name = isHttp ? item.name : cliInfo?.shortName ?? item.name
              const detail = isHttp ? item.baseUrl.replace(/^https?:\/\//, '') : item.transport === 'flow' ? '本机浏览器' : '本机 CLI'

              return (
                <button
                  key={item.id}
                  type="button"
                  className="api-provider-nav"
                  aria-current={isSelected ? 'true' : undefined}
                  disabled={enabling}
                  onClick={() => select({ kind: 'provider', id: item.id })}
                >
                  <BrandIcon presetKey={preset?.key} isCli={!isHttp} />
                  <span className="api-provider-name">
                    <strong title={name}>{name}</strong>
                    <small title={detail}>{detail}</small>
                  </span>
                </button>
              )
            })}
          </div>

          <div className="api-sidebar-links">
            <button
              type="button"
              className="api-side-action"
              aria-current={panel.kind === 'recommend' ? 'true' : undefined}
              disabled={enabling}
              onClick={() => select({ kind: 'recommend' })}
            >
              <span className="api-side-left"><SettingsIcon name="list" /> 推荐 API</span>
            </button>

            <button type="button" className="api-side-action"
              aria-current={panel.kind === 'web' ? 'true' : undefined}
              disabled={enabling} onClick={() => select({kind:'web'})}>
              <span className="api-side-left"><SettingsIcon name="terminal" /> 网页模型</span>
              <span aria-hidden="true">›</span>
            </button>
            <h2 className="api-cli-label">本机平台</h2>
            {(['dreamina', 'flow', 'codex', 'antigravity'] as CliTransport[]).map((transport) => (
              <button
                key={transport}
                className="api-side-action"
                type="button"
                aria-current={panel.kind === 'cli' && cliKind === transport ? 'true' : undefined}
                disabled={enabling}
                onClick={() => select({ kind: 'cli', transport })}
              >
                <span className="api-side-left"><SettingsIcon name="terminal" /> {cliMeta[transport].name}</span>
              </button>
            ))}
          </div>
        </nav>

        <section ref={detailRef} className={`api-settings-panel${active?.transport === 'http' || panel.kind === 'new' ? ' api-settings-panel-http' : ''}`}>
          {panel.kind === 'web' && <WebProviders onFlow={() => select({ kind: 'cli', transport: 'flow' })} />}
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
              ref={formRef}
              key={panel.preset?.name ?? 'new'}
              preset={panel.preset}
              onCancel={() => select({ kind: 'recommend' })}
              onSave={async (input) => {
                const saved = await createProvider(input)
                if (saved) setPanel({ kind: 'provider', id: saved.id })
                return saved
              }}
            />
          )}

          {cliKind && (
            <>
              <CliSettings
                key={cliKind + (cliKind === 'flow' ? 0 : updates.revisions[cliKind] ?? 0)}
                updates={updates}
                kind={cliKind}
                active={Boolean(active)}
                enabling={enabling}
                onEnable={() => void enable(cliKind)}
              />
              {enableError && <p className="api-cli-error" role="alert">{enableError}</p>}
            </>
          )}

          {active && (
            <ProviderForm
              ref={formRef}
              key={active.id}
              provider={active}
              onCancel={() => select({ kind: 'recommend' }, true)}
              onSave={(input) => useWorkbench.getState().updateProvider(active.id, input)}
            />
          )}
        </section>
      </div>

    </div>
  )
}

function ProviderForm({
  ref,
  provider,
  preset,
  onSave,
  onCancel,
}: {
  ref: Ref<ProviderFormHandle>
  provider?: Provider
  preset?: PresetItem
  onSave: (input: ProviderInput) => Promise<Provider | null>
  onCancel: () => void
}) {
  const {
    deleteProvider,
    addProviderKey,
    activateProviderKey,
    deleteProviderKey,
  } = useWorkbench()
  const [name, setName] = useState(provider?.name ?? preset?.name ?? '')
  const [address, setAddress] = useState(
    provider?.baseUrl ?? preset?.address ?? '',
  )
  const [modelRows, setModelRows] = useState<ModelRow[]>(() => {
    const raw = (provider?.models ?? []).map((id, key) => ({ key, id, kind: provider?.modelKinds?.[id] ?? 'other' }))
    return raw.some((row) => row.id.trim() !== '' && row.id.trim() !== '默认模型')
      ? raw.filter((row) => row.id.trim() !== '默认模型')
      : raw
  })
  const [modelKind, setModelKind] = useState<ModelKind>(() =>
    modelGroups.find(([kind]) => modelRows.some((row) => row.kind === kind))?.[0] ?? 'image',
  )
  const nextModelKey = useRef(modelRows.length)
  const focusModelKey = useRef<number | null>(null)
  const formId = useId()
  const [secret, setSecret] = useState('')
  const [keyLabel, setKeyLabel] = useState('')
  const [editingKey, setEditingKey] = useState(false)
  const [keyMenuOpen, setKeyMenuOpen] = useState(false)
  const keyMenuRef = useRef<HTMLDivElement>(null)
  const [keyFeedback, setKeyFeedback] = useState('')
  const [busy, setBusy] = useState(false)
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'error'>('idle')
  const [feedback, setFeedback] = useState('')
  const [discovering, setDiscovering] = useState(false)
  const [verifying, setVerifying] = useState(false)
  const [modelError, setModelError] = useState('')
  const [candidates, setCandidates] = useState<DiscoveredModel[]>([])
  const [candidateKindOverrides, setCandidateKindOverrides] = useState<Record<string, ModelKind>>({})
  const [pickerOpen, setPickerOpen] = useState(false)
  const [pickerFilter, setPickerFilter] = useState<PickerFilter>('all')
  const [pickerQuery, setPickerQuery] = useState('')
  const [catalogNotice, setCatalogNotice] = useState('')
  const isHttp = !provider || provider.transport === 'http'
  const addressChanged = provider && address.trim() !== provider.baseUrl
  const modelsChanged = modelRows.length !== (provider?.models.length ?? 0) || modelRows.some(({ id, kind }, index) =>
    id !== provider?.models[index] || kind !== (provider?.modelKinds?.[id] ?? 'other'))
  const dirty = name !== (provider?.name ?? preset?.name ?? '') ||
    address !== (provider?.baseUrl ?? preset?.address ?? '') || modelsChanged
  const hasUnsavedChanges = dirty || (editingKey && (secret.trim() !== '' || keyLabel.trim() !== ''))
  useImperativeHandle(ref, () => ({ hasUnsavedChanges }), [hasUnsavedChanges])
  useEffect(() => {
    if (!keyMenuOpen) return
    const closeOnOutside = (event: MouseEvent) => {
      if (!keyMenuRef.current?.contains(event.target as Node)) setKeyMenuOpen(false)
    }
    document.addEventListener('mousedown', closeOnOutside)
    return () => document.removeEventListener('mousedown', closeOnOutside)
  }, [keyMenuOpen])
  const saveMessage = saveStatus === 'saving' ? '保存中…'
    : saveStatus === 'error' ? '保存失败，请重试'
    : dirty ? '有未保存更改'
    : provider ? '已保存' : ''
  const visibleModels = modelRows.filter(({ kind }) => kind === modelKind)
  const modelLabel = modelGroups.find(([kind]) => kind === modelKind)![1]
  const activeKey = provider?.keys.find((key) => key.active) ?? provider?.keys[0]

  async function perform(operation: () => Promise<void>) {
    setBusy(true)
    setFeedback('')
    try {
      await operation()
    } finally {
      setBusy(false)
    }
  }

  function prunePlaceholderRows(rows: ModelRow[]): ModelRow[] {
    const hasReal = rows.some((row) => {
      const trimmed = row.id.trim()
      return trimmed !== '' && trimmed !== '默认模型'
    })
    return hasReal ? rows.filter((row) => row.id.trim() !== '默认模型') : rows
  }

  function submitSave(closePickerAfter = false) {
    if (busy) return
    const cleanedRows = prunePlaceholderRows(modelRows)
    const modelIds = [...new Set(cleanedRows.map(({ id }) => id.trim()).filter(Boolean))]
    const modelKinds = Object.fromEntries(cleanedRows.filter(({ id }) => id.trim()).map(({ id, kind }) => [id.trim(), kind]))
    setSaveStatus('saving')
    void perform(async () => {
      const saved = await onSave({
        name,
        baseUrl: address,
        models: modelIds,
        modelKinds,
      })
      setSaveStatus(saved ? 'idle' : 'error')
      if (saved) {
        if (addressChanged) {
          resetDiscovery()
          setKeyFeedback('')
        }
        setName(saved.name)
        setAddress(saved.baseUrl)
        const nextRows = saved.models.map((id, key) => ({ key, id, kind: saved.modelKinds[id] ?? 'other' }))
        setModelRows(nextRows)
        nextModelKey.current = saved.models.length
        if (!nextRows.some((row) => row.kind === modelKind)) {
          const firstPopulated = modelGroups.find(([kind]) => nextRows.some((row) => row.kind === kind))?.[0]
          if (firstPopulated) setModelKind(firstPopulated)
        }
        if (closePickerAfter) {
          setPickerOpen(false)
          setFeedback(`已保存 ${saved.models.length} 个模型配置。`)
        }
      }
    })
  }

  function save(event: FormEvent) {
    event.preventDefault()
    submitSave(false)
  }

  function resetDiscovery() {
    setCandidates([])
    setCandidateKindOverrides({})
    setPickerOpen(false)
    setPickerFilter('all')
    setPickerQuery('')
    setCatalogNotice('')
    setModelError('')
  }

  async function discover(id: string, verify = false) {
    if (verify) setKeyFeedback('')
    else {
      setModelError('')
      setFeedback('')
      setCatalogNotice('')
    }
    setDiscovering(!verify)
    setVerifying(verify)
    try {
      await perform(async () => {
        const result = await api.discoverProviderModels(id)
        if (verify) {
          setKeyFeedback('请求地址和 API Key 验证通过。')
          return
        }
        const hadCandidates = candidates.length > 0
        setCandidates(result)
        setCandidateKindOverrides({})
        if (!result.length) {
          setPickerOpen(false)
          setFeedback(isHttp ? '平台未返回可用模型。' : 'CLI 未返回可用模型。')
        } else {
          setPickerOpen(true)
          if (hadCandidates) setCatalogNotice(`已刷新 ${result.length} 个平台模型`)
        }
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (verify) setKeyFeedback(message)
      else setModelError(message)
    } finally {
      setDiscovering(false)
      setVerifying(false)
    }
  }

  function addKey() {
    if (!provider) return
    void perform(async () => {
      if (await addProviderKey(provider.id, secret, keyLabel)) {
        setSecret('')
        setKeyLabel('')
        setEditingKey(false)
        resetDiscovery()
        setKeyFeedback('Key 已保存')
      }
    })
  }

  function activateKey(keyId: string, label: string) {
    if (!provider) return
    setKeyMenuOpen(false)
    void perform(async () => {
      if (await activateProviderKey(provider.id, keyId)) {
        resetDiscovery()
        setKeyFeedback(`已切换到 ${label}`)
      }
    })
  }

  function removeKey(keyId: string, label: string) {
    if (!provider) return
    if (!window.confirm(`删除 Key「${label}」？`)) return
    setKeyMenuOpen(false)
    void perform(async () => {
      if (await deleteProviderKey(provider.id, keyId)) {
        resetDiscovery()
        setKeyFeedback('Key 已删除')
      }
    })
  }

  function addRows(entries: DiscoveredModel[]) {
    const rows = entries.map((entry) => ({ ...entry, key: nextModelKey.current++ }))
    setModelRows((current) => prunePlaceholderRows([...current, ...rows]))
  }

  function editRow(key: number, changes: Partial<DiscoveredModel>) {
    setModelRows((current) => prunePlaceholderRows(current.map((row) => row.key === key ? { ...row, ...changes } : row)))
  }

  const effectiveCandidates = candidates.map((entry) => {
    const existingRow = modelRows.find((row) => row.id.trim() === entry.id)
    const kind = existingRow?.kind ?? candidateKindOverrides[entry.id] ?? entry.kind
    return { ...entry, kind }
  })

  function toggleDiscoveredModel(entry: DiscoveredModel, enabled: boolean) {
    setModelRows((current) => {
      if (enabled) {
        if (current.some((row) => row.id.trim() === entry.id)) return prunePlaceholderRows(current)
        return prunePlaceholderRows([...current, { ...entry, key: nextModelKey.current++ }])
      }
      return current.filter((row) => row.id.trim() !== entry.id)
    })
  }

  function batchToggleDiscovered(entries: DiscoveredModel[], enabled: boolean) {
    if (!entries.length) return
    const idSet = new Set(entries.map((entry) => entry.id))
    setModelRows((current) => {
      if (enabled) {
        const existingIds = new Set(current.map((row) => row.id.trim()))
        const additions = entries
          .filter((entry) => !existingIds.has(entry.id))
          .map((entry) => ({ ...entry, key: nextModelKey.current++ }))
        return additions.length ? prunePlaceholderRows([...current, ...additions]) : prunePlaceholderRows(current)
      }
      return current.filter((row) => !idSet.has(row.id.trim()))
    })
  }

  function changeDiscoveredKind(id: string, kind: ModelKind) {
    setCandidateKindOverrides((current) => ({ ...current, [id]: kind }))
    setModelRows((current) =>
      current.map((row) => (row.id.trim() === id ? { ...row, kind } : row)),
    )
    const kindText = modelGroups.find(([value]) => value === kind)?.[1].replace('模型', '') ?? kind
    setCatalogNotice(`已将 ${id} 归类为「${kindText}」`)
  }

  function openCatalogWithFilter(nextFilter: PickerFilter = 'all') {
    setPickerFilter(nextFilter)
    setPickerOpen(true)
  }

  const enabledModelIds = new Set(modelRows.map(({ id }) => id.trim()).filter(Boolean))
  const savedModelIds = new Set(provider?.models ?? [])
  const addedModelCount = [...enabledModelIds].filter((id) => !savedModelIds.has(id)).length
  const removedModelCount = [...savedModelIds].filter((id) => !enabledModelIds.has(id)).length
  const candidateIdSet = new Set(candidates.map((entry) => entry.id))
  const manualOnlyCount = [...enabledModelIds].filter((id) => !candidateIdSet.has(id)).length
  const hasCatalog = candidates.length > 0 && !addressChanged
  const showCatalog = pickerOpen && hasCatalog
  const catalogCountForCurrentKind = effectiveCandidates.filter((entry) => entry.kind === modelKind).length

  return (
    <form onSubmit={save} className={`api-provider-form${isHttp ? ' api-provider-form-http' : ''}`}>
      <header className="api-panel-heading">
        <div className="api-provider-title">
          <h2>{provider?.name ?? (preset ? '添加推荐 API' : '新增平台')}</h2>
          {isHttp && <small>{provider ? 'OpenAI 兼容' : 'OpenAI 兼容平台'}</small>}
        </div>
        <div className="api-save-actions row">
          <small className="api-save-status" data-state={saveStatus} role="status">
            {saveMessage}
          </small>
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
              删除平台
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
            保存
          </button>
        </div>
      </header>

      <div className="api-form-body">
        <section className="api-basic-card">
          <header className="api-basic-heading">
            <h3>基本信息</h3>
            {provider && isHttp && <p className="api-provider-id">平台 ID <code>{provider.id}</code></p>}
          </header>
          <div className="api-provider-fields">
            <label htmlFor={`${formId}-name`}>
              平台名称
              <input
                id={`${formId}-name`}
                value={name}
                onChange={(event) => setName(event.target.value)}
                disabled={busy}
                required
              />
            </label>
            {isHttp && (
              <label htmlFor={`${formId}-address`}>
                请求地址
                <input
                  id={`${formId}-address`}
                  type="url"
                  value={address}
                  onChange={(event) => {
                    setAddress(event.target.value)
                    setKeyFeedback('')
                  }}
                  disabled={busy}
                  required
                  placeholder="https://api.example.com/v1"
                />
              </label>
            )}
          </div>
          {provider && isHttp && (
            <div className="api-credentials">
              <div className="api-key-row row between">
                <div className="api-key-summary row">
                  <h4>API Key</h4>
                  <span className="api-key-state" data-configured={provider.hasKey}>
                    {provider.keys.length ? `已配置 ${provider.keys.length} 个` : '未配置'}
                  </span>
                </div>
                <div className="row">
                  <button type="button" className="api-button"
                    disabled={busy || Boolean(addressChanged) || !provider.hasKey}
                    onClick={() => void discover(provider.id, true)}>
                    {verifying ? '验证中…' : '验证连接'}
                  </button>
                  <button type="button" className="api-button" aria-expanded={editingKey}
                    disabled={busy} onClick={() => {
                      setSecret('')
                      setKeyLabel('')
                      setKeyFeedback('')
                      setKeyMenuOpen(false)
                      setEditingKey(!editingKey)
                    }}>
                    {editingKey ? '取消' : '添加 Key'}
                  </button>
                </div>
              </div>
              {provider.keys.length > 0 && (
                <div className="api-key-picker" ref={keyMenuRef}>
                  <button type="button" className="api-key-trigger"
                    aria-haspopup="menu" aria-expanded={keyMenuOpen}
                    title="切换 API Key" disabled={busy}
                    onClick={() => setKeyMenuOpen((open) => !open)}
                    onKeyDown={(event) => { if (event.key === 'Escape') setKeyMenuOpen(false) }}>
                    <span className="api-key-dot" aria-hidden="true" />
                    <span className="api-key-name">{activeKey?.label || '未命名 Key'}</span>
                    <code>{activeKey?.hint}</code>
                    <span className="api-key-caret" aria-hidden="true">▾</span>
                  </button>
                  {keyMenuOpen && (
                    <div className="api-key-menu" role="menu" aria-label="切换 API Key">
                      {provider.keys.map((key) => {
                        const label = key.label || '未命名 Key'
                        return (
                          <div key={key.id} role="none" className="api-key-menu-item" data-active={key.active}>
                            <button type="button" role="menuitemradio" aria-checked={key.active}
                              className="api-key-menu-select" disabled={busy || key.active}
                              onClick={() => activateKey(key.id, label)}>
                              <span className="api-key-check" aria-hidden="true">{key.active ? '✓' : ''}</span>
                              <span className="api-key-name">{label}</span>
                              <code>{key.hint}</code>
                            </button>
                            <button type="button" className="api-button api-key-delete"
                              disabled={busy} aria-label={`删除 ${label}`}
                              onClick={() => removeKey(key.id, label)}>
                              <IconTrash />
                            </button>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              )}
              {editingKey && (
                <div className="api-key-editor">
                  <input className="api-key-label" value={keyLabel} maxLength={40}
                    aria-label="Key 名称" placeholder="名称（可选）" autoComplete="off"
                    onChange={(event) => setKeyLabel(event.target.value)} disabled={busy}
                    onKeyDown={(event) => { if (event.key === 'Enter') event.preventDefault() }} />
                  <input type="password" aria-label="API Key" autoComplete="off" autoFocus value={secret}
                    onChange={(event) => setSecret(event.target.value)} disabled={busy} placeholder="粘贴 API Key"
                    onKeyDown={(event) => { if (event.key === 'Enter') event.preventDefault() }} />
                  <button type="button" className="api-button" disabled={busy || !secret.trim() || Boolean(addressChanged)}
                    onClick={addKey}>
                    保存 Key
                  </button>
                </div>
              )}
              {addressChanged && <small>请先保存新地址。</small>}
              {!addressChanged && !provider.keys.length && <small>添加 Key 后可验证连接和拉取模型；可保存多个 Key 随时切换。</small>}
              {keyFeedback && <small className="api-key-feedback" role="status">{keyFeedback}</small>}
            </div>
          )}
        </section>

        <section className="api-models-card">
          <header className="api-model-header">
            <div className="api-model-heading-group">
              <h3>模型列表</h3>
              {hasCatalog ? (
                <div className="api-model-mode-switch" role="group" aria-label="模型管理视图">
                  <button
                    type="button"
                    aria-pressed={!showCatalog}
                    disabled={busy}
                    onClick={() => setPickerOpen(false)}
                  >
                    已启用 <span>{enabledModelIds.size}</span>
                  </button>
                  <button
                    type="button"
                    aria-pressed={showCatalog}
                    disabled={busy}
                    onClick={() => setPickerOpen(true)}
                  >
                    平台目录 <span>{candidates.length}</span>
                  </button>
                </div>
              ) : (
                <span className="api-model-total-pill">已启用 {enabledModelIds.size} 个</span>
              )}
            </div>
            {provider && (
              <div className="api-model-header-actions">
                <button
                  type="button"
                  className={`api-button${!hasCatalog ? ' api-button-accent' : ''}`}
                  disabled={busy || Boolean(addressChanged) || (isHttp && !provider.hasKey)}
                  onClick={() => void discover(provider.id)}
                >
                  <SettingsIcon name={hasCatalog ? 'refresh' : 'download'} />
                  {discovering ? '拉取中…' : hasCatalog ? '刷新目录' : '拉取模型'}
                </button>
              </div>
            )}
          </header>
          {modelError && <small className="api-model-error" role="alert">{modelError}</small>}
          {feedback && <small className="api-model-feedback" role="status">{feedback}</small>}

          {showCatalog ? (
            <DiscoveredModelCatalog
              candidates={effectiveCandidates}
              enabledIds={enabledModelIds}
              query={pickerQuery}
              kindFilter={pickerFilter}
              addedCount={addedModelCount}
              removedCount={removedModelCount}
              manualOnlyCount={manualOnlyCount}
              notice={catalogNotice}
              dirty={dirty}
              busy={busy}
              discovering={discovering}
              onQueryChange={(next) => {
                setPickerQuery(next)
                if (catalogNotice) setCatalogNotice('')
              }}
              onKindFilterChange={(next) => {
                setPickerFilter(next)
                if (catalogNotice) setCatalogNotice('')
              }}
              onToggle={(entry, enabled) => {
                if (catalogNotice) setCatalogNotice('')
                toggleDiscoveredModel(entry, enabled)
              }}
              onBatchToggle={(entries, enabled) => {
                if (catalogNotice) setCatalogNotice('')
                batchToggleDiscovered(entries, enabled)
              }}
              onChangeKind={changeDiscoveredKind}
              onSaveAndDone={() => submitSave(true)}
              onViewEnabled={() => setPickerOpen(false)}
            />
          ) : (
            <>
              <div className="api-model-controls row between">
                <div className="api-model-kinds" role="group" aria-label="按模型类型查看">
                  {modelGroups.map(([kind, label]) => (
                    <button key={kind} type="button" aria-pressed={modelKind === kind}
                      onClick={() => setModelKind(kind)}>
                      {label.replace('模型', '')} <span>{modelRows.filter((row) => row.kind === kind && row.id.trim()).length}</span>
                    </button>
                  ))}
                </div>
                <button type="button" className="api-button api-mini-btn" disabled={busy} onClick={() => {
                  focusModelKey.current = nextModelKey.current
                  addRows([{ id: '', kind: modelKind }])
                }}>
                  <SettingsIcon name="plus" /> 添加模型
                </button>
              </div>
              <div className="api-model-list" role="group" aria-label={modelLabel}>
                {visibleModels.length === 0 && (
                  <div className="api-model-empty-box">
                    <p className="api-model-empty">
                      暂无{modelLabel}
                      {hasCatalog && catalogCountForCurrentKind > 0
                        ? `，平台目录中有 ${catalogCountForCurrentKind} 个可选`
                        : ''}
                    </p>
                    {provider && !addressChanged && (
                      <div className="api-model-empty-actions">
                        {hasCatalog ? (
                          <button type="button" className="api-button api-button-accent" disabled={busy}
                            onClick={() => openCatalogWithFilter(catalogCountForCurrentKind > 0 ? modelKind : 'all')}>
                            <SettingsIcon name="list" />
                            {catalogCountForCurrentKind > 0
                              ? `挑选${modelLabel} (${catalogCountForCurrentKind})`
                              : `浏览平台目录 (${candidates.length})`}
                          </button>
                        ) : (
                          <button type="button" className="api-button api-button-accent" disabled={busy || (isHttp && !provider.hasKey)}
                            onClick={() => void discover(provider.id)}>
                            <SettingsIcon name="download" /> 拉取平台模型
                          </button>
                        )}
                        <button type="button" className="api-button" disabled={busy} onClick={() => {
                          focusModelKey.current = nextModelKey.current
                          addRows([{ id: '', kind: modelKind }])
                        }}>
                          <SettingsIcon name="plus" /> 手动输入 ID
                        </button>
                      </div>
                    )}
                  </div>
                )}
                {visibleModels.map((row, index) => (
                  <div className="api-model-row" key={row.key}>
                    <input
                      aria-label={`${modelLabel} ${index + 1} 的模型 ID`}
                      placeholder="输入模型 ID"
                      autoComplete="off"
                      autoCorrect="off"
                      autoCapitalize="none"
                      spellCheck={false}
                      value={row.id}
                      ref={(input) => {
                        if (input && focusModelKey.current === row.key) {
                          focusModelKey.current = null
                          input.focus()
                        }
                      }}
                      disabled={busy}
                      onChange={(event) => editRow(row.key, { id: event.target.value })}
                    />
                    <select className="api-inline-kind-select" aria-label={`${row.id || modelLabel}的模型类型`} value={row.kind} disabled={busy}
                      onChange={(event) => {
                        const kind = event.target.value as ModelKind
                        focusModelKey.current = row.key
                        editRow(row.key, { kind })
                        setModelKind(kind)
                      }}>
                      {modelGroups.map(([value, text]) => <option key={value} value={value}>{text.replace('模型', '')}</option>)}
                    </select>
                    <button type="button" className="api-button api-icon-button" aria-label={`删除 ${row.id || modelLabel}`} disabled={busy}
                      onClick={() => setModelRows((current) => current.filter(({ key }) => key !== row.key))}>
                      <IconTrash />
                    </button>
                  </div>
                ))}
              </div>
            </>
          )}
        </section>
      </div>
    </form>
  )
}

const modelGroups = [
  ['image', '生图模型'],
  ['chat', '聊天模型'],
  ['video', '视频模型'],
  ['other', '其他模型'],
] as const

type PickerFilter = 'all' | 'enabled' | ModelKind

function HighlightedModelId({ id, keyword }: { id: string; keyword: string }) {
  if (!keyword) return <>{id}</>
  const lower = id.toLowerCase()
  const index = lower.indexOf(keyword)
  if (index === -1) return <>{id}</>
  return (
    <>
      {id.slice(0, index)}
      <mark className="api-catalog-match">{id.slice(index, index + keyword.length)}</mark>
      {id.slice(index + keyword.length)}
    </>
  )
}

function DiscoveredModelCatalog({
  candidates,
  enabledIds,
  query,
  kindFilter,
  addedCount,
  removedCount,
  manualOnlyCount,
  notice,
  dirty,
  busy,
  discovering,
  onQueryChange,
  onKindFilterChange,
  onToggle,
  onBatchToggle,
  onChangeKind,
  onSaveAndDone,
  onViewEnabled,
}: {
  candidates: DiscoveredModel[]
  enabledIds: Set<string>
  query: string
  kindFilter: PickerFilter
  addedCount: number
  removedCount: number
  manualOnlyCount: number
  notice: string
  dirty: boolean
  busy: boolean
  discovering: boolean
  onQueryChange: (value: string) => void
  onKindFilterChange: (value: PickerFilter) => void
  onToggle: (model: DiscoveredModel, enabled: boolean) => void
  onBatchToggle: (models: DiscoveredModel[], enabled: boolean) => void
  onChangeKind: (id: string, kind: ModelKind) => void
  onSaveAndDone: () => void
  onViewEnabled: () => void
}) {
  const keyword = query.trim().toLowerCase()

  const searchMatched = keyword
    ? candidates.filter((model) => model.id.toLowerCase().includes(keyword))
    : candidates

  const filtered = searchMatched.filter((model) => {
    if (kindFilter === 'all') return true
    if (kindFilter === 'enabled') return enabledIds.has(model.id)
    return model.kind === kindFilter
  })

  const enabledInCandidates = candidates.filter((model) => enabledIds.has(model.id)).length
  const visibleEnabledCount = filtered.filter((model) => enabledIds.has(model.id)).length
  const allVisibleEnabled = filtered.length > 0 && visibleEnabledCount === filtered.length

  const kindTabs: { id: PickerFilter; label: string; count: number }[] = [
    { id: 'all', label: '全部', count: searchMatched.length },
    ...modelGroups.map(([kind, label]) => ({
      id: kind as PickerFilter,
      label: label.replace('模型', ''),
      count: searchMatched.filter((model) => model.kind === kind).length,
    })),
  ]
  const enabledTabCount = searchMatched.filter((model) => enabledIds.has(model.id)).length

  const populatedGroups = modelGroups
    .map(([kind, label]) => ({
      kind,
      label,
      items: filtered.filter((model) => model.kind === kind),
    }))
    .filter((group) => group.items.length > 0)

  const showGroupHeaders = kindFilter === 'all' || kindFilter === 'enabled'

  return (
    <div
      className={`api-catalog-workspace${discovering ? ' is-refreshing' : ''}`}
      role="region"
      aria-label="平台已拉取模型目录"
      aria-busy={discovering}
    >
      <div className="api-catalog-toolbar">
        <div className="api-catalog-search-row">
          <search className="api-discovered-search">
            <SettingsIcon name="search" />
            <input
              autoFocus
              type="search"
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              aria-label="筛选平台模型"
              placeholder="筛选模型名称，如 gemini、gpt-image、claude…"
              value={query}
              onChange={(event) => onQueryChange(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.preventDefault()
                if (event.key === 'Escape') {
                  event.preventDefault()
                  if (query) onQueryChange('')
                  else onViewEnabled()
                }
              }}
            />
            {query && (
              <button type="button" className="api-search-clear" aria-label="清空搜索" onClick={() => onQueryChange('')}>
                <SettingsIcon name="close" />
              </button>
            )}
          </search>
          <button
            type="button"
            className="api-button api-mini-btn api-catalog-batch-btn"
            disabled={busy || filtered.length === 0}
            onClick={() => onBatchToggle(filtered, !allVisibleEnabled)}
          >
            {allVisibleEnabled ? `取消全选 (${filtered.length})` : `全选当前 (${filtered.length})`}
          </button>
        </div>

        <div className="api-catalog-tabs-row">
          <div className="api-discovered-tabs" role="group" aria-label="按模型类型筛选">
            {kindTabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                className={tab.count === 0 && kindFilter !== tab.id ? 'is-zero' : undefined}
                aria-pressed={kindFilter === tab.id}
                onClick={() => onKindFilterChange(tab.id)}
              >
                {tab.label} <span>{tab.count}</span>
              </button>
            ))}
            <span className="api-tabs-divider" aria-hidden="true" />
            <button
              type="button"
              className={`api-tab-enabled${enabledTabCount === 0 && kindFilter !== 'enabled' ? ' is-zero' : ''}`}
              aria-pressed={kindFilter === 'enabled'}
              onClick={() => onKindFilterChange('enabled')}
            >
              已勾选 <span>{enabledTabCount}</span>
            </button>
          </div>
        </div>
      </div>

      <div className="api-catalog-scroll-frame">
        <div className="api-catalog-scroller">
          {filtered.length === 0 ? (
            <div className="api-discovered-empty">
              <p>
                {keyword
                  ? `未找到包含「${query.trim()}」的模型。`
                  : kindFilter === 'enabled'
                    ? '当前筛选下还没有勾选任何模型。'
                    : '该分类下暂无拉取到的模型。'}
              </p>
              {(keyword || kindFilter !== 'all') && (
                <button
                  type="button"
                  className="api-button api-mini-btn"
                  onClick={() => {
                    onQueryChange('')
                    onKindFilterChange('all')
                  }}
                >
                  显示全部 {candidates.length} 个模型
                </button>
              )}
            </div>
          ) : (
            <div className="api-catalog-groups">
              {populatedGroups.map(({ kind, label, items }) => {
                const groupEnabled = items.filter((model) => enabledIds.has(model.id)).length
                const allGroupEnabled = groupEnabled === items.length
                return (
                  <div key={kind} className="api-catalog-group">
                    {showGroupHeaders && (
                      <div className="api-catalog-group-head">
                        <span className="api-catalog-group-name">
                          <strong>{label}</strong>
                          <small>{groupEnabled} / {items.length}</small>
                        </span>
                        <button
                          type="button"
                          className="api-group-toggle-btn"
                          disabled={busy}
                          onClick={() => onBatchToggle(items, !allGroupEnabled)}
                        >
                          {allGroupEnabled ? '取消本组' : '全选本组'}
                        </button>
                      </div>
                    )}
                    <div className="api-catalog-grid">
                      {items.map((model) => {
                        const checked = enabledIds.has(model.id)
                        return (
                          <div key={model.id} className={`api-catalog-row${checked ? ' is-checked' : ''}`}>
                            <label className="api-catalog-check">
                              <input
                                type="checkbox"
                                checked={checked}
                                disabled={busy}
                                onChange={(event) => onToggle(model, event.target.checked)}
                              />
                              <span className="api-catalog-id" title={model.id}>
                                <HighlightedModelId id={model.id} keyword={keyword} />
                              </span>
                            </label>
                            <select
                              className="api-inline-kind-select api-catalog-kind-select"
                              aria-label={`调整 ${model.id} 的模型分类`}
                              title="调整模型分类"
                              value={model.kind}
                              disabled={busy}
                              onChange={(event) => onChangeKind(model.id, event.target.value as ModelKind)}
                            >
                              {modelGroups.map(([value, text]) => (
                                <option key={value} value={value}>{text.replace('模型', '')}</option>
                              ))}
                            </select>
                          </div>
                        )
                      })}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>

      <footer className="api-catalog-footer">
        <div className="api-catalog-summary" aria-live="polite">
          <span>
            已选 <strong>{enabledInCandidates}</strong> / {candidates.length}
          </span>
          {addedCount > 0 && <span className="api-diff-badge is-add">+{addedCount}</span>}
          {removedCount > 0 && <span className="api-diff-badge is-remove">-{removedCount}</span>}
          {manualOnlyCount > 0 && <small>另含 {manualOnlyCount} 个手动添加</small>}
          {notice && <small className="api-catalog-notice">{notice}</small>}
        </div>
        <div className="api-catalog-footer-actions">
          <button type="button" className="api-button api-mini-btn" disabled={busy} onClick={onViewEnabled}>
            查看已启用
          </button>
          {dirty && (
            <button
              type="button"
              className="api-button api-button-primary api-mini-btn"
              disabled={busy}
              onClick={onSaveAndDone}
            >
              保存并完成
            </button>
          )}
        </div>
      </footer>
    </div>
  )
}

const updateKinds = ['dreamina', 'codex', 'antigravity'] as const
type UpdateKind = typeof updateKinds[number]
type UpdateRow = { info?: CliUpdate; error?: string; busy?: 'checking' | 'installing'; installed?: boolean }

function useCliUpdates() {
  const [rows, setRows] = useState<Partial<Record<UpdateKind, UpdateRow>>>({})
  const [revisions, setRevisions] = useState<Partial<Record<UpdateKind, number>>>({})
  function put(kind: UpdateKind, row: UpdateRow) {
    setRows(current => ({ ...current, [kind]: row }))
  }
  async function check(kind: UpdateKind, expected?: CliUpdate) {
    put(kind, expected ? { info: expected, busy: 'installing' } : { busy: 'checking' })
    let failure = ''
    if (expected) {
      try {
        await api.installCliUpdate(kind, expected)
      } catch (err) {
        failure = String(err)
      } finally {
        setRevisions(current => ({ ...current, [kind]: (current[kind] ?? 0) + 1 }))
      }
    }
    try {
      const info = await api.checkCliUpdate(kind)
      put(kind, { info, error: failure, installed: Boolean(expected && !failure && !info.available) })
    } catch (err) {
      put(kind, { error: failure || (expected ? '更新后复查失败，请重新检查。' : '') + String(err) })
    }
  }
  return { rows, revisions, check, busy: Object.values(rows).some(row => row.busy) }
}

function CliUpdates({ kind, updates }: { kind: UpdateKind; updates: ReturnType<typeof useCliUpdates> }) {
  const { rows, check, busy } = updates
  return (
    <section className="api-cli-status api-cli-updates" aria-label="CLI 版本更新">
      <div className="row between">
        <strong>版本更新</strong>
        <div className="row">
          <button type="button" className="api-button" disabled={busy}
            onClick={() => void check(kind)}>检查更新</button>
          <button type="button" className="api-button" disabled={busy}
            onClick={() => updateKinds.forEach(item => void check(item))}>检查全部 CLI</button>
        </div>
      </div>
      <div aria-live="polite">
        {updateKinds.map(item => {
          const row = rows[item]
          if (!row) return null
          const { info, error, installed } = row
          return (
            <div key={item} className="row between api-cli-release">
              <div>
                <strong>{cliMeta[item].shortName}</strong>
                {info && <span> · {info.environment}</span>}
                {info && <p>当前版本 {info.current} · 最新版本 {info.latest}</p>}
                {error && <p role="alert">{error}</p>}
              </div>
              {row.busy ? <span>{row.busy === 'installing' ? '正在更新并复查…' : '正在检查更新…'}</span>
                : info?.available ? (
                  <button type="button" className="api-button api-button-primary" disabled={busy}
                    aria-label={`立即更新 ${cliMeta[item].shortName}`}
                    onClick={() => void check(item, info)}>立即更新</button>
                ) : error ? (
                  <button type="button" className="api-button" disabled={busy}
                    onClick={() => void check(item)}>重新检查</button>
                ) : <span>{installed ? '更新完成' : '已是最新版本'}</span>}
            </div>
          )
        })}
      </div>
    </section>
  )
}

function CliSettings({
  updates,
  kind,
  active,
  enabling,
  onEnable,
}: {
  updates: ReturnType<typeof useCliUpdates>
  kind: CliTransport
  active: boolean
  enabling: boolean
  onEnable: () => void
}) {
  const flow = kind === 'flow'
  const [selection, setBrowser] = useState<FlowBrowserSelection>()
  const browser = selection?.resolved
  const system = selection?.choice === 'system'
  const [savingBrowser, setSavingBrowser] = useState(false)
  const [disconnectMessage, setDisconnectMessage] = useState('')
  const shared = flow && browser !== 'isolated'
  const profile = cliMeta[kind]
  const [status, setStatus] = useState<CliStatus>()
  const [check, setCheck] = useState(0)
  const [completeCheck, setCompleteCheck] = useState(-1)
  const [error, setError] = useState('')

  useEffect(() => {
    let mounted = true
    if (kind === 'flow') {
      void api.flowBrowser().then(value => {
        if (mounted) setBrowser(value)
      }).catch(err => { if (mounted) setError(String(err)) })
    }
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

  useEffect(() => {
    if (!shared || status?.extensionInstalled !== false) return
    const refresh = () => setCheck(current => current + 1)
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [shared, status?.extensionInstalled])

  const checking = completeCheck !== check
  const login =
    status?.environment === 'Ubuntu WSL'
      ? `wsl -d Ubuntu --exec sh -c 'PATH=$HOME/.local/bin:$HOME/bin:$PATH exec ${profile.login}'`
      : profile.login

  return (
    <div className="api-cli-panel">
      <header className="api-panel-heading">
        <div>
          <h2>{profile.name}</h2>
          <p>{profile.type} · {flow ? '使用所选浏览器中的 Google 账号' : '使用本机 CLI 登录'}</p>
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
      {kind !== 'flow' && <CliUpdates kind={kind} updates={updates} />}
      <section className="api-cli-status">
        {flow && (
          <label className="row">
            <strong>生图浏览器</strong>
            <select
              className="api-button"
              value={selection?.choice ?? ''}
              disabled={checking || savingBrowser}
              onChange={async event => {
                const choice = event.target.value as FlowBrowser
                setSavingBrowser(true)
                try {
                  setBrowser(await api.flowBrowser(choice))
                  setCheck(c => c + 1)
                } catch (err) {
                  setError(String(err))
                } finally {
                  setSavingBrowser(false)
                }
              }}
            >
              {!selection && <option value="" disabled>选择浏览器</option>}
              <option value="system">跟随系统默认浏览器</option>
              <option value="edge">Microsoft Edge（我的浏览器）</option>
              <option value="chrome">Google Chrome（我的浏览器）</option>
              <option value="isolated">独立 Chrome 窗口</option>
            </select>
          </label>
        )}
        <div className="row between">
          <strong>
            {checking ? '正在检测…' : shared && status?.extensionInstalled !== undefined
              ? status.extensionInstalled ? '已检测到 Playwright 扩展' : '首次生成需添加扩展'
              : status ? '已安装' : system && !browser ? '仅支持打开网页' : '检测失败'}
          </strong>
          <button
            type="button"
            className="api-button"
            disabled={checking || (!flow && updates.busy)}
            onClick={() => {
              setCheck(check + 1)
              if (kind !== 'flow' && updates.rows[kind]) void updates.check(kind)
            }}
          >
            重新检测
          </button>
        </div>
        {status && (
          <p>
            {(kind === 'flow' || !updates.rows[kind]?.info) && <>{!flow && '当前版本 '}{status.version} · {status.environment} · </>}
            {flow ? '登录状态请在 Flow 窗口查看' : status.loggedIn === true
              ? '已登录'
              : status.loggedIn === false
                ? '未登录'
                : '登录状态由 CLI 确认'}
          </p>
        )}
        {error && <p role="alert">{error}</p>}
        <div className="row">
          {shared && browser && status && (
            <button type="button" className={status.extensionInstalled ? 'api-button' : 'api-button api-button-primary'}
              disabled={checking || savingBrowser}
              onClick={() => {
                setError('')
                void api.openFlowExtensionStore().catch(err => setError(String(err)))
              }}>
              {status.extensionInstalled ? '查看扩展' : '安装扩展'}
            </button>
          )}
          <button
            type="button"
            className="api-button"
            disabled={(!system && !status) || checking || savingBrowser}
            onClick={() => {
              void api
                .openCliLogin(kind)
                .catch((err) => setError(String(err)))
            }}
          >
            {system ? '用默认浏览器打开 Flow' : shared ? '在浏览器中打开 Flow' : '打开登录窗口'}
          </button>
          {shared && browser && status?.extensionInstalled && (
            <button type="button" className="api-button" disabled={checking || savingBrowser}
              onClick={() => {
                setError('')
                setDisconnectMessage('')
                void api.disconnectFlow().then(() => setDisconnectMessage('已断开，下次生成时将重新连接。'))
                  .catch(err => setError(String(err)))
              }}>断开连接</button>
          )}
          <a href={profile.docs} target="_blank" rel="noreferrer">
            {flow ? 'Flow 帮助' : '安装与更新说明'} ↗
          </a>
        </div>
        {system && !browser ? null : shared && browser ? (
          <>
            {!status?.extensionInstalled && <p>首次生成图片或视频会自动打开 Playwright Extension 商店页。请在 2 分钟内确认添加，画布会继续当前任务。{browser === 'edge' && 'Edge 可能先提示允许来自其他商店的扩展。'}</p>}
            <p>请使用已登录 Flow 的浏览器个人资料，只批准自己发起的 Xiaomei Canvas - Google Flow 连接。画布会在任务标签页提交提示词和素材，使用当前账号额度。</p>
            <p>连续生成会复用连接和任务标签页，每次新建项目。空闲 15 分钟后自动断开。扩展授权可能允许访问整个浏览器，包括其他标签页和登录会话。如需隔离，请选择独立 Chrome 窗口。</p>
            {disconnectMessage && <p role="status">{disconnectMessage}</p>}
          </>
        ) : flow ? (
          <p>登录 Google 并进入 Flow 后，关闭专用浏览器窗口。添加到平台列表后即可在画布生图。每次任务会新建项目并上传提示词和所选参考图，使用当前账号额度。遇到验证请在浏览器中完成。可用模型以网页为准。</p>
        ) : <p>终端登录命令 <code>{login}</code></p>}
      </section>
    </div>
  )
}
