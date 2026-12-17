import { useCallback, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { IconImage, IconImageTool } from '../components/NavIcons'
import { closeDialogOrPopover, dismissOnMouseLeave, useDialogLightDismiss } from '../components/dialogLightDismiss'
import { imageModelsForProvider, isNonImageModelForProvider, supportsNanoBanana3Output } from '../providerCapabilities'
import type { ImageOutputFormat, Provider } from '../types'
import { DoubaoControls, type DoubaoImage } from './DoubaoControls'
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
    const estimated = kind === 'model' ? 320 : panel.scrollHeight
    const preferAbove = above >= estimated || above >= below
    panel.style.maxHeight = `${Math.max(above, below)}px`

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
        {button}
        {showChevron && <span className="paint-control-chevron" aria-hidden="true" />}
      </button>
      <dialog
        ref={pane}
        id={id}
        popover="auto"
        closedby="any"
        {...lightDismiss}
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
  doubaoActive,
  doubao,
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
  doubao?: ReactNode
  doubaoActive?: boolean
}) {
  const [browseId, setBrowseId] = useState<string | null | undefined>(doubaoActive ? null : activeProvider?.id)
  const browsingDoubao = !!doubao && (browseId === null || !providers.length)
  const provider = providers.find((item) => item.id === browseId) ?? activeProvider
  const active = provider?.id === activeProvider?.id

  const baseModels = provider
    ? (modelsFor ? modelsFor(provider) : imageModelsForProvider(provider))
    : []
  const keepCurrent = Boolean(
    active && model && (modelsFor || (provider && !isNonImageModelForProvider(provider, model))),
  )
  const models = [...new Set([...baseModels, ...(keepCurrent ? [model] : [])])]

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
              title={item.transport === 'flow' ? 'Flow' : item.name}
              aria-pressed={!browsingDoubao && provider?.id === item.id}
              onClick={() => setBrowseId(item.id)}
            >
              <span>{item.transport === 'flow' ? 'Flow' : item.name}</span>
            </button>
          ))}
          {doubao && <button type="button" aria-pressed={browsingDoubao}
            onClick={() => setBrowseId(null)}><span>豆包</span></button>}
        </div>
      </div>
      {browsingDoubao ? doubao : <div className="paint-model-column">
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
      </div>}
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
  const label = doubao?.value?.model || model || activeProvider?.name || (doubao ? '选择生图平台' : '未设置生图平台')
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
  const summary = nanoFlow ? `${resolved.ratio} · ${resolved.resolution} · 思考${levels[thinking]}`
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
        {!caps.isFlow && <div className="paint-params-section">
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
