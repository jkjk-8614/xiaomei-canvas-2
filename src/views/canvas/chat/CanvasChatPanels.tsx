import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react'
import { createPortal } from 'react-dom'
import {
  IconCheck,
  IconChevronLeft,
  IconChevronRight,
  IconPalette,
  IconSliders,
  IconSparkle,
  IconX,
} from '../../../components/NavIcons'
import { useDialogLightDismiss } from '../../../components/dialogLightDismiss'
import { useWorkbench } from '../../../store'
import { NodeImage } from '../graph/CanvasNodeTools'
import { fileName } from '../graph/canvasNodePorts'
import { moveReferenceImage } from '../paint/canvasReferenceImages'
import {
  DEFAULT_CHAT_CONTEXT_TURNS,
  formatChatElapsed,
  type ChatConversationTurn,
} from './canvasChatUtils'

async function copyTextSafe(text: string): Promise<boolean> {
  if (!text) return false
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    try {
      const area = document.createElement('textarea')
      area.value = text
      area.style.position = 'fixed'
      area.style.opacity = '0'
      document.body.appendChild(area)
      area.select()
      const ok = document.execCommand('copy')
      document.body.removeChild(area)
      return ok
    } catch {
      return false
    }
  }
}

function useModalDialogControl(open: boolean, onClose: () => void) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (open) {
      if (!dialog.open) dialog.showModal()
    } else if (dialog.open) {
      dialog.close()
    }
  }, [open])

  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    const handleClose = () => onClose()
    dialog.addEventListener('close', handleClose)

    // Fallback for browsers without native <dialog closedby="any"> support
    const supportsClosedBy = typeof HTMLDialogElement !== 'undefined' && 'closedBy' in HTMLDialogElement.prototype
    const handleBackdropClick = (event: MouseEvent) => {
      if (event.target !== dialog) return
      const rect = dialog.getBoundingClientRect()
      const inside =
        rect.top <= event.clientY &&
        event.clientY <= rect.top + rect.height &&
        rect.left <= event.clientX &&
        event.clientX <= rect.left + rect.width
      if (!inside) dialog.close()
    }
    if (!supportsClosedBy) {
      dialog.addEventListener('click', handleBackdropClick)
    }
    return () => {
      dialog.removeEventListener('close', handleClose)
      if (!supportsClosedBy) {
        dialog.removeEventListener('click', handleBackdropClick)
      }
    }
  }, [onClose])

  return ref
}

const STYLE_PRESETS: {
  id: string
  label: string
  value: number | undefined
  hint: string
}[] = [
  { id: 'auto', label: '自动', value: undefined, hint: '跟随所选模型的默认回答风格' },
  { id: 'precise', label: '严谨', value: 0.2, hint: '更准确稳妥，适合提取信息、翻译和按规则改写' },
  { id: 'balanced', label: '均衡', value: 0.7, hint: '自然流畅，适合日常写作与常规问答' },
  { id: 'creative', label: '创意', value: 1.2, hint: '更有发散感，适合头脑风暴和写文案' },
]

const LENGTH_PRESETS: {
  id: string
  label: string
  value: number | undefined
  hint: string
}[] = [
  { id: 'auto', label: '自动', value: undefined, hint: '不限制篇幅，由模型自行决定长短' },
  { id: 'short', label: '简短', value: 1024, hint: '精简扼要，约 500–800 字' },
  { id: 'medium', label: '适中', value: 2048, hint: '常规篇幅，约 1000–1600 字' },
  { id: 'detailed', label: '详细', value: 4096, hint: '完整展开，约 2000–3200 字' },
  { id: 'long', label: '超长', value: 8192, hint: '长文输出，约 4000–6500 字' },
]

function matchStylePreset(temperature: number | undefined) {
  if (temperature === undefined) return STYLE_PRESETS[0]
  return STYLE_PRESETS.find((item) => item.value !== undefined && Math.abs(item.value - temperature) < 0.001)
}

