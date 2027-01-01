import { useCallback, useEffect, useRef, useState } from 'react'
import { api, type WebPlatform, type WebSite } from '../../api'
import { WebProviders } from '../providers/WebProviders'
import { useWorkbench } from '../../store'
import { yanzuChannel } from '../../yanzu'
import { type CliTransport } from '../../types'
import {
  DEFAULT_WEB_PLATFORMS, presets, personalVideoPreset, LOCAL_CLI_ORDER, cliMeta, type PresetItem,
  type LocalCliTransport,
} from './providerPresets'
import { normalizedAddress, type ProviderFormHandle } from './providerFormTypes'
import { useCliUpdates } from './useCliUpdates'
import { CliSettings } from './CliSettings'
import { SettingsIcon } from './SettingsIcon'
import { BrandIcon } from './BrandIcon'
import { ProviderForm } from './ProviderForm'
import './SettingsView.css'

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

export function SettingsView() {
  const { providers, createProvider, refreshProviders, registerSettingsGuard } = useWorkbench()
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
  const confirmLeave = useCallback(() => !formRef.current?.hasUnsavedChanges ||
    window.confirm('有未保存的更改。放弃更改并离开当前配置？'), [])
  useEffect(() => registerSettingsGuard(confirmLeave), [registerSettingsGuard, confirmLeave])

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
    if (!providerDeleted && !confirmLeave()) return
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
