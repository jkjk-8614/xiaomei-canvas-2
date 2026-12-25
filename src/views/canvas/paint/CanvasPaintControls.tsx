import { useSettings } from '../../../globalSettings'
import { DoubaoDispatchPicker } from '../../providers/DoubaoDispatchPicker'
import { useCallback, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { IconCheck, IconGlobe, IconImage, IconImageTool, IconSearch, IconX } from '../../../components/NavIcons'
import { closeDialogOrPopover, dismissOnMouseLeave, useDialogLightDismiss } from '../../../components/dialogLightDismiss'
import { api } from '../../../api'
import { useWorkbench } from '../../../store'
import {
  PROVIDER_CHANNEL_META,
  groupProvidersByChannel,
  imageModelsForProvider,
  isNonImageModelForProvider,
  modelDisplayName,
  providerChannel,
  providerDisplayName,
  rememberDreaminaCatalog,
  supportsNanoBanana3Output,
  type ProviderChannel,
} from '../../../providerCapabilities'
import type { ImageOutputFormat, Provider } from '../../../types'
import { DoubaoControls, type DoubaoImage } from '../../providers/DoubaoControls'
import {
  QUALITY_OPTIONS,
  buildPaintParamPatch,
  formatPaintParamSummary,
  formatResolutionSubLabel,
  paintCapabilities,
  resolvePaintParams,
  saveCanvasPaintDefaults,
  type PaintInputSize,
  type PaintParamFields,
  type PaintRatioOption,
  type PaintResolution,
} from './canvasPaintParams'

export function PaintPopover({
  label,
  button,
  className,
  panelClassName,
  kind,
  disabled,
  showChevron = true,
  closeOnMouseLeave = false,
  title,
  children,
}: {
  label: string
  button: ReactNode
  className?: string
  panelClassName?: string
  kind: 'model' | 'parameters' | 'count'
  disabled?: boolean
  showChevron?: boolean
  closeOnMouseLeave?: boolean
  title?: string
  children: ReactNode
}) {
  const id = useId()
  const compact = useSettings(p => p.compact) && kind === "parameters"
  const trigger = useRef<HTMLButtonElement>(null)
  const pane = useRef<HTMLDialogElement>(null)
  const [open, setOpen] = useState(false)
  const lightDismiss = useDialogLightDismiss()

  const position = useCallback(() => {
    const anchor = trigger.current
    const panel = pane.current
    if (!anchor || !panel) return
    // showModal 回退时 open 为真。按实际布局判断，避免开合期间用零尺寸覆盖坐标。
    const panelW = panel.offsetWidth
    if (!panelW) return
    const rect = anchor.getBoundingClientRect()
    const { clientWidth, clientHeight } = document.documentElement
    const above = Math.max(0, rect.top - 16)
    const below = Math.max(0, clientHeight - rect.bottom - 16)
    const estimated = kind === 'model' ? 436 : panel.scrollHeight
    const preferAbove = above >= estimated || above >= below
    panel.style.maxHeight = `${Math.max(above, below)}px`
    panel.dataset.placement = preferAbove ? 'top' : 'bottom'

    let idealLeft = rect.left
    if (kind === 'model') {
      idealLeft = rect.left - 48
    } else if (kind === 'parameters' || kind === 'count') {
      idealLeft = rect.left + rect.width / 2 - panelW / 2
    }
    const left = Math.max(8, Math.min(idealLeft, clientWidth - panelW - 8))
    panel.style.left = `${left}px`
    panel.style.top = `${Math.max(8, preferAbove ? rect.top - panel.offsetHeight - 8 : rect.bottom + 8)}px`
  }, [kind])

  useLayoutEffect(() => {
    if (open) position()
  })

  useLayoutEffect(() => {
    const anchor = trigger.current
    const panel = pane.current
    if (!open || !anchor || !panel) return
    const observer = new ResizeObserver(position)
    observer.observe(anchor)
    observer.observe(panel)
    window.addEventListener('resize', position)
    window.addEventListener('scroll', position, true)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', position)
      window.removeEventListener('scroll', position, true)
    }
  }, [open, position])

  useLayoutEffect(() => {
    const anchor = trigger.current
    const panel = pane.current
    if (!open || !closeOnMouseLeave || !anchor || !panel) return
    return dismissOnMouseLeave(anchor, panel)
  }, [open, closeOnMouseLeave])

  const heading = title ?? (kind === 'model' ? '生图模型' : kind === 'count' ? '生成数量' : '生成参数')

  return (
    <>
      <button
        ref={trigger}
        type="button"
        className={className}
        aria-label={label}
        title={label}
        popoverTarget={id}
        aria-expanded={open}
        aria-haspopup="dialog"
        disabled={disabled}
        onClick={() => {
          const panel = pane.current
          if (!panel || typeof panel.showPopover === 'function') return
          panel.showModal()
          setOpen(true)
        }}
      >
        {compact ? "…" : button}
        {!compact && showChevron && <span className="paint-control-chevron" aria-hidden="true" />}
      </button>
      <dialog
        ref={pane}
        id={id}
        popover="auto"
        closedby="any"
        {...lightDismiss}
        aria-labelledby={`${id}-title`}
        className={`paint-popover paint-${kind}-popover nodrag nopan nowheel${panelClassName ? ` ${panelClassName}` : ''}`}
        onBeforeToggle={(event) => {
          const opening = event.newState === 'open'
          setOpen(opening)
          if (opening) window.requestAnimationFrame(position)
        }}
        onClose={() => setOpen(false)}
        onKeyDown={(event) => event.stopPropagation()}
      >
        <header className={kind === 'model' ? '' : 'is-clean'}>
          {kind === 'model' && <IconImageTool tool="generate" size={13} />}
          <strong id={`${id}-title`}>{heading}</strong>
          {kind !== 'count' && (
            <button
              type="button"
              className={`paint-popover-close${kind === 'parameters' ? ' is-always' : ''}`}
              aria-label={kind === 'parameters' ? '关闭参数面板' : '关闭'}
              onClick={(event) => closeDialogOrPopover(event.currentTarget)}
            >
              ×
            </button>
          )}
        </header>
        {open && children}
      </dialog>
    </>
  )
}

