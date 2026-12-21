import { useEffect, useId, useImperativeHandle, useRef, useState, type FormEvent, type Ref } from 'react'
import { api, type WebPlatform, type WebSite } from '../api'
import { IconTrash } from '../components/NavIcons'
import { WebProviders } from './WebProviders'
import { useWorkbench } from '../store'
import { modelDisplayName, rememberDreaminaCatalog } from '../providerCapabilities'
import { YANZU_API, YANZU_VIDEO, yanzuChannel } from '../yanzu'
import type { CliUpdate, CliStatus, CliTransport, DiscoveredModel, Provider, ProviderInput } from '../types'
import './SettingsView.css'

type PresetKey = '6789api' | 'yanzu'

interface PresetItem {
  key: PresetKey
  name: string
  address: string
  types: string[]
}

const presets: PresetItem[] = [
  { key: '6789api', name: '6789API', address: 'https://www.6789api.top', types: ['图像', '视频', 'LLM'] },
  { key: 'yanzu', name: '彦祖中转站', address: YANZU_API, types: ['图像', '视频', 'LLM'] },
]

const personalVideoPreset: PresetItem = {
  key: 'yanzu', name: '彦祖专用视频', address: YANZU_VIDEO, types: ['视频'],
}

const cliMeta = {
  flow: {
    name: 'Google Flow',
    shortName: 'Google Flow',
    type: '图片与视频生成',
    login: '',
    docs: 'https://support.google.com/flow/',
  },
  doubao_cli: {
    name: '豆包 CLI', shortName: '豆包 CLI', type: '图片、视频与对话',
    login: 'doubao login', docs: 'https://www.npmjs.com/package/@bytedance/doubao-cli',
  },
  dreamina_canvas: {
    name: '即梦画布 CLI', shortName: '即梦画布 CLI', type: '文生图与图生图',
    login: 'dreamina-canvas auth login', docs: 'https://jimeng.jianying.com/tutorials/canvas-cli',
  },
  codex: {
    name: 'GPT CLI (Codex)',
    shortName: 'GPT CLI',
    type: '对话、识图与内置生图',
    login: 'codex login',
    docs: 'https://developers.openai.com/codex/cli/',
  },
  antigravity: {
    name: 'Antigravity CLI',
    shortName: 'Antigravity CLI',
    type: '对话、识图与内置生图',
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

type LocalCliTransport = Exclude<CliTransport, 'flow'>

const LOCAL_CLI_ORDER: readonly LocalCliTransport[] = [
  'dreamina_canvas',
  'doubao_cli',
  'codex',
  'antigravity',
]

const DEFAULT_WEB_PLATFORMS: WebPlatform[] = [
  {
    id: 'flow',
    name: 'Google Flow',
    home: 'https://flow.google.com/',
    open: false,
    queueKinds: ['text2image', 'image2image', 'video'],
  },
]

function BrandIcon({
  presetKey,
  variant = 'http',
}: {
  presetKey?: PresetKey
  variant?: 'http' | 'cli' | 'web'
}) {
  if (variant === 'cli') {
    return (
      <span className="api-platform-icon is-cli" aria-hidden="true">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
          <rect x="3" y="4" width="18" height="16" rx="3.5" />
          <path d="m8 9.5 3 2.5-3 2.5" />
          <path d="M13 14.5h3.5" />
        </svg>
      </span>
    )
  }

  if (variant === 'web') {
    return (
      <span className="api-platform-icon is-web" aria-hidden="true">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="12" r="9" />
          <path d="M3.6 9h16.8M3.6 15h16.8" />
          <path d="M12 3a13.5 13.5 0 0 1 0 18 13.5 13.5 0 0 1 0-18Z" />
        </svg>
      </span>
    )
  }

  switch (presetKey) {
    case 'yanzu':
      return (
        <span className="api-platform-icon" aria-hidden="true">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
            <rect x="2" y="2" width="20" height="20" rx="6" fill="#4338ca" />
            <path d="m7 7 5 6v4m0-4 5-6" stroke="white" strokeWidth="2.5" strokeLinecap="round" />
            <circle cx="17" cy="17" r="1.5" fill="#67e8f9" />
          </svg>
        </span>
      )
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
    default:
      return (
        <span className="api-platform-icon is-custom" aria-hidden="true">
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M10 13a5 5 0 0 0 7.07 0l2.12-2.12a5 5 0 0 0-7.07-7.07L10.9 4.9" />
            <path d="M14 11a5 5 0 0 0-7.07 0L4.8 13.12a5 5 0 0 0 7.07 7.07l1.2-1.2" />
          </svg>
        </span>
      )
  }
}

type SidebarCategory = 'all' | 'api' | 'cli' | 'web'

type Panel =
  | { kind: 'recommend' }
  | { kind: 'provider'; id: string; keySaveFailed?: boolean }
  | { kind: 'new'; preset?: PresetItem }
  | { kind: 'cli'; transport: LocalCliTransport }
  | { kind: 'web'; site: WebSite; view: 'workspace' | 'config' }

type Filter = 'all' | 'pending' | 'configured'

function panelCategory(target: Panel): Exclude<SidebarCategory, 'all'> {
  if (target.kind === 'cli') return 'cli'
  if (target.kind === 'web') return 'web'
  return 'api'
}

function isSamePanel(a: Panel, b: Panel): boolean {
  if (a.kind !== b.kind) return false
  switch (a.kind) {
    case 'recommend':
      return true
    case 'provider':
      return b.kind === 'provider' && a.id === b.id
    case 'new':
      return b.kind === 'new' && a.preset === b.preset
    case 'cli':
      return b.kind === 'cli' && a.transport === b.transport
    case 'web':
      return b.kind === 'web' && a.site === b.site && a.view === b.view
  }
}

function normalizedAddress(address: string) {
  return address.trim().toLowerCase().replace(/\/+$/, '').replace(/\/v1$/, '')
}

type ModelKind = DiscoveredModel['kind']
type ModelRow = DiscoveredModel & { key: number }
type ProviderFormHandle = { hasUnsavedChanges: boolean }

function SettingsIcon({
  name,
}: {
  name: 'download' | 'refresh' | 'list' | 'plus' | 'terminal' | 'search' | 'close' | 'globe' | 'chevron' | 'arrowRight'
}) {
  const paths = {
    download: 'M7 17a4 4 0 1 1 .7-7.94 5 5 0 0 1 9.55-1.38A4.5 4.5 0 0 1 18 17m-6-5v9m-3-3 3 3 3-3',
    refresh: 'M20 11a8 8 0 0 0-14.5-4.6M4 4v4h4M4 13a8 8 0 0 0 14.5 4.6M20 20v-4h-4',
    list: 'm3 6 2 2 4-4m-6 8 2 2 4-4m-6 8 2 2 4-4M13 6h8m-8 6h8m-8 6h8',
    plus: 'M12 5v14M5 12h14',
    terminal: 'm4 6 6 6-6 6m9 0h7',
    search: 'M16.5 16.5 21 21M18 11a7 7 0 1 1-14 0 7 7 0 0 1 14 0Z',
    close: 'M18 6 6 18M6 6l12 12',
    globe: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM3.6 9h16.8M3.6 15h16.8M12 3a13.5 13.5 0 0 1 0 18 13.5 13.5 0 0 1 0-18Z',
    chevron: 'm6 9 6 6 6-6',
    arrowRight: 'm9 6 6 6-6 6',
  }
  return (
    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d={paths[name]} />
    </svg>
  )
}

export function SettingsView() {
  const { providers, createProvider, refreshProviders } = useWorkbench()
  const httpProviders = providers.filter((item) => item.transport === 'http')
  const flowProvider = providers.find((item) => item.transport === 'flow')
  const [webPlatforms, setWebPlatforms] = useState<WebPlatform[]>(DEFAULT_WEB_PLATFORMS)
  const [webMediaCounts, setWebMediaCounts] = useState<Partial<Record<WebSite, number>>>({})
  const [sidebarCategory, setSidebarCategory] = useState<SidebarCategory>('all')
  const [collapsed, setCollapsed] = useState<Record<'api' | 'cli' | 'web', boolean>>({
    api: false,
    cli: false,
    web: false,
  })
  const [panel, setPanel] = useState<Panel>({ kind: 'recommend' })
  const [filter, setFilter] = useState<Filter>('all')
  const [enabling, setEnabling] = useState(false)
  const [enableError, setEnableError] = useState('')
  const detailRef = useRef<HTMLElement>(null)
  const formRef = useRef<ProviderFormHandle>(null)

  useEffect(() => {
    let live = true
    const loadWebPlatforms = () => {
      void api.webPlatforms().then(
        (list) => {
          if (live && list.length > 0) setWebPlatforms(list)
        },
        () => undefined,
      )
    }
    loadWebPlatforms()
    window.addEventListener('focus', loadWebPlatforms)
    return () => {
      live = false
      window.removeEventListener('focus', loadWebPlatforms)
    }
  }, [])

  const active =
    panel.kind === 'provider'
      ? providers.find((item) => item.id === panel.id)
      : panel.kind === 'cli'
        ? providers.find((item) => item.transport === panel.transport)
        : panel.kind === 'web' && panel.site === 'flow'
          ? flowProvider
          : undefined

  const updates = useCliUpdates()

  const matchedPresets = presets.map((preset) => {
    const matches = httpProviders.filter(
      (item) => normalizedAddress(item.baseUrl) === normalizedAddress(preset.address),
    )
    const provider = matches.find(item => item.hasKey) ?? matches[0]
    return { preset, provider, configured: Boolean(provider?.hasKey) }
  })

  const catalog = matchedPresets.filter(({ preset }) => preset.key === '6789api' || preset.key === 'yanzu')
  const configuredCount = catalog.filter((item) => item.configured).length
  const personalVideo = httpProviders.find(item => yanzuChannel(item.baseUrl) === 'personal')
  function openPersonalVideo() {
    select(personalVideo ? { kind: 'provider', id: personalVideo.id } : { kind: 'new', preset: personalVideoPreset })
  }
  const shown = catalog.filter(
    (item) =>
      filter === 'all' ||
      (filter === 'configured' ? item.configured : !item.configured),
  )

  const cliEntries = LOCAL_CLI_ORDER.map((transport) => ({
    transport,
    meta: cliMeta[transport],
    provider: providers.find((item) => item.transport === transport),
  }))
  const enabledCliCount = cliEntries.filter((entry) => Boolean(entry.provider)).length

  const showApiGroup = sidebarCategory === 'all' || sidebarCategory === 'api'
  const showCliGroup = sidebarCategory === 'all' || sidebarCategory === 'cli'
  const showWebGroup = sidebarCategory === 'all' || sidebarCategory === 'web'
  const apiExpanded = sidebarCategory === 'api' || !collapsed.api
  const cliExpanded = sidebarCategory === 'cli' || !collapsed.cli
  const webExpanded = sidebarCategory === 'web' || !collapsed.web

  function toggleGroup(group: 'api' | 'cli' | 'web') {
    if (sidebarCategory !== 'all') return
    setCollapsed((current) => ({ ...current, [group]: !current[group] }))
  }

  function select(next: Panel, providerDeleted = false) {
    if (isSamePanel(panel, next)) return
    if (!providerDeleted && formRef.current?.hasUnsavedChanges &&
      !window.confirm('有未保存的更改。放弃更改并离开当前配置？')) return
    setEnableError('')
    setPanel(next)
    const nextCat = panelCategory(next)
    if (sidebarCategory !== 'all' && sidebarCategory !== nextCat) {
      setSidebarCategory(nextCat)
    }
    setCollapsed((current) => (current[nextCat] ? { ...current, [nextCat]: false } : current))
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

  const useCardStackPanel =
    panel.kind === 'provider' ||
    panel.kind === 'new' ||
    panel.kind === 'cli' ||
    panel.kind === 'web'

  const activeWebPlatform =
    panel.kind === 'web'
      ? webPlatforms.find((item) => item.id === panel.site) ?? DEFAULT_WEB_PLATFORMS[0]
      : undefined

  return (
    <div className="api-settings">
      <header className="api-settings-heading">
        <h1>API 设置</h1>
      </header>

      <div className="api-settings-grid">
        <nav className="api-settings-sidebar" aria-label="模型与平台分类">
          <div className="api-sidebar-tabs" role="group" aria-label="按平台类型筛选">
            {(
              [
                ['all', '全部'],
                ['api', 'API'],
                ['cli', 'CLI'],
                ['web', '网页'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                aria-pressed={sidebarCategory === key}
                onClick={() => setSidebarCategory(key)}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="api-sidebar-scroll">
            {showApiGroup && (
              <section className="api-nav-group" aria-labelledby="api-group-http">
                <div className="api-nav-group-head">
                  <h2 id="api-group-http">
                    <button
                      type="button"
                      className="api-group-trigger"
                      aria-expanded={apiExpanded}
                      disabled={sidebarCategory === 'api'}
                      onClick={() => toggleGroup('api')}
                    >
                      <span className={`api-group-chevron${apiExpanded ? ' is-open' : ''}`} aria-hidden="true">
                        <SettingsIcon name="chevron" />
                      </span>
                      <span>API 平台</span>
                      <small>{httpProviders.length}</small>
                    </button>
                  </h2>
                  <button
                    type="button"
                    className="api-button api-add"
                    disabled={enabling}
                    aria-current={panel.kind === 'new' ? 'true' : undefined}
                    onClick={() => select({ kind: 'new' })}
                  >
                    <SettingsIcon name="plus" /> 新增
                  </button>
                </div>

                {apiExpanded && (
                  <ul className="api-nav-list">
                    <li>
                      <button
                        type="button"
                        className="api-provider-nav api-recommend-nav"
                        aria-current={panel.kind === 'recommend' ? 'true' : undefined}
                        disabled={enabling}
                        onClick={() => select({ kind: 'recommend' })}
                      >
                        <span className="api-platform-icon is-recommend" aria-hidden="true">
                          <SettingsIcon name="list" />
                        </span>
                        <span className="api-provider-name">
                          <strong>推荐 API</strong>
                          <small>已配置 {configuredCount} / {catalog.length}</small>
                        </span>
                        <span className="api-nav-chevron" aria-hidden="true">
                          <SettingsIcon name="arrowRight" />
                        </span>
                      </button>
                    </li>

                    {httpProviders.length === 0 ? (
                      <li className="api-nav-empty">暂无已添加的 API 平台，可从推荐目录添加或点右上角新增。</li>
                    ) : (
                      httpProviders.map((item) => {
                        const preset = yanzuChannel(item.baseUrl) === 'personal' ? personalVideoPreset
                          : matchedPresets.find((entry) => entry.provider?.id === item.id)?.preset
                        const isSelected = panel.kind === 'provider' && panel.id === item.id
                        const detail = item.baseUrl.replace(/^https?:\/\//, '')

                        return (
                          <li key={item.id}>
                            <button
                              type="button"
                              className="api-provider-nav"
                              aria-current={isSelected ? 'true' : undefined}
                              disabled={enabling}
                              onClick={() => select({ kind: 'provider', id: item.id })}
                            >
                              <BrandIcon presetKey={preset?.key} variant="http" />
                              <span className="api-provider-name">
                                <strong title={item.name}>{item.name}</strong>
                                <small title={detail}>{detail}</small>
                              </span>
                              {!item.hasKey && (
                                <span
                                  className="api-nav-dot is-warn"
                                  title="尚未配置 API Key"
                                  aria-label="尚未配置 API Key"
                                />
                              )}
                            </button>
                          </li>
                        )
                      })
                    )}
                  </ul>
                )}
              </section>
            )}

            {showCliGroup && (
              <section className="api-nav-group" aria-labelledby="api-group-cli">
                <div className="api-nav-group-head">
                  <h2 id="api-group-cli">
                    <button
                      type="button"
                      className="api-group-trigger"
                      aria-expanded={cliExpanded}
                      disabled={sidebarCategory === 'cli'}
                      onClick={() => toggleGroup('cli')}
                    >
                      <span className={`api-group-chevron${cliExpanded ? ' is-open' : ''}`} aria-hidden="true">
                        <SettingsIcon name="chevron" />
                      </span>
                      <span>本机 CLI</span>
                      <small>{enabledCliCount}/{cliEntries.length}</small>
                    </button>
                  </h2>
                </div>

                {cliExpanded && (
                  <ul className="api-nav-list">
                    {cliEntries.map(({ transport, meta, provider }) => {
                      const isSelected = panel.kind === 'cli' && panel.transport === transport
                      const displayName = provider?.name || meta.shortName
                      const enabled = Boolean(provider)

                      return (
                        <li key={transport}>
                          <button
                            type="button"
                            className={`api-provider-nav${enabled ? '' : ' is-inactive'}`}
                            aria-current={isSelected ? 'true' : undefined}
                            disabled={enabling}
                            onClick={() => select({ kind: 'cli', transport })}
                          >
                            <BrandIcon variant="cli" />
                            <span className="api-provider-name">
                              <strong title={displayName}>{displayName}</strong>
                              <small title={enabled ? meta.type : `未添加 · ${meta.type}`}>
                                {enabled ? meta.type : `未添加 · ${meta.type}`}
                              </small>
                            </span>
                            <span
                              className={`api-nav-dot${enabled ? ' is-enabled' : ' is-off'}`}
                              title={enabled ? '已添加到平台列表' : '未添加到平台列表'}
                              aria-label={enabled ? '已启用' : '未添加'}
                            />
                          </button>
                        </li>
                      )
                    })}
                  </ul>
                )}
              </section>
            )}

            {showWebGroup && (
              <section className="api-nav-group" aria-labelledby="api-group-web">
                <div className="api-nav-group-head">
                  <h2 id="api-group-web">
                    <button
                      type="button"
                      className="api-group-trigger"
                      aria-expanded={webExpanded}
                      disabled={sidebarCategory === 'web'}
                      onClick={() => toggleGroup('web')}
                    >
                      <span className={`api-group-chevron${webExpanded ? ' is-open' : ''}`} aria-hidden="true">
                        <SettingsIcon name="chevron" />
                      </span>
                      <span>网页模型</span>
                      <small>{webPlatforms.length}</small>
                    </button>
                  </h2>
                </div>

                {webExpanded && (
                  <ul className="api-nav-list">
                    {webPlatforms.map((platform) => {
                      const isFlow = platform.id === 'flow'
                      const linkedProvider = isFlow ? flowProvider : undefined
                      const isSelected = panel.kind === 'web' && panel.site === platform.id
                      const displayName = linkedProvider?.name || platform.name
                      const detail = platform.open
                        ? '内置窗口运行中'
                        : isFlow
                          ? linkedProvider
                            ? '内置窗口 · 图片与视频'
                            : '未添加 · 内置窗口'
                          : '内置窗口'

                      return (
                        <li key={platform.id}>
                          <button
                            type="button"
                            className={`api-provider-nav${isFlow && !linkedProvider ? ' is-inactive' : ''}`}
                            aria-current={isSelected ? 'true' : undefined}
                            disabled={enabling}
                            onClick={() =>
                              select(
                                panel.kind === 'web' && panel.site === platform.id
                                  ? panel
                                  : { kind: 'web', site: platform.id, view: 'workspace' },
                              )
                            }
                          >
                            <BrandIcon variant="web" />
                            <span className="api-provider-name">
                              <strong title={displayName}>{displayName}</strong>
                              <small title={detail}>{detail}</small>
                            </span>
                            {platform.open ? (
                              <span className="api-nav-dot is-live" title="内置窗口运行中" aria-label="运行中" />
                            ) : isFlow ? (
                              <span
                                className={`api-nav-dot${linkedProvider ? ' is-enabled' : ' is-off'}`}
                                title={linkedProvider ? '已添加到平台列表' : '未添加到平台列表'}
                                aria-label={linkedProvider ? '已启用' : '未添加'}
                              />
                            ) : null}
                          </button>
                        </li>
                      )
                    })}
                  </ul>
                )}
              </section>
            )}
          </div>
        </nav>

        <section
          ref={detailRef}
          className={`api-settings-panel${useCardStackPanel ? ' api-settings-panel-http' : ''}`}
        >
          {panel.kind === 'recommend' && (
            <>
              <header className="api-panel-heading">
                <div>
                  <h2>推荐 API</h2>
                  <p>选择平台获取 Key，或管理已有配置。</p>
                </div>
                <div className="api-filters" role="group" aria-label="配置状态">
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
                <caption className="visually-hidden">推荐 API 平台目录</caption>
                <thead>
                  <tr>
                    <th scope="col">API 平台</th>
                    <th scope="col">模型类型</th>
                    <th scope="col">配置状态与操作</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map(({ preset, provider, configured }) => (
                    <tr key={preset.name}>
                      <td>
                        <div className="api-catalog-platform">
                          <BrandIcon presetKey={preset.key} variant="http" />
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
                            <span>{provider ? '管理配置' : '添加平台'}</span>
                            <SettingsIcon name="arrowRight" />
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
              onPersonalVideo={openPersonalVideo}
              onCancel={() => select({ kind: 'recommend' })}
              onSave={async (input, initialKey) => {
                const saved = await createProvider(input)
                if (!saved) return null
                const result = initialKey
                  ? await useWorkbench.getState().addProviderKey(saved.id, initialKey, '')
                  : saved
                setPanel(current => current === panel
                  ? { kind: 'provider', id: saved.id, keySaveFailed: !result }
                  : current)
                return result
              }}
            />
          )}

          {panel.kind === 'provider' && active && (
            <ProviderForm
              ref={formRef}
              key={active.id}
              provider={active}
              keySaveFailed={panel.keySaveFailed}
              onPersonalVideo={openPersonalVideo}
              onCancel={() => select({ kind: 'recommend' }, true)}
              onSave={(input) => useWorkbench.getState().updateProvider(active.id, input)}
            />
          )}

          {panel.kind === 'cli' && (
            <div className="api-detail-stack">
              <header className="api-panel-heading api-stack-header">
                <div className="api-stack-title">
                  <BrandIcon variant="cli" />
                  <div>
                    <h2>{cliMeta[panel.transport].name}</h2>
                    <p>{cliMeta[panel.transport].type} · 使用本机 CLI 登录</p>
                  </div>
                </div>
                <div className="row">
                  {active ? (
                    <span className="api-status-pill is-enabled">已添加到平台列表</span>
                  ) : (
                    <button
                      type="button"
                      className="api-button api-button-primary"
                      disabled={enabling}
                      onClick={() => void enable(panel.transport)}
                    >
                      {enabling ? '添加中…' : '添加到平台列表'}
                    </button>
                  )}
                </div>
              </header>

              {enableError && <p className="api-cli-error api-stack-error" role="alert">{enableError}</p>}

              <CliSettings
                key={panel.transport + (panel.transport === 'doubao_cli' || panel.transport === 'dreamina_canvas' ? 0 : updates.revisions[panel.transport] ?? 0)}
                updates={updates}
                kind={panel.transport}
                embedded
              />

              {active && (
                <ProviderForm
                  ref={formRef}
                  key={active.id}
                  provider={active}
                  embedded
                  onCancel={() => undefined}
                  onSave={(input) => useWorkbench.getState().updateProvider(active.id, input)}
                />
              )}
            </div>
          )}

          {panel.kind === 'web' && activeWebPlatform && (
            <div className="api-detail-stack">
              <header className="api-panel-heading api-stack-header">
                <div className="api-stack-title">
                  <BrandIcon variant="web" />
                  <div>
                    <h2>{activeWebPlatform.name}</h2>
                    <p>
                      {panel.site === 'flow'
                        ? '内置窗口生成图片与视频，支持画布直连与下载导入'
                        : '在内置网页窗口生成图片或视频，下载后可发送到画布'}
                    </p>
                  </div>
                </div>

                {panel.site === 'flow' && (
                  <div className="api-model-mode-switch" role="group" aria-label="Google Flow 功能视图">
                    <button
                      type="button"
                      aria-pressed={panel.view === 'workspace'}
                      disabled={enabling}
                      onClick={() => select({ kind: 'web', site: 'flow', view: 'workspace' })}
                    >
                      内置窗口与下载
                      {typeof webMediaCounts.flow === 'number' && <span>{webMediaCounts.flow}</span>}
                    </button>
                    <button
                      type="button"
                      aria-pressed={panel.view === 'config'}
                      disabled={enabling}
                      onClick={() => select({ kind: 'web', site: 'flow', view: 'config' })}
                    >
                      画布生成设置
                      {!flowProvider && <span>未添加</span>}
                    </button>
                  </div>
                )}
              </header>

              {panel.site === 'flow' && panel.view === 'config' ? (
                <>
                  {!flowProvider && (
                    <section className="api-stack-card api-flow-enable-banner">
                      <div>
                        <strong>尚未添加到画布平台列表</strong>
                        <p>添加后可在画布生图与视频节点中直接选择 Google Flow 并按所选参数自动回传结果。</p>
                      </div>
                      <button
                        type="button"
                        className="api-button api-button-primary"
                        disabled={enabling}
                        onClick={() => void enable('flow')}
                      >
                        {enabling ? '添加中…' : '添加到平台列表'}
                      </button>
                    </section>
                  )}
                  {enableError && <p className="api-cli-error api-stack-error" role="alert">{enableError}</p>}
                  <CliSettings
                    key="flow"
                    updates={updates}
                    kind="flow"
                    embedded
                  />
                  {flowProvider && (
                    <ProviderForm
                      ref={formRef}
                      key={flowProvider.id}
                      provider={flowProvider}
                      embedded
                      onCancel={() => undefined}
                      onSave={(input) => useWorkbench.getState().updateProvider(flowProvider.id, input)}
                    />
                  )}
                </>
              ) : (
                <WebProviders
                  key={panel.site}
                  site={panel.site}
                  embedded
                  onFlow={panel.site === 'flow' ? () => select({ kind: 'web', site: 'flow', view: 'config' }) : undefined}
                  onPlatformsChange={(list) => {
                    if (list.length > 0) setWebPlatforms(list)
                  }}
                  onMediaCountChange={(targetSite, count) => {
                    setWebMediaCounts((current) =>
                      current[targetSite] === count ? current : { ...current, [targetSite]: count },
                    )
                  }}
                />
              )}
            </div>
          )}
        </section>
      </div>

    </div>
  )
}

function ProviderForm({
  ref,
  provider,
  keySaveFailed = false,
  preset,
  onPersonalVideo,
  embedded = false,
  onSave,
  onCancel,
}: {
  ref: Ref<ProviderFormHandle>
  provider?: Provider
  keySaveFailed?: boolean
  preset?: PresetItem
  onPersonalVideo?: () => void
  embedded?: boolean
  onSave: (input: ProviderInput, initialKey?: string) => Promise<Provider | null>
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
  const [editingModelKey, setEditingModelKey] = useState<number | null>(null)
  const nextModelKey = useRef(modelRows.length)
  const focusModelKey = useRef<number | null>(null)
  const formId = useId()
  const [secret, setSecret] = useState('')
  const [keyLabel, setKeyLabel] = useState('')
  const [editingKey, setEditingKey] = useState(keySaveFailed)
  const [keyMenuOpen, setKeyMenuOpen] = useState(false)
  const keyMenuRef = useRef<HTMLDivElement>(null)
  const [keyFeedback, setKeyFeedback] = useState(keySaveFailed ? '平台已创建，Key 保存失败。请重新粘贴并保存 Key。' : '')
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
  const pendingKey = editingKey && secret.trim() !== ''
  const dirty = name !== (provider?.name ?? preset?.name ?? '') ||
    address !== (provider?.baseUrl ?? preset?.address ?? '') || modelsChanged || secret.trim() !== ''
  const hasUnsavedChanges = dirty || (editingKey && keyLabel.trim() !== '')
  const discoveryDisabled = busy || Boolean(addressChanged) || pendingKey || (isHttp && !provider?.hasKey)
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
    : hasUnsavedChanges ? '有未保存更改'
    : editingKey ? ''
    : provider ? '已保存' : ''
  const visibleModels = modelRows.filter(({ kind }) => kind === modelKind)
  const modelLabel = modelGroups.find(([kind]) => kind === modelKind)![1]
  const activeKey = provider?.keys.find((key) => key.active) ?? provider?.keys[0]
  const channel = isHttp && yanzuChannel(address)
  const is6789 = isHttp && /^https?:\/\/(?:www\.)?6789api\.top$/.test(normalizedAddress(address))
  const envKey = channel === 'personal' ? 'YANZU_VIDEO_KEY' : 'YANZU_API_KEY'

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
      }, provider ? undefined : secret.trim())
      if (saved && pendingKey) await saveKey()
      setSaveStatus(saved ? 'idle' : 'error')
      if (saved) {
        if (addressChanged) {
          resetDiscovery()
          if (!pendingKey) setKeyFeedback('')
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
        if (closePickerAfter && !pendingKey) {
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
        if (provider?.transport === 'dreamina_canvas' && result.length) rememberDreaminaCatalog(result)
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

  async function saveKey() {
    if (!provider || !(await addProviderKey(provider.id, secret.trim(), keyLabel))) {
      setKeyFeedback('Key 保存失败，请检查后重试。')
      return
    }
    setSecret('')
    setKeyLabel('')
    setEditingKey(false)
    resetDiscovery()
    setKeyFeedback('Key 已保存')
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
    <form
      onSubmit={save}
      className={`api-provider-form${isHttp || embedded ? ' api-provider-form-http' : ''}${embedded ? ' is-embedded' : ''}`}
    >
      <header className={`api-panel-heading${embedded ? ' api-embedded-form-heading' : ''}`}>
        <div className="api-provider-title">
          {embedded ? (
            <h3>平台与模型配置</h3>
          ) : (
            <>
              <h2>{provider?.name ?? (preset ? '添加推荐 API' : '新增平台')}</h2>
              {isHttp && <small>{provider ? 'OpenAI 兼容' : 'OpenAI 兼容平台'}</small>}
            </>
          )}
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
          {is6789 && (
            <div className="row between">
              <small>通过邀请链接注册 6789API，已有账号可直接粘贴 Key。</small>
              <button type="button" className="api-button" disabled={busy}
                onClick={() => void api.openExternalUrl('https://www.6789api.top/sign-up?aff=T8qq')}>获取 Key</button>
            </div>
          )}
          {channel && (
            <div className="row between">
              <small>{channel === 'personal' ? '仅限专用视频 Key' : '使用常规 API Key'}，也可在启动前设置 {envKey}。</small>
              {channel === 'standard' && (
                <div className="row">
                  <button type="button" className="api-button" disabled={busy}
                    onClick={() => void api.openExternalUrl('https://api.yanzuai.xyz/keys')}>获取 Key</button>
                  <button type="button" className="api-button" disabled={busy} onClick={onPersonalVideo}>配置专用视频</button>
                </div>
              )}
            </div>
          )}
          {!provider && (
            <label className="api-credentials">
              API Key（可选）
              <input type="password" aria-label="API Key" autoComplete="off" value={secret}
                onChange={(event) => setSecret(event.target.value)} disabled={busy}
                placeholder="粘贴 API Key，保存后可拉取模型" />
            </label>
          )}
          {provider && isHttp && (
            <div className="api-credentials">
              <div className="api-key-row row between">
                <div className="api-key-summary row">
                  <h4>API Key</h4>
                  <span className="api-key-state" data-configured={provider.hasKey}>
                    {provider.keys.length ? `已配置 ${provider.keys.length} 个` : provider.hasKey ? '使用环境变量' : '未配置'}
                  </span>
                </div>
                <div className="row">
                  <button type="button" className="api-button"
                    disabled={discoveryDisabled}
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
                    onClick={() => void perform(saveKey)}>
                    保存 Key
                  </button>
                </div>
              )}
              {addressChanged && <small>请先保存新地址。</small>}
              {!addressChanged && pendingKey && <small>保存新 Key 后可验证连接和拉取模型。</small>}
              {!addressChanged && !editingKey && !provider.keys.length && !provider.hasKey && <small>添加 Key 后可验证连接和拉取模型，可保存多个 Key 随时切换。</small>}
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
                  disabled={discoveryDisabled}
                  onClick={() => void discover(provider.id)}
                >
                  <SettingsIcon name={hasCatalog ? 'refresh' : 'download'} />
                  {discovering ? '拉取中…' : hasCatalog ? '刷新目录' : '拉取模型'}
                </button>
              </div>
            )}
          </header>
          {(provider?.transport === 'codex' || provider?.transport === 'antigravity') && (
            <small>保存后，勾选的聊天模型也可在画布生图节点调用 CLI 内置生图工具。可用性取决于账号和模型，暂不支持视频生成。</small>
          )}
          {modelError && <small className="api-model-error" role="alert">{modelError}</small>}
          {feedback && <small className="api-model-feedback" role="status">{feedback}</small>}

          {showCatalog ? (
            <DiscoveredModelCatalog
              transport={provider?.transport}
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
                          <button type="button" className="api-button api-button-accent" disabled={discoveryDisabled}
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
                      value={editingModelKey === row.key ? row.id : modelDisplayName(provider?.transport, row.id)}
                      title={row.id}
                      onFocus={() => setEditingModelKey(row.key)}
                      onBlur={() => setEditingModelKey(null)}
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
  transport,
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
  transport: Provider['transport'] | undefined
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
    ? candidates.filter(({ id }) => id.toLowerCase().includes(keyword)
      || modelDisplayName(transport, id).toLowerCase().includes(keyword))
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
                                <HighlightedModelId id={modelDisplayName(transport, model.id)} keyword={keyword} />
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

const updateKinds = ['codex', 'antigravity'] as const
type UpdateKind = typeof updateKinds[number]
type UpdateRow = { info?: CliUpdate; error?: string; busy?: 'checking' | 'installing'; installed?: boolean }

function useCliUpdates() {
  const [installingDoubao, setInstallingDoubao] = useState(false)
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
  async function installDoubao() {
    setInstallingDoubao(true)
    try {
      await api.installDoubaoCli()
    } finally {
      setInstallingDoubao(false)
    }
  }
  return { rows, revisions, check, installingDoubao, installDoubao, busy: installingDoubao || Object.values(rows).some(row => row.busy) }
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
  active = false,
  enabling = false,
  embedded = false,
  onEnable,
}: {
  updates: ReturnType<typeof useCliUpdates>
  kind: CliTransport
  active?: boolean
  enabling?: boolean
  embedded?: boolean
  onEnable?: () => void
}) {
  const flow = kind === 'flow'
  const profile = cliMeta[kind]
  const [status, setStatus] = useState<CliStatus>()
  const [check, setCheck] = useState(0)
  const [completeCheck, setCompleteCheck] = useState(-1)
  const [error, setError] = useState('')
  const installing = kind === 'doubao_cli' && updates.installingDoubao
  const [actionError, setActionError] = useState('')
  function openGuide(url: string) {
    setActionError('')
    void api.openExternalUrl(url, true).catch(() => setActionError(`浏览器打开失败，请复制网址访问 ${url}`))
  }

  useEffect(() => {
    if (installing) return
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
  }, [kind, check, installing])

  const checking = completeCheck !== check
  const login =
    status?.environment === 'Ubuntu WSL'
      ? `wsl -d Ubuntu --exec sh -c 'PATH=$HOME/.local/bin:$HOME/bin:$PATH exec ${profile.login}'`
      : profile.login

  return (
    <div className={`api-cli-panel${embedded ? ' is-embedded' : ''}`}>
      {!embedded && (
        <header className="api-panel-heading">
          <div>
            <h2>{profile.name}</h2>
            <p>{profile.type} · {flow ? '使用小美画布内置窗口' : '使用本机 CLI 登录'}</p>
          </div>
          {!active && onEnable && (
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
      )}
      {kind === 'dreamina_canvas' && (
        <div className="api-cli-note">
          <p>单独登录后点击「拉取模型」或「刷新目录」，勾选账号可用的图片模型并保存。每个任务会在即梦新建云端画布，上传提示词和参考图。分辨率默认跟随模型。</p>
          <p>生成前会自动查询本次任务的积分上限，确认后才会生成。取消不会提交生成，已上传的草稿和参考图仍保留在即梦画布。</p>
        </div>
      )}
      {kind === 'doubao_cli' && (
        <div className="api-cli-note">
          <p>
            下载安装会通过 npm 全局安装 <code>@bytedance/doubao-cli</code>，需要 Node.js 18 或更高版本。安装后打开登录窗口，用手机豆包扫码，再点「重新检测」。生成会使用账号额度，视频仅请求免费额度。CLI 可执行本机命令，请只提交可信内容。
          </p>
        </div>
      )}
      <section className="api-cli-status">
        <div className="row between">
          <strong>
            {installing ? '正在下载安装豆包 CLI…' : checking ? '正在检测…' : status ? (flow ? '内置窗口可用' : '已安装') : '检测失败'}
          </strong>
          <button
            type="button"
            className="api-button"
            disabled={checking || (!flow && updates.busy)}
            onClick={() => {
              setActionError('')
              setCheck(check + 1)
              if (kind !== 'flow' && kind !== 'doubao_cli' && kind !== 'dreamina_canvas' && updates.rows[kind]) void updates.check(kind)
            }}
          >
            重新检测
          </button>
        </div>
        {status && (
          <p>
            {(kind === 'flow' || kind === 'doubao_cli' || kind === 'dreamina_canvas' || !updates.rows[kind]?.info) && <>{!flow && '当前版本 '}{status.version} · {status.environment} · </>}
            {flow ? '登录状态请在 Flow 窗口查看' : status.loggedIn === true
              ? '已登录'
              : status.loggedIn === false
                ? '未登录'
                : '登录状态由 CLI 确认'}
          </p>
        )}
        {actionError ? <p role="alert">{actionError}</p> : !installing && !checking && error && <p role="alert">{error}</p>}
        <div className="row" style={{ flexWrap: 'wrap' }}>
          {!status && kind === 'doubao_cli' && (
            <>
              <button type="button" className="api-button api-button-primary" disabled={updates.busy || checking}
                onClick={() => {
                  setActionError('')
                  setCompleteCheck(-1)
                  void updates.installDoubao().catch(err => setActionError(String(err)))
                }}>下载安装豆包 CLI</button>
              <button type="button" className="api-button" onClick={() => openGuide('https://nodejs.org/zh-cn/download')}>下载 Node.js ↗</button>
            </>
          )}
          {(status || flow) && (
            <button
              type="button"
              className="api-button"
              disabled={!status || checking}
              onClick={() => {
                setActionError('')
                void api.openCliLogin(kind).catch((err) => setActionError(String(err)))
              }}
            >
              {flow ? '打开内置窗口' : '打开登录窗口'}
            </button>
          )}
          <button type="button" className={status || flow || kind === 'doubao_cli' ? 'api-button' : 'api-button api-button-primary'}
            onClick={() => openGuide(profile.docs)}>
            {flow ? 'Flow 帮助' : status || kind === 'doubao_cli' ? '安装与更新说明' : '前往官网下载与安装'} ↗
          </button>
        </div>
        {flow ? <p>画布生成会在内置 Flow 新建项目，上传提示词和参考图，按所选参数生成并回传结果。提交会使用当前账号额度，遇到登录或验证请在内置窗口完成。</p> : <p>终端登录命令 <code>{login}</code></p>}
      </section>
      {kind !== 'flow' && kind !== 'doubao_cli' && kind !== 'dreamina_canvas' && <CliUpdates kind={kind} updates={updates} />}
    </div>
  )
}