function matchLengthPreset(maxTokens: number | undefined) {
  if (maxTokens === undefined) return LENGTH_PRESETS[0]
  return LENGTH_PRESETS.find((item) => item.value === maxTokens)
}

function summarizeChatSettings(
  multiTurn: boolean,
  maxContextTurns: number,
  temperature?: number,
  maxTokens?: number,
): string {
  const parts: string[] = []
  if (multiTurn) parts.push(`连续对话（${maxContextTurns}轮）`)
  if (temperature !== undefined) {
    const preset = matchStylePreset(temperature)
    parts.push(preset ? `${preset.label}风格` : `创意度 ${temperature.toFixed(2)}`)
  }
  if (maxTokens !== undefined) {
    const preset = matchLengthPreset(maxTokens)
    parts.push(preset ? `${preset.label}回复` : `上限 ${maxTokens} tokens`)
  }
  return parts.length ? `对话设置：${parts.join(' · ')}` : '对话设置（当前为默认）'
}

export function ChatParamsPopover({
  multiTurn,
  maxContextTurns,
  temperature,
  maxTokens,
  onChange,
}: {
  multiTurn: boolean
  maxContextTurns: number
  temperature?: number
  maxTokens?: number
  onChange: (patch: {
    multiTurn?: boolean
    maxContextTurns?: number
    temperature?: number
    maxTokens?: number
  }) => void
}) {
  const popoverId = useId()
  const titleId = useId()
  const multiTurnId = useId()
  const tempSliderId = useId()
  const maxTokensInputId = useId()
  const triggerRef = useRef<HTMLButtonElement>(null)
  const popoverRef = useRef<HTMLDialogElement>(null)
  const [isOpen, setIsOpen] = useState(false)
  const [tokenDraft, setTokenDraft] = useState<string | null>(null)
  const lightDismiss = useDialogLightDismiss()

  useEffect(() => {
    const el = popoverRef.current
    if (!el) return
    const handleToggle = (event: Event) => {
      const next = (event as ToggleEvent).newState === 'open'
      setIsOpen(next)
    }
    const handleClose = () => setIsOpen(false)
    el.addEventListener('toggle', handleToggle)
    el.addEventListener('close', handleClose)
    return () => {
      el.removeEventListener('toggle', handleToggle)
      el.removeEventListener('close', handleClose)
    }
  }, [])

  const hasCustom = multiTurn || temperature !== undefined || maxTokens !== undefined
  const activeStyle = matchStylePreset(temperature)
  const activeLength = matchLengthPreset(maxTokens)
  const hasCustomNumeric =
    (temperature !== undefined && !activeStyle) || (maxTokens !== undefined && !activeLength)
  const [advancedPreference, setAdvancedPreference] = useState<boolean | null>(null)
  const advancedOpen = advancedPreference ?? hasCustomNumeric
  const displayedTokenValue = tokenDraft ?? (maxTokens === undefined ? '' : String(maxTokens))

  const styleHint = activeStyle
    ? activeStyle.hint
    : `已使用自定义创意度（Temperature ${temperature!.toFixed(2)}）`
  const lengthHint = activeLength
    ? activeLength.hint
    : `已限制最大输出为 ${maxTokens} tokens`

  const advancedSummary =
    temperature === undefined && maxTokens === undefined
      ? '默认'
      : [
          temperature !== undefined ? `T ${temperature.toFixed(2)}` : null,
          maxTokens !== undefined ? `${maxTokens} tok` : null,
        ]
          .filter(Boolean)
          .join(' · ')

  const closePopover = () => {
    const el = popoverRef.current
    if (el) {
      if (el.open) {
        el.close()
      } else if (typeof el.hidePopover === 'function' && el.matches(':popover-open')) {
        el.hidePopover()
      }
    }
    setIsOpen(false)
    triggerRef.current?.focus({ preventScroll: true })
  }

  const resetDefaults = () => {
    onChange({
      multiTurn: false,
      maxContextTurns: DEFAULT_CHAT_CONTEXT_TURNS,
      temperature: undefined,
      maxTokens: undefined,
    })
  }

  const stepContextTurns = (delta: number) => {
    const next = Math.max(1, Math.min(20, maxContextTurns + delta))
    if (next !== maxContextTurns) onChange({ maxContextTurns: next })
  }

  const commitTokenDraft = () => {
    if (tokenDraft === null) return
    const trimmed = tokenDraft.trim()
    setTokenDraft(null)
    if (!trimmed) {
      if (maxTokens !== undefined) onChange({ maxTokens: undefined })
      return
    }
    const parsed = Number(trimmed)
    if (!Number.isFinite(parsed) || parsed <= 0) return
    const clamped = Math.round(Math.max(64, Math.min(65536, parsed)))
    if (clamped !== maxTokens) onChange({ maxTokens: clamped })
  }

  const sliderValue = temperature ?? 0.7
  const summaryTitle = summarizeChatSettings(multiTurn, maxContextTurns, temperature, maxTokens)

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={`chat-icon-btn nodrag${hasCustom ? ' is-configured' : ''}${isOpen ? ' is-open' : ''}`}
        popoverTarget={popoverId}
        aria-expanded={isOpen}
        aria-haspopup="dialog"
        aria-label="对话设置"
        title={summaryTitle}
        onClick={() => {
          const panel = popoverRef.current
          if (!panel || typeof panel.showPopover === 'function') return
          if (panel.open) {
            panel.close()
            setIsOpen(false)
          } else {
            panel.showModal()
            setIsOpen(true)
          }
        }}
      >
        <IconSliders size={14} />
        {hasCustom && <i className="chat-config-dot" aria-hidden="true" />}
      </button>
      <dialog
        ref={popoverRef}
        id={popoverId}
        popover="auto"
        {...({ closedby: 'any' } as Record<string, unknown>)}
        {...lightDismiss}
        aria-labelledby={titleId}
        className="chat-params-popover nodrag nopan nowheel"
        onKeyDown={(event) => event.stopPropagation()}
      >
        <header className="chat-params-head">
          <strong id={titleId}>对话设置</strong>
          <div className="chat-params-head-actions">
            {hasCustom && (
              <button type="button" className="chat-inline-link" onClick={resetDefaults}>
                恢复默认
              </button>
            )}
            <button
              type="button"
              className="chat-params-close"
              aria-label="关闭对话设置"
              onClick={closePopover}
            >
              <IconX size={13} />
            </button>
          </div>
        </header>

        <div className="chat-params-body">
          <div className="chat-param-card">
            <label htmlFor={multiTurnId} className="chat-param-switch-row">
              <span className="chat-param-switch-copy">
                <span className="chat-param-label">连续对话</span>
                <small className="chat-param-hint">
                  {multiTurn ? '记住上文，方便接着追问' : '每次重新开始，不带上次内容'}
                </small>
              </span>
              <input
                id={multiTurnId}
                type="checkbox"
                role="switch"
                {...({ switch: '' } as Record<string, unknown>)}
                className="chat-param-switch"
                checked={multiTurn}
                onChange={(e) => onChange({ multiTurn: e.target.checked })}
              />
            </label>

            {multiTurn && (
              <div className="chat-param-turns-row">
                <span className="chat-param-sub-label">记住最近</span>
                <div className="chat-param-stepper" role="group" aria-label="记住历史轮数">
                  <button
                    type="button"
                    aria-label="减少记住轮数"
                    disabled={maxContextTurns <= 1}
                    onClick={() => stepContextTurns(-1)}
                  >
                    −
                  </button>
                  <span className="chat-param-stepper-val">{maxContextTurns} 轮</span>
                  <button
                    type="button"
                    aria-label="增加记住轮数"
                    disabled={maxContextTurns >= 20}
                    onClick={() => stepContextTurns(1)}
                  >
                    +
                  </button>
                </div>
              </div>
            )}
          </div>

          <section className="chat-param-section" aria-label="回答风格">
            <div className="chat-param-row">
              <span className="chat-param-label">回答风格</span>
              {temperature !== undefined && !activeStyle && (
                <span className="chat-param-badge">自定义 · {temperature.toFixed(2)}</span>
              )}
            </div>
            <div className="chat-param-track" role="group" aria-label="选择回答风格">
              {STYLE_PRESETS.map((preset) => {
                const active = activeStyle?.id === preset.id
                return (
                  <button
                    key={preset.id}
                    type="button"
                    className={active ? 'is-active' : ''}
                    aria-pressed={active}
                    onClick={() => onChange({ temperature: preset.value })}
                  >
                    {preset.label}
                  </button>
                )
              })}
            </div>
            <p className="chat-param-hint">{styleHint}</p>
          </section>

          <section className="chat-param-section" aria-label="回复长度">
            <div className="chat-param-row">
              <span className="chat-param-label">回复长度</span>
              {maxTokens !== undefined && !activeLength && (
                <span className="chat-param-badge">自定义 · {maxTokens}</span>
              )}
            </div>
            <div className="chat-param-track is-five" role="group" aria-label="选择回复长度">
              {LENGTH_PRESETS.map((preset) => {
                const active = activeLength?.id === preset.id
                return (
                  <button
                    key={preset.id}
                    type="button"
                    className={active ? 'is-active' : ''}
                    aria-pressed={active}
                    onClick={() => onChange({ maxTokens: preset.value })}
                  >
                    {preset.label}
                  </button>
                )
              })}
            </div>
            <p className="chat-param-hint">{lengthHint}</p>
          </section>

          <details
            className="chat-param-advanced"
            open={advancedOpen}
            onToggle={(e) => setAdvancedPreference(e.currentTarget.open)}
          >
            <summary className="chat-param-advanced-summary">
              <span>高级数值</span>
              <span className="chat-param-advanced-meta">{advancedSummary}</span>
            </summary>
            <div className="chat-param-advanced-body">
              <div className="chat-param-field">
                <div className="chat-param-row">
                  <label htmlFor={tempSliderId} className="chat-param-sub-label">
                    随机度 (Temperature)
                  </label>
                  <span className="chat-param-value">
                    {temperature === undefined ? '模型默认' : temperature.toFixed(2)}
                  </span>
                </div>
                <input
                  id={tempSliderId}
                  type="range"
                  className={`chat-param-slider${temperature === undefined ? ' is-unset' : ''}`}
                  min={0}
                  max={2}
                  step={0.05}
                  value={sliderValue}
                  aria-valuetext={temperature === undefined ? '模型默认' : `${temperature.toFixed(2)}`}
                  style={
                    {
                      '--attr-min': 0,
                      '--attr-max': 2,
                      '--control-value': sliderValue,
                    } as CSSProperties
                  }
                  onChange={(e) => onChange({ temperature: Number(e.target.value) })}
                />
                <div className="chat-param-scale" aria-hidden="true">
                  <span>0.0 严谨</span>
                  <span>1.0</span>
                  <span>2.0 发散</span>
                </div>
              </div>

              <div className="chat-param-field is-inline">
                <label htmlFor={maxTokensInputId} className="chat-param-sub-label">
                  输出上限 (Tokens)
                </label>
                <input
                  id={maxTokensInputId}
                  type="number"
                  className="chat-param-num-input"
                  min={64}
                  max={65536}
                  step={256}
                  placeholder="不限制"
                  value={displayedTokenValue}
                  onFocus={() => setTokenDraft(maxTokens === undefined ? '' : String(maxTokens))}
                  onChange={(e) => setTokenDraft(e.target.value)}
                  onBlur={commitTokenDraft}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.currentTarget.blur()
                    }
                  }}
                />
              </div>
            </div>
          </details>
        </div>
      </dialog>
    </>
  )
}