function DreaminaImageSetup({ provider }: { provider: Provider }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function enableImages() {
    setBusy(true)
    setError('')
    try {
      const images = (await api.discoverProviderModels(provider.id)).filter(row => row.kind === 'image')
      if (!images.length) throw new Error('没有可用的图片模型，请检查即梦画布 CLI 登录状态。')
      const state = useWorkbench.getState()
      const current = state.providers.find(item => item.id === provider.id)
      if (!current || current.transport !== 'dreamina_canvas' || current.models.length) return
      rememberDreaminaCatalog(images)
      const saved = await state.updateProvider(current.id, {
        name: current.name, baseUrl: current.baseUrl,
        models: images.map(row => row.id),
        modelKinds: Object.fromEntries(images.map(row => [row.id, row.kind])),
      })
      if (!saved) setError('保存失败，请重试。')
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="paint-model-setup">
      <small role={error ? 'alert' : undefined}>{error || '尚未启用模型。也可以在 API 设置中单独勾选。'}</small>
      <button type="button" className="paint-model-setup-btn" disabled={busy} onClick={() => void enableImages()}>
        <span>{busy ? '正在拉取…' : '拉取并启用全部图片模型'}</span>
      </button>
    </div>
  )
}

type ChannelFilter = 'all' | ProviderChannel

interface ChannelSection {
  channel: ProviderChannel
  label: string
  shortLabel: string
  providers: Provider[]
  includeDoubao: boolean
  count: number
}

function ProviderChannelIcon({ channel, size = 13 }: { channel: ProviderChannel; size?: number }) {
  if (channel === 'cli') {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="3" y="4.5" width="18" height="15" rx="3" />
        <path d="m8 9.5 3 2.5-3 2.5" />
        <path d="M13 14.5h3.5" />
      </svg>
    )
  }
  if (channel === 'web') {
    return <IconGlobe size={size} />
  }
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6.5 19h11a4 4 0 0 0 .8-7.92A5.5 5.5 0 0 0 7.7 9.6 3.75 3.75 0 0 0 6.5 19Z" />
    </svg>
  )
}

function scrollSelectedIntoView(container: HTMLDivElement | null, selector: string) {
  if (!container) return
  const target = container.querySelector<HTMLElement>(selector)
  if (!target) return
  const containerRect = container.getBoundingClientRect()
  const targetRect = target.getBoundingClientRect()
  const relativeTop = targetRect.top - containerRect.top + container.scrollTop
  const relativeBottom = relativeTop + targetRect.height
  if (relativeTop < container.scrollTop) {
    container.scrollTop = Math.max(0, relativeTop - 6)
  } else if (relativeBottom > container.scrollTop + container.clientHeight) {
    container.scrollTop = Math.max(0, relativeBottom - container.clientHeight + 6)
  }
}

