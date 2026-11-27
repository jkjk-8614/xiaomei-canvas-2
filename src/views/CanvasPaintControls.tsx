import { useCallback, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { IconImage, IconImageTool } from '../components/NavIcons'
import { closeDialogOrPopover } from '../components/dialogLightDismiss'
import type { Provider } from '../types'
import {
  QUALITY_OPTIONS,
  buildPaintParamPatch,
  formatPaintParamSummary,
  formatResolutionSubLabel,
  paintCapabilities,
  resolvePaintParams,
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
  title?: string
  children: ReactNode
}) {
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const pane = useRef<HTMLDialogElement>(null)
  const [open, setOpen] = useState(false)

  const position = useCallback(() => {
    const anchor = trigger.current
    const panel = pane.current
    if (!anchor || !panel || panel.open) return
    const rect = anchor.getBoundingClientRect()
    const { clientWidth, clientHeight } = document.documentElement
    const above = Math.max(0, rect.top - 16)
    const below = Math.max(0, clientHeight - rect.bottom - 16)
    const estimated = kind === 'model' ? 320 : panel.scrollHeight
    const preferAbove = above >= estimated || above >= below
    panel.style.maxHeight = `${Math.max(above, below)}px`

    const panelW = panel.offsetWidth
    let idealLeft = rect.left
    if (kind === 'model') {
      idealLeft = rect.left - 84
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
    if (!open || !anchor || !panel || panel.open) return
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
        {button}
        {showChevron && <span className="paint-control-chevron" aria-hidden="true" />}
      </button>
      <dialog
        ref={pane}
        id={id}
        popover="auto"
        aria-labelledby={`${id}-title`}
        className={`paint-popover paint-${kind}-popover nodrag nopan nowheel${panelClassName ? ` ${panelClassName}` : ''}`}
        onBeforeToggle={(event) => setOpen(event.newState === 'open')}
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

export function CanvasModelChoices({
  providers,
  activeProvider,
  model,
  onSelect,
  modelsFor,
  platformLabel = 'API 平台',
  modelLabel = '生图模型',
}: {
  providers: Provider[]
  activeProvider?: Provider
  model: string
  onSelect: (providerId: string, model: string) => void
  modelsFor?: (provider: Provider) => string[]
  platformLabel?: string
  modelLabel?: string
}) {
  const [browseId, setBrowseId] = useState(activeProvider?.id)
  const provider = providers.find((item) => item.id === browseId) ?? activeProvider
  const active = provider?.id === activeProvider?.id

  const providerImageModels = (provider?.models ?? []).filter(
    (name) => provider?.modelKinds?.[name] === 'image',
  )
  const baseModels = provider && modelsFor ? modelsFor(provider)
    : providerImageModels.length > 0 ? providerImageModels : (provider?.models ?? [])
  const models = [...new Set([...baseModels, ...(active && model ? [model] : [])])]

  const list = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const container = list.current
    const selected = container?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')
    if (container && selected) {
      container.scrollTop = Math.max(0, selected.offsetTop + selected.offsetHeight - container.clientHeight)
    }
  }, [provider?.id])

  return (
    <div className="paint-model-columns">
      <div className="paint-model-column">
        <span className="paint-model-label">{platformLabel}</span>
        <div className="paint-model-list" role="group" aria-label={platformLabel}>
          {providers.map((item) => (
            <button
              key={item.id}
              type="button"
              title={item.name}
              aria-pressed={provider?.id === item.id}
              onClick={() => setBrowseId(item.id)}
            >
              <span>{item.name}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="paint-model-column">
        <span className="paint-model-label">
          {modelLabel}{models.length > 0 && <span>{models.length}</span>}
        </span>
        <div className="paint-model-list" ref={list} key={provider?.id} role="group" aria-label={modelLabel}>
          {provider &&
            models.map((name) => (
              <button
                key={name}
                type="button"
                title={name}
                aria-pressed={active && name === model}
                onClick={(event) => {
                  onSelect(provider.id, name)
                  closeDialogOrPopover(event.currentTarget)
                }}
              >
                <span>{name}</span>
              </button>
            ))}
          {provider && !modelsFor && !provider.models.length && (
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
                placeholder="输入模型名"
                defaultValue={active ? model : ''}
                required
              />
              <button type="submit">使用</button>
            </form>
          )}
        </div>
      </div>
    </div>
  )
}

export function CanvasPaintModel({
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
}) {
  const label = model || activeProvider?.name || '未设置生图平台'
  return (
    <PaintPopover
      label={buttonLabel}
      className="paint-model-trigger composer-pill-select"
      kind="model"
      disabled={disabled || !providers.length}
      button={
        <>
          <IconImageTool tool="generate" size={14} />
          <span title={label}>{label}</span>
        </>
      }
    >
      <CanvasModelChoices
        providers={providers}
        activeProvider={activeProvider}
        model={model}
        onSelect={onSelect}
      />
    </PaintPopover>
  )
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

export function CanvasPaintParameters({
  fields,
  activeProvider,
  modelName,
  inputSize,
  onPatch,
}: {
  fields: PaintParamFields
  activeProvider?: Provider
  modelName: string
  inputSize?: PaintInputSize
  onPatch: (patch: Record<string, unknown>) => void
}) {
  const caps = paintCapabilities(activeProvider, modelName)
  const resolved = resolvePaintParams(fields, activeProvider, modelName, inputSize)
  const summary = formatPaintParamSummary(resolved, caps.supportsQuality, inputSize)

  const resolutionItems: { value: PaintResolution; label: string; sub?: string }[] = [
    ...(caps.supportsAutoResolution ? [{ value: 'auto' as const, label: '自动' }] : []),
    { value: '1K', label: '1K', sub: formatResolutionSubLabel('1K', resolved.ratio, resolved.ratioW, resolved.ratioH, inputSize) },
    { value: '2K', label: '2K', sub: formatResolutionSubLabel('2K', resolved.ratio, resolved.ratioW, resolved.ratioH, inputSize) },
    { value: '4K', label: '4K', sub: formatResolutionSubLabel('4K', resolved.ratio, resolved.ratioW, resolved.ratioH, inputSize) },
    { value: 'custom', label: '自定义尺寸' },
  ]

  function apply(next: Partial<typeof resolved>) {
    onPatch(buildPaintParamPatch(next, resolved, inputSize))
  }

  return (
    <PaintPopover
      label={`生成参数：${summary}`}
      title="生成参数"
      kind="parameters"
      className="composer-parameter-btn"
      button={
        <>
          <IconImageTool tool="settings" size={13} />
          <span className="paint-param-prefix">参数</span>
          <strong className="paint-param-value">{summary}</strong>
        </>
      }
    >
      <div className="paint-params-body">
        <div className="paint-params-section">
          <div className="paint-params-heading">
            <span>分辨率</span>
          </div>
          <div className="paint-segment-track" role="group" aria-label="分辨率">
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
        </div>

        {resolved.resolution === 'custom' ? (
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
            <div className="paint-ratio-grid" role="group" aria-label="画面比例">
              {caps.ratios.map((option) => (
                <button
                  key={option.key}
                  type="button"
                  className="paint-ratio-tile"
                  aria-pressed={resolved.ratio === option.key}
                  onClick={() => apply({ ratio: option.key })}
                >
                  <RatioTileGlyph option={option} />
                  <span>{option.label}</span>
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
        )}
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