function ReferenceImagePreviewDialog({
  images,
  index,
  variant,
  onIndexChange,
  onClose,
}: {
  images: string[]
  index: number
  variant: 'chat' | 'paint'
  onIndexChange: (next: number) => void
  onClose: () => void
}) {
  const path = images[index]
  const open = !!path
  const canNavigate = variant === 'chat' && images.length > 1
  const dialogRef = useModalDialogControl(open, onClose)
  const titleId = useId()
  const [failedPath, setFailedPath] = useState<string>()
  const preview = useWorkbench((state) => (path ? state.canvasPreviewCache[path] : undefined))
  const fallback = useWorkbench((state) => (path ? state.imageCache[path] : undefined))
  const ensureImageUrl = useWorkbench((state) => state.ensureImageUrl)
  const url = fallback ?? preview?.url

  useEffect(() => {
    if (!path) return
    let active = true
    void ensureImageUrl(path).then(() => {
      if (active && !useWorkbench.getState().imageCache[path]) setFailedPath(path)
    })
    return () => { active = false }
  }, [path, ensureImageUrl])

  if (!path) return null

  return createPortal(
    <dialog
      ref={dialogRef}
      {...({ closedby: 'any' } as Record<string, unknown>)}
      aria-labelledby={titleId}
      className={`chat-modal-dialog chat-image-lightbox${variant === 'paint' ? ' canvas-paint-reference-lightbox' : ''}`}
      onKeyDown={event => {
        // The portal still bubbles to the React Flow node that opened it.
        event.stopPropagation()
        if (!canNavigate || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return
        event.preventDefault()
        const step = event.key === 'ArrowLeft' ? -1 : 1
        onIndexChange((index + step + images.length) % images.length)
      }}
    >
      <div className="chat-modal-head">
        <div className="chat-modal-title-group">
          <span className="chat-modal-badge">图{index + 1}</span>
          <strong id={titleId} title={path}>{fileName(path)}</strong>
          <span className="chat-modal-meta">{index + 1} / {images.length}</span>
        </div>
        <button type="button" className="chat-icon-btn" aria-label="关闭参考图预览" onClick={() => dialogRef.current?.close()}>
          <IconX size={15} />
        </button>
      </div>
      <div className="chat-lightbox-stage">
        {canNavigate && (
          <button
            type="button"
            className="chat-lightbox-nav prev"
            aria-label="上一张参考图"
            onClick={() => onIndexChange((index - 1 + images.length) % images.length)}
          >
            <IconChevronLeft size={18} />
          </button>
        )}
        {url ? (
          <img src={url} alt={`图${index + 1} ${fileName(path)}`} draggable={false} />
        ) : (
          <span className="muted">{failedPath === path ? '无法打开图片' : '正在加载图片…'}</span>
        )}
        {canNavigate && (
          <button
            type="button"
            className="chat-lightbox-nav next"
            aria-label="下一张参考图"
            onClick={() => onIndexChange((index + 1) % images.length)}
          >
            <IconChevronRight size={18} />
          </button>
        )}
      </div>
    </dialog>,
    document.body,
  )
}

type ReferenceDrag = {
  path: string
  pointerId: number
  startX: number
  startY: number
  active: boolean
}

const CANVAS_NODE_KEYS = ['Enter', ' ', 'Escape', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']

function ReferenceHoverPreview({ path, anchor }: { path: string; anchor: HTMLElement }) {
  const preview = useWorkbench(state => state.canvasPreviewCache[path])
  if (!preview) return null

  const rect = anchor.getBoundingClientRect()
  const margin = 8
  const gap = 12
  const availableAbove = rect.top - gap - margin
  const availableBelow = window.innerHeight - rect.bottom - gap - margin
  const limit = Math.min(370, window.innerWidth - 2 * margin, Math.max(availableAbove, availableBelow))
  if (limit <= 0) return null
  const aspect = preview.width && preview.height ? preview.width / preview.height : 1
  const width = Math.min(limit, limit * aspect)
  const height = Math.min(limit, limit / aspect)
  const left = Math.min(window.innerWidth - width - margin, Math.max(margin, (rect.left + rect.right - width) / 2))
  const top = availableAbove >= height ? rect.top - height - gap : rect.bottom + gap

  return createPortal(
    <img className="canvas-reference-hover-preview" src={preview.url} alt="" aria-hidden="true" draggable={false}
      style={{ left, top, width, height }} />,
    document.body,
  )
}

export function CanvasReferenceStrip({
  images,
  variant = 'chat',
  onReorder,
  onRemove,
}: {
  images: string[]
  variant?: 'chat' | 'paint'
  onReorder?: (nextOrder: string[]) => void
  onRemove?: (path: string) => void
}) {
  const [previewPath, setPreviewPath] = useState<string>()
  const [hovered, setHovered] = useState<{ path: string; anchor: HTMLElement }>()
  const [dragState, setDragState] = useState<{ path: string; target?: number; x: number; y: number }>()
  const [announcement, setAnnouncement] = useState('')
  const stripRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<ReferenceDrag>(null)
  const suppressClick = useRef(false)
  const restoreFocus = useRef<HTMLButtonElement>(null)
  const hoverTimer = useRef<number>(undefined)
  const canReorder = !!onReorder && images.length > 1
  const previewIndex = previewPath === undefined ? -1 : images.indexOf(previewPath)

  useEffect(() => () => window.clearTimeout(hoverTimer.current), [])
  useLayoutEffect(() => {
    restoreFocus.current?.focus({ preventScroll: true })
    restoreFocus.current = null
  }, [images])

  function hideHover() {
    window.clearTimeout(hoverTimer.current)
    setHovered(undefined)
  }

  function showHover(event: ReactPointerEvent<HTMLDivElement>, path: string) {
    if (variant !== 'paint' || event.pointerType === 'touch' || dragRef.current || previewIndex >= 0) return
    const anchor = event.currentTarget
    hoverTimer.current = window.setTimeout(() => setHovered({ path, anchor }), 180)
  }

  function targetAt(x: number, y: number): number | undefined {
    const hit = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-reference-index]')
    if (hit && stripRef.current?.contains(hit)) return Number(hit.dataset.referenceIndex)
  }

  function reorder(from: number, to: number) {
    if (!onReorder || from < 0 || to < 0 || to >= images.length || from === to) return
    onReorder(moveReferenceImage(images, from, to))
    setAnnouncement(`${fileName(images[from])}已移至图${to + 1}`)
  }

  function startDrag(event: ReactPointerEvent<HTMLButtonElement>, path: string) {
    if (!event.isPrimary || event.button !== 0) return
    event.stopPropagation()
    suppressClick.current = false
    if (!canReorder || dragRef.current) return
    dragRef.current = { path, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, active: false }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  function moveDrag(event: ReactPointerEvent<HTMLButtonElement>) {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    if (!drag.active && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 5) return
    if (!drag.active) {
      drag.active = true
      suppressClick.current = true
      hideHover()
    }
    setDragState({
      path: drag.path,
      target: targetAt(event.clientX, event.clientY),
      x: Math.max(8, Math.min(window.innerWidth - 64, event.clientX - 28)),
      y: Math.max(8, Math.min(window.innerHeight - 64, event.clientY - 28)),
    })
  }

  function finishDrag(event: ReactPointerEvent<HTMLButtonElement>, drop: boolean) {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    dragRef.current = null
    setDragState(undefined)
    if (!drag.active || !drop) return
    const target = targetAt(event.clientX, event.clientY)
    if (target !== undefined) reorder(images.indexOf(drag.path), target)
  }

  return (
    <>
      <div ref={stripRef} className={`canvas-reference-strip canvas-reference-strip--${variant} nodrag`}
        role="group" aria-label="参考图" onKeyDown={event => {
          if (CANVAS_NODE_KEYS.includes(event.key)) event.stopPropagation()
        }}>
        {images.map((path, index) => {
          const source = dragState?.path === path
          const target = dragState?.target === index && !source
          const label = `图${index + 1}`
          return (
            <div key={path} data-reference-index={index}
              className={`canvas-reference-thumb${source ? ' is-dragging' : ''}${target ? ' is-drop-target' : ''}`}
              onPointerEnter={event => showHover(event, path)} onPointerLeave={hideHover}>
              <button type="button" className={`canvas-reference-open${canReorder ? ' is-sortable' : ''}`}
                aria-label={`预览${label} ${fileName(path)}`}
                aria-haspopup="dialog"
                aria-keyshortcuts={canReorder ? 'Alt+ArrowLeft Alt+ArrowRight' : undefined}
                onPointerDown={event => startDrag(event, path)} onPointerMove={moveDrag}
                onPointerUp={event => finishDrag(event, true)}
                onPointerCancel={event => finishDrag(event, false)}
                onLostPointerCapture={event => finishDrag(event, false)}
                onKeyDown={event => {
                  if (event.key === 'Escape' && (dragRef.current || hovered)) {
                    const drag = dragRef.current
                    if (drag && event.currentTarget.hasPointerCapture(drag.pointerId)) {
                      event.currentTarget.releasePointerCapture(drag.pointerId)
                    }
                    dragRef.current = null
                    setDragState(undefined)
                    hideHover()
                    return
                  }
                  if (!canReorder || !event.altKey || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return
                  event.preventDefault()
                  const to = index + (event.key === 'ArrowLeft' ? -1 : 1)
                  if (to < 0 || to >= images.length) return
                  hideHover()
                  restoreFocus.current = event.currentTarget
                  reorder(index, to)
                }}
                onClick={event => {
                  event.stopPropagation()
                  if (suppressClick.current && event.detail !== 0) return
                  hideHover()
                  setPreviewPath(path)
                }}>
                <NodeImage path={path} label="" />
                <span className="chat-ref-badge" aria-hidden="true">{label}</span>
              </button>
              {onRemove && (
                <button type="button" className="canvas-reference-remove"
                  aria-label={`移除${label}`} title={`移除${label}`} onClick={event => {
                    event.stopPropagation()
                    hideHover()
                    onRemove(path)
                  }}>×</button>
              )}
            </div>
          )
        })}
        <span className="canvas-reference-announcement" role="status">{announcement}</span>
      </div>
      {hovered && previewIndex < 0 && !dragState && images.includes(hovered.path) &&
        <ReferenceHoverPreview path={hovered.path} anchor={hovered.anchor} />}
      {dragState && createPortal(
        <div className="chat-ref-drag-ghost" style={{ left: dragState.x, top: dragState.y }} aria-hidden="true">
          <NodeImage path={dragState.path} label="" />
          <span className="chat-ref-badge">图{images.indexOf(dragState.path) + 1}</span>
        </div>,
        document.body,
      )}
      <ReferenceImagePreviewDialog images={images} index={previewIndex} variant={variant}
        onIndexChange={index => setPreviewPath(images[index])} onClose={() => setPreviewPath(undefined)} />
    </>
  )
}

export function ChatReasoningDisclosure({
  reasoning,
  thinkingActive,
}: {
  reasoning: string
  thinkingActive: boolean
}) {
  const [copied, setCopied] = useState(false)
  if (!reasoning.trim() && !thinkingActive) return null

  const handleCopy = async (event: React.MouseEvent) => {
    event.preventDefault()
    event.stopPropagation()
    if (await copyTextSafe(reasoning)) {
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1400)
    }
  }

  return (
    <details className={`chat-disclosure chat-reasoning-disclosure nodrag nowheel${thinkingActive ? ' is-thinking' : ''}`}>
      <summary className="chat-disclosure-summary">
        <span className="chat-disclosure-label">
          <IconSparkle size={12} />
          {thinkingActive ? `思考中… · ${reasoning.length} 字` : `思考过程 · ${reasoning.length} 字`}
        </span>
        {reasoning.trim() && (
          <button
            type="button"
            className="chat-disclosure-action"
            onClick={handleCopy}
            title="复制思考过程"
          >
            {copied ? '已复制' : '复制'}
          </button>
        )}
      </summary>
      <div className="chat-disclosure-body chat-reasoning-body">
        {reasoning.trim() || '正在推理分析中…'}
      </div>
    </details>
  )
}

export function ChatHistoryDisclosure({
  turns,
  onClear,
  onReusePrompt,
}: {
  turns: ChatConversationTurn[]
  onClear: () => void
  onReusePrompt: (prompt: string) => void
}) {
  const [copiedId, setCopiedId] = useState<string | null>(null)
  if (!turns.length) return null

  const copyTurn = async (turn: ChatConversationTurn) => {
    if (await copyTextSafe(turn.reply)) {
      setCopiedId(turn.id)
      window.setTimeout(() => setCopiedId((curr) => (curr === turn.id ? null : curr)), 1400)
    }
  }

  return (
    <details className="chat-disclosure chat-history-disclosure nodrag nowheel">
      <summary className="chat-disclosure-summary">
        <span className="chat-disclosure-label">对话历史 · {turns.length} 轮</span>
        <button
          type="button"
          className="chat-disclosure-action danger"
          onClick={(e) => {
            e.preventDefault()
            e.stopPropagation()
            onClear()
          }}
          title="清空多轮对话历史"
        >
          清空历史
        </button>
      </summary>
      <div className="chat-disclosure-body chat-history-list">
        {turns.map((turn, idx) => (
          <div key={turn.id} className="chat-history-turn">
            <div className="chat-history-meta">
              <span>第 {idx + 1} 轮 · {turn.model} · {formatChatElapsed(turn.seconds)}</span>
              <div className="chat-history-actions">
                <button type="button" onClick={() => onReusePrompt(turn.userPrompt)}>填回要求</button>
                <button type="button" onClick={() => void copyTurn(turn)}>
                  {copiedId === turn.id ? '已复制' : '复制回复'}
                </button>
              </div>
            </div>
            <div className="chat-history-bubble user">
              <strong>问：</strong>
              <span>{turn.userPrompt}</span>
            </div>
            <div className="chat-history-bubble assistant">
              <strong>答：</strong>
              <span>{turn.reply}</span>
            </div>
          </div>
        ))}
      </div>
    </details>
  )
}

export function ChatOutputToolbar({
  outputText,
  reasoning,
  running,
  onClear,
  onSpawnPaint,
}: {
  outputText: string
  reasoning: string
  running: boolean
  onClear: () => void
  onSpawnPaint?: () => void
}) {
  const [copied, setCopied] = useState(false)
  const hasOutput = Boolean(outputText.trim())
  const hasAny = Boolean(outputText || reasoning)

  const handleCopy = async () => {
    if (await copyTextSafe(outputText)) {
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    }
  }

  return (
    <div className="chat-output-actions nodrag">
      {running && outputText.length > 0 && (
        <span className="chat-stream-count">{outputText.length} 字</span>
      )}
      <button
        type="button"
        className={`chat-mini-action${copied ? ' is-success' : ''}`}
        disabled={!hasOutput}
        title="复制输出全文"
        aria-label="复制输出全文"
        onClick={() => void handleCopy()}
      >
        {copied ? <><IconCheck size={11} /> 已复制</> : '复制'}
      </button>
      <button
        type="button"
        className="chat-mini-action"
        disabled={!hasAny || running}
        title="清空输出内容与思考过程"
        aria-label="清空输出内容"
        onClick={onClear}
      >
        清空
      </button>
      {onSpawnPaint && (
        <button
          type="button"
          className="chat-mini-action accent"
          disabled={!hasOutput}
          title="用此输出一键创建并连接下游绘画节点"
          aria-label="生成下游绘画节点"
          onClick={onSpawnPaint}
        >
          <IconPalette size={11} /> 生图
        </button>
      )}
    </div>
  )
}