export function CanvasModelChoices({
  doubaoActive,
  doubao,
  providers,
  activeProvider,
  model,
  onSelect,
  modelsFor,
  modelMeta,
  providerBadge,
  selectionDisabled,
  platformLabel = '生图平台',
  modelLabel = '生图模型',
}: {
  providers: Provider[]
  activeProvider?: Provider
  model: string
  onSelect: (providerId: string, model: string) => void
  modelsFor?: (provider: Provider) => string[]
  modelMeta?: (provider: Provider, model: string) => string | undefined
  providerBadge?: (provider: Provider) => string | undefined
  selectionDisabled?: boolean
  platformLabel?: string
  modelLabel?: string
  doubao?: ReactNode
  doubaoActive?: boolean
}) {
  const baseId = useId()
  const [browseId, setBrowseId] = useState<string | null | undefined>(doubaoActive ? null : activeProvider?.id)
  const [channelFilter, setChannelFilter] = useState<ChannelFilter>('all')
  const [query, setQuery] = useState('')

  const baseGroups = groupProvidersByChannel(providers)
  const sections: ChannelSection[] = baseGroups.map((group) => ({
    ...group,
    includeDoubao: Boolean(doubao && group.channel === 'web'),
    count: group.providers.length + (doubao && group.channel === 'web' ? 1 : 0),
  }))
  if (doubao && !sections.some((section) => section.channel === 'web')) {
    sections.push({
      channel: 'web',
      label: PROVIDER_CHANNEL_META.web.label,
      shortLabel: PROVIDER_CHANNEL_META.web.shortLabel,
      providers: [],
      includeDoubao: true,
      count: 1,
    })
  }

  const orderedProviders = sections.flatMap((section) => section.providers)
  const hasMultipleChannels = sections.length >= 2
  const effectiveFilter: ChannelFilter =
    channelFilter === 'all' || sections.some((section) => section.channel === channelFilter)
      ? channelFilter
      : 'all'
  const visibleSections =
    effectiveFilter === 'all'
      ? sections
      : sections.filter((section) => section.channel === effectiveFilter)
  const totalPlatforms = sections.reduce((sum, section) => sum + section.count, 0)
  const activeChannel: ProviderChannel | undefined = doubaoActive
    ? 'web'
    : activeProvider
      ? providerChannel(activeProvider.transport)
      : undefined

  const browsingDoubao = Boolean(doubao && (browseId === null || !orderedProviders.length))
  const provider =
    orderedProviders.find((item) => item.id === browseId) ?? activeProvider ?? orderedProviders[0]
  const active = Boolean(!browsingDoubao && provider?.id && provider.id === activeProvider?.id)
  const currentChannel: ProviderChannel | undefined = browsingDoubao
    ? 'web'
    : provider
      ? providerChannel(provider.transport)
      : undefined

  const baseModels = provider
    ? (modelsFor ? modelsFor(provider) : imageModelsForProvider(provider))
    : []
  const keepCurrent = Boolean(
    active && model && (modelsFor || (provider && !isNonImageModelForProvider(provider, model))),
  )
  const models = [...new Set([...baseModels, ...(keepCurrent ? [model] : [])])]
  const showSearch = !browsingDoubao && models.length >= 8
  const normalizedQuery = showSearch ? query.trim().toLowerCase() : ''
  const filteredModels = normalizedQuery && provider
    ? models.filter((name) => {
      const display = modelDisplayName(provider.transport, name).toLowerCase()
      return display.includes(normalizedQuery) || name.toLowerCase().includes(normalizedQuery)
    })
    : models

  const platformList = useRef<HTMLDivElement>(null)
  const modelList = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    scrollSelectedIntoView(platformList.current, '[aria-pressed="true"]')
  }, [effectiveFilter])

  useLayoutEffect(() => {
    scrollSelectedIntoView(modelList.current, '[aria-pressed="true"]')
  }, [provider?.id])

  function handleSelectFilter(nextFilter: ChannelFilter) {
    setChannelFilter(nextFilter)
    if (nextFilter === 'all') return
    const targetSection = sections.find((section) => section.channel === nextFilter)
    if (!targetSection) return
    const currentMatches = browsingDoubao
      ? targetSection.includeDoubao
      : Boolean(provider && targetSection.providers.some((item) => item.id === provider.id))
    if (!currentMatches) {
      setQuery('')
      if (targetSection.providers.length > 0) {
        setBrowseId(targetSection.providers[0].id)
      } else if (targetSection.includeDoubao) {
        setBrowseId(null)
      }
    }
  }

  function handleBrowseProvider(nextId: string | null) {
    if (nextId !== browseId) setQuery('')
    setBrowseId(nextId)
  }

  const showGroupHeadings = hasMultipleChannels && effectiveFilter === 'all'
  const leftHeading =
    effectiveFilter === 'all'
      ? platformLabel
      : PROVIDER_CHANNEL_META[effectiveFilter].label
  const rightHeading = provider ? providerDisplayName(provider) : modelLabel
  const rightCountText = normalizedQuery
    ? `${filteredModels.length}/${models.length}`
    : models.length > 0
      ? String(models.length)
      : ''

  return (
    <div className="paint-model-picker">
      {hasMultipleChannels && (
        <div className="paint-channel-bar" role="group" aria-label="按平台类型筛选">
          <button
            type="button"
            className="paint-channel-tab"
            aria-pressed={effectiveFilter === 'all'}
            onClick={() => handleSelectFilter('all')}
          >
            <span>全部</span>
            <small>{totalPlatforms}</small>
          </button>
          {sections.map((section) => {
            const hasCurrent = activeChannel === section.channel
            return (
              <button
                key={section.channel}
                type="button"
                className="paint-channel-tab"
                data-channel={section.channel}
                aria-pressed={effectiveFilter === section.channel}
                onClick={() => handleSelectFilter(section.channel)}
              >
                <ProviderChannelIcon channel={section.channel} size={12} />
                <span>{section.shortLabel}</span>
                <small>{section.count}</small>
                {hasCurrent && effectiveFilter !== 'all' && effectiveFilter !== section.channel && (
                  <i className="paint-channel-current-dot" aria-hidden="true" title="当前使用中的平台在此分类" />
                )}
              </button>
            )
          })}
        </div>
      )}
      <div className="paint-model-columns">
        <div className="paint-model-column paint-platform-column">
          {!showGroupHeadings && (
            <span className="paint-model-label">
              <span>{leftHeading}</span>
              {effectiveFilter !== 'all' && (
                <span className="paint-model-count">
                  {visibleSections.reduce((sum, s) => sum + s.count, 0)}
                </span>
              )}
            </span>
          )}
          <div className="paint-model-list paint-platform-list" ref={platformList} role="group" aria-label={platformLabel}>
            {visibleSections.map((section) => {
              const headingId = `${baseId}-group-${section.channel}`
              return (
                <section
                  key={section.channel}
                  className={`paint-model-group${showGroupHeadings ? ' is-titled' : ''}`}
                  data-channel={section.channel}
                  aria-labelledby={showGroupHeadings ? headingId : undefined}
                >
                  {showGroupHeadings && (
                    <div id={headingId} className="paint-model-group-head">
                      <ProviderChannelIcon channel={section.channel} size={11} />
                      <span>{section.label}</span>
                      <small>{section.count}</small>
                    </div>
                  )}
                  {section.providers.map((item) => {
                    const display = providerDisplayName(item)
                    const isBrowsing = !browsingDoubao && provider?.id === item.id
                    const isCurrent = !doubaoActive && activeProvider?.id === item.id
                    const badge = providerBadge?.(item)
                    return (
                      <button
                        key={item.id}
                        type="button"
                        className="paint-platform-item"
                        title={isCurrent ? `${display}（当前使用中）` : badge ? `${display}（${badge}）` : display}
                        aria-pressed={isBrowsing}
                        data-current={isCurrent ? 'true' : undefined}
                        onClick={() => handleBrowseProvider(item.id)}
                      >
                        <span className="paint-platform-icon" data-channel={section.channel}>
                          <ProviderChannelIcon channel={section.channel} size={13} />
                        </span>
                        <span className="paint-platform-name">{display}</span>
                        {badge && <span className="paint-platform-warn">{badge}</span>}
                        {isCurrent && <i className="paint-current-dot" aria-hidden="true" />}
                      </button>
                    )
                  })}
                  {section.includeDoubao && (
                    <button
                      type="button"
                      className="paint-platform-item"
                      title={doubaoActive ? '豆包（当前使用中）' : '豆包'}
                      aria-pressed={browsingDoubao}
                      data-current={doubaoActive ? 'true' : undefined}
                      onClick={() => handleBrowseProvider(null)}
                    >
                      <span className="paint-platform-icon" data-channel="web">
                        <ProviderChannelIcon channel="web" size={13} />
                      </span>
                      <span className="paint-platform-name">豆包</span>
                      {doubaoActive && <i className="paint-current-dot" aria-hidden="true" />}
                    </button>
                  )}
                </section>
              )
            })}
          </div>
        </div>
        {browsingDoubao ? doubao : (
          <div className="paint-model-column paint-choices-column">
            <span className="paint-model-label paint-choices-header">
              <span className="paint-choices-title">
                <span className="paint-choices-provider" title={rightHeading}>{rightHeading}</span>
                {currentChannel && (
                  <span className="paint-channel-badge" data-channel={currentChannel}>
                    {PROVIDER_CHANNEL_META[currentChannel].shortLabel}
                  </span>
                )}
              </span>
              {rightCountText && <span className="paint-model-count">{rightCountText}</span>}
            </span>
            {showSearch && (
              <div className="paint-model-search">
                <IconSearch size={13} />
                <input
                  type="search"
                  value={query}
                  aria-label={`筛选${rightHeading}模型`}
                  placeholder="搜索模型…"
                  onChange={(event) => setQuery(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Escape' && query) {
                      event.preventDefault()
                      event.stopPropagation()
                      setQuery('')
                    }
                  }}
                />
                {query && (
                  <button
                    type="button"
                    className="paint-model-search-clear"
                    aria-label="清空搜索"
                    onClick={() => setQuery('')}
                  >
                    <IconX size={11} />
                  </button>
                )}
              </div>
            )}
            <div className="paint-model-list paint-choices-list" ref={modelList} key={provider?.id} role="group" aria-label={modelLabel}>
              {provider &&
                filteredModels.map((name) => {
                  const isSelected = active && name === model
                  const display = modelDisplayName(provider.transport, name)
                  const meta = modelMeta?.(provider, name)
                  return (
                    <button
                      key={name}
                      type="button"
                      className={`paint-model-item${meta ? ' has-meta' : ''}`}
                      title={display === name ? (meta ? `${name} · ${meta}` : name) : `${display} (${name})`}
                      aria-pressed={isSelected}
                      disabled={selectionDisabled}
                      onClick={(event) => {
                        onSelect(provider.id, name)
                        closeDialogOrPopover(event.currentTarget)
                      }}
                    >
                      <span className="paint-model-item-main">
                        <span className="paint-model-item-name">{display}</span>
                        {meta && <small className="paint-model-item-meta">{meta}</small>}
                      </span>
                      {isSelected && (
                        <span className="paint-model-check" aria-hidden="true">
                          <IconCheck size={13} />
                        </span>
                      )}
                    </button>
                  )
                })}
              {normalizedQuery && filteredModels.length === 0 && (
                <div className="paint-model-empty" role="status">
                  <span>未找到匹配“{query.trim()}”的模型</span>
                  <button type="button" onClick={() => setQuery('')}>清空筛选</button>
                </div>
              )}
              {provider?.transport === 'dreamina_canvas' && !modelsFor && !provider.models.length && (
                <DreaminaImageSetup provider={provider} />
              )}
              {provider && provider.transport !== 'dreamina_canvas' && !modelsFor && !provider.models.length && (
                <form
                  className="paint-custom-model"
                  onSubmit={(event) => {
                    event.preventDefault()
                    const name = new FormData(event.currentTarget).get('model')?.toString().trim()
                    if (!name) return
                    onSelect(provider.id, name)
                    closeDialogOrPopover(event.currentTarget)
                  }}
                >
                  <input
                    name="model"
                    aria-label="自定义生图模型"
                    disabled={selectionDisabled}
                    placeholder="输入模型名"
                    defaultValue={active ? model : ''}
                    required
                  />
                  <button type="submit" disabled={selectionDisabled}>使用</button>
                </form>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

export function CanvasPaintModel({
  doubao,
  providers,
  activeProvider,
  model,
  onSelect,
  disabled,
  buttonLabel = '生图模型与平台',
}: {
  providers: Provider[]
  activeProvider?: Provider
  model: string
  onSelect: (providerId: string, model: string) => void
  disabled?: boolean
  buttonLabel?: string
  doubao?: { prompt: string; pending?: string; value?: DoubaoImage; onSelect?: (choice: DoubaoImage)=>void }
}) {
  const label = doubao?.value?.model || modelDisplayName(activeProvider?.transport, model) || activeProvider?.name || (doubao ? '选择生图平台' : '未设置生图平台')
  return (
    <PaintPopover
      label={buttonLabel}
      className="paint-model-trigger composer-pill-select"
      panelClassName="paint-image-model-popover"
      kind="model"
      disabled={disabled || (!providers.length && !doubao)}
      button={
        <>
          <IconImageTool tool="generate" size={14} />
          <span title={label}>{label}</span>
        </>
      }
    >
      <CanvasModelChoices
        doubao={doubao && <DoubaoControls kind="image" {...doubao} />}
        doubaoActive={!!doubao?.value}
        providers={providers}
        activeProvider={activeProvider}
        model={model}
        onSelect={onSelect}
      />
    </PaintPopover>
  )
}

export function DoubaoParameters({value, onSelect, prompt, pending}: {value: DoubaoImage; onSelect:(choice: DoubaoImage)=>void; prompt:string; pending?:string}) {
  return <PaintPopover label="豆包参数" title="豆包参数" kind="parameters" className="composer-parameter-btn"
    button={<><IconImageTool tool="settings" size={13} />豆包 · {value.ratio}</>}>
    <DoubaoControls kind="image" value={value} onSelect={onSelect} prompt={prompt} pending={pending} />
  </PaintPopover>
}

function RatioTileGlyph({ option }: { option: PaintRatioOption }) {
  if (option.key === 'match_input') {
    return (
      <span className="paint-ratio-glyph" aria-hidden="true">
        <IconImage size={15} />
      </span>
    )
  }
  if (option.key === 'custom') {
    return (
      <span className="paint-ratio-glyph" aria-hidden="true">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
          <path d="M8 4H6a2 2 0 0 0-2 2v2m12-4h2a2 2 0 0 1 2 2v2m0 8v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2" />
          <path d="M12 9v6M9 12h6" />
        </svg>
      </span>
    )
  }
  return (
    <span className="paint-ratio-glyph" aria-hidden="true">
      <i
        className="paint-ratio-box"
        style={{
          width: `${option.boxW ?? 13}px`,
          height: `${option.boxH ?? 13}px`,
        }}
      />
    </span>
  )
}

const IMAGE_OUTPUT_OPTIONS = [
  { value: undefined, label: '默认' },
  { value: 'transparent_png', label: '透明 PNG' },
  { value: 'layered_svg', label: '分层 SVG' },
] as const

export function ImageOutputFormatPicker({ value, onChange }: {
  value?: ImageOutputFormat
  onChange: (format?: ImageOutputFormat) => void
}) {
  const name = useId()
  return (
    <fieldset className="paint-output-field">
      <legend className="paint-params-heading">输出格式</legend>
      <div className="paint-segment-track">
        {IMAGE_OUTPUT_OPTIONS.map(option => {
          const id = `${name}-${option.value ?? 'default'}`
          return (
            <div className="paint-output-option" key={id}>
              <input type="radio" name={name} id={id} value={option.value ?? 'default'}
                checked={value === option.value} onChange={() => onChange(option.value)} />
              <label className="paint-segment-btn" htmlFor={id}>{option.label}</label>
            </div>
          )
        })}
      </div>
    </fieldset>
  )
}

export function CanvasPaintParameters({
  fields,
  activeProvider,
  modelName,
  inputSize,
  allowNativeOptions,
  rememberDefaults,
  onPatch,
}: {
  fields: PaintParamFields
  activeProvider?: Provider
  modelName: string
  inputSize?: PaintInputSize
  allowNativeOptions: boolean
  rememberDefaults: boolean
  onPatch: (patch: Record<string, unknown>) => void
}) {
  const smartEdit = Boolean(fields.smartEdit)
  const caps = paintCapabilities(activeProvider, modelName, allowNativeOptions, smartEdit)
  const resolved = resolvePaintParams(fields, activeProvider, modelName, inputSize, allowNativeOptions)
  const supportsOutput = allowNativeOptions && supportsNanoBanana3Output(activeProvider, modelName)
  const outputFormat = supportsOutput ? fields.outputFormat : undefined
  const outputLabel = IMAGE_OUTPUT_OPTIONS.find(option => outputFormat && option.value === outputFormat)?.label
  const sizeSummary = formatPaintParamSummary(resolved, caps.supportsQuality, inputSize)
  const nanoFlow = caps.isFlow && modelName === 'Nano Banana 3'
  const thinking = fields.flowImage?.thinking ?? 'medium'
  const levels = { low: '低', medium: '中', high: '高' }
  const summary = caps.isDreaminaCanvas ? [resolved.ratio, resolved.canvasResolution].filter(Boolean).join(' · ') : nanoFlow ? `${resolved.ratio} · ${resolved.resolution} · 思考${levels[thinking]}`
    : caps.isFlow ? resolved.ratio : outputLabel ? `${sizeSummary} · ${outputLabel}` : sizeSummary

  const tiers = caps.supports8K ? ['1K', '2K', '4K', '8K'] as const : ['1K', '2K', '4K'] as const
  const resolutionItems: { value: PaintResolution; label: string; sub?: string }[] = [
    ...(caps.supportsAutoResolution ? [{ value: 'auto' as const, label: '自动' }] : []),
    ...tiers.map(tier => ({ value: tier, label: tier, sub: formatResolutionSubLabel(tier, resolved.ratio, resolved.ratioW, resolved.ratioH, inputSize, smartEdit) })),
    ...(smartEdit ? [{ value: 'source' as const, label: '原图尺寸' }] : []),
    { value: 'custom', label: '自定义尺寸' },
  ]

  function apply(next: Partial<typeof resolved>) {
    const patch = buildPaintParamPatch(next, resolved, inputSize, smartEdit)
    onPatch(patch)
    if (rememberDefaults && next.quality === undefined) saveCanvasPaintDefaults(patch)
  }

  return (
    <PaintPopover
      label={`生成参数：${summary}`}
      title="生成参数"
      kind="parameters"
      closeOnMouseLeave
      className="composer-parameter-btn"
      panelClassName={caps.supports8K ? 'has-8k' : undefined}
      button={
        <>
          <IconImageTool tool="settings" size={13} />
          <span className="paint-param-prefix">参数</span>
          <strong className="paint-param-value">{summary}</strong>
        </>
      }
    >
      <div className="paint-params-body">
        {activeProvider?.transport === 'doubao_cli' && (
          <DoubaoDispatchPicker value={fields.doubaoDispatchModel} onChange={doubaoDispatchModel => onPatch({ doubaoDispatchModel })} />
        )}
        {caps.canvasModel && caps.canvasModel.resolutions.length > 0 && (
          <div className="paint-params-section">
            <div className="paint-params-heading">分辨率</div>
            <div className="paint-segment-track" role="group" aria-label="即梦画布分辨率">
              {caps.canvasModel.resolutions.map(value => (
                <button type="button" key={value} className="paint-segment-btn"
                  aria-pressed={value === resolved.canvasResolution}
                  onClick={() => onPatch({dreaminaCanvasResolution: value})}>
                  {value}{caps.canvasModel?.vip.includes(value) && <small>会员</small>}
                </button>
              ))}
            </div>
          </div>
        )}
        {nanoFlow && <>
          <div className="paint-params-section">
            <div className="paint-params-heading">分辨率</div>
            <div className="paint-segment-track" role="group" aria-label="Flow 分辨率">
              {(['1K','2K'] as const).map(resolution => <button type="button" key={resolution}
                className="paint-segment-btn" aria-pressed={resolved.resolution === resolution}
                onClick={() => onPatch({flowImage: {resolution, thinking}})}>{resolution}</button>)}
            </div>
          </div>
          <div className="paint-params-section">
            <div className="paint-params-heading">思考等级</div>
            <div className="paint-segment-track" role="group" aria-label="思考等级">
              {(['low','medium','high'] as const).map(level => <button type="button" key={level}
                className="paint-segment-btn" aria-pressed={thinking === level}
                onClick={() => onPatch({flowImage: {resolution: resolved.resolution, thinking: level}})}>{levels[level]}</button>)}
            </div>
            <small>{{low:'思考较少', medium:'深度适中', high:'深入思考'}[thinking]}</small>
          </div>
        </>}
        {supportsOutput && (
          <ImageOutputFormatPicker value={outputFormat} onChange={format => onPatch({ outputFormat: format })} />
        )}
        {!caps.isFlow && !caps.isDreaminaCanvas && <div className="paint-params-section">
          <div className="paint-params-heading">
            <span>分辨率</span>
          </div>
          <div className={`paint-segment-track${caps.supports8K ? ' has-8k' : ''}`} role="group" aria-label="分辨率">
            {resolutionItems.map((item) => (
              <button
                key={item.value}
                type="button"
                className={`paint-segment-btn${item.sub ? ' has-sub' : ''}`}
                aria-pressed={resolved.resolution === item.value}
                onClick={() => apply({ resolution: item.value })}
              >
                <span className="paint-segment-main">{item.label}</span>
                {item.sub && <small className="paint-segment-sub">{item.sub}</small>}
              </button>
            ))}
          </div>

          {caps.supportsQuality && (
            <div className="paint-segment-track" role="group" aria-label="生成质量">
              {QUALITY_OPTIONS.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  className="paint-segment-btn"
                  aria-pressed={resolved.quality === item.value}
                  onClick={() => apply({ quality: item.value })}
                >
                  {item.label}
                </button>
              ))}
            </div>
          )}
        </div>}

        {resolved.resolution !== 'source' && !(smartEdit && resolved.resolution === 'auto') && (resolved.resolution === 'custom' ? (
          <div className="paint-params-section">
            <div className="paint-params-heading">
              <span>输出尺寸 (px)</span>
              <span className="paint-params-dims">{resolved.customWidth} × {resolved.customHeight}</span>
            </div>
            <div className="paint-dual-inputs">
              <input
                type="number"
                aria-label="输出宽度（像素）"
                min={256}
                max={4096}
                step={64}
                value={resolved.customWidth}
                onChange={(e) => apply({ customWidth: Number(e.target.value) || resolved.customWidth })}
              />
              <span className="paint-dual-sep" aria-hidden="true">×</span>
              <input
                type="number"
                aria-label="输出高度（像素）"
                min={256}
                max={4096}
                step={64}
                value={resolved.customHeight}
                onChange={(e) => apply({ customHeight: Number(e.target.value) || resolved.customHeight })}
              />
            </div>
          </div>
        ) : (
          <div className="paint-params-section">
            <div className="paint-params-heading">
              <span>比例</span>
            </div>
            <div className={caps.isFlow ? 'paint-ratio-grid flow-ratios' : 'paint-ratio-grid'} role="group" aria-label="画面比例">
              {caps.ratios.map((option) => (
                <button
                  key={option.key}
                  type="button"
                  className="paint-ratio-tile"
                  aria-pressed={resolved.ratio === option.key}
                  onClick={() => apply({ ratio: option.key })}
                >
                  <RatioTileGlyph option={option} />
                  <span>{option.label}{option.description && <small>{option.description}</small>}</span>
                </button>
              ))}
            </div>

            {resolved.ratio === 'custom' && (
              <div className="paint-dual-inputs">
                <input
                  type="number"
                  aria-label="比例宽"
                  min={1}
                  max={99}
                  value={resolved.ratioW}
                  onChange={(e) => apply({ ratioW: Number(e.target.value) || 1 })}
                />
                <span className="paint-dual-sep" aria-hidden="true">:</span>
                <input
                  type="number"
                  aria-label="比例高"
                  min={1}
                  max={99}
                  value={resolved.ratioH}
                  onChange={(e) => apply({ ratioH: Number(e.target.value) || 1 })}
                />
              </div>
            )}
          </div>
        ))}
      </div>
    </PaintPopover>
  )
}

export function CanvasPaintCount({
  count,
  max = 8,
  onChange,
}: {
  count: number
  max?: number
  onChange: (next: number) => void
}) {
  const safeCount = Math.max(1, Math.min(max, Math.round(count) || 1))
  const choices = Array.from({ length: max }, (_, idx) => idx + 1)

  return (
    <PaintPopover
      label={`生成数量：${safeCount} 张`}
      title="生成数量"
      kind="count"
      showChevron={false}
      className="composer-count-btn"
      button={
        <>
          <IconImageTool tool="copy" size={13} />
          <span>{safeCount} 张</span>
        </>
      }
    >
      <div className="paint-count-body">
        <div className="paint-count-grid" role="group" aria-label="生成数量">
          {choices.map((n) => (
            <button
              key={n}
              type="button"
              className="paint-count-cell"
              aria-pressed={safeCount === n}
              onClick={(event) => {
                onChange(n)
                closeDialogOrPopover(event.currentTarget)
              }}
            >
              {n}
            </button>
          ))}
        </div>
      </div>
    </PaintPopover>
  )
}
