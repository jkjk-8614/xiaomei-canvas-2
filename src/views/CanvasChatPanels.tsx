import { useEffect, useId, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { createPortal } from 'react-dom'
import {
  IconCheck,
  IconChevronLeft,
  IconChevronRight,
  IconGear,
  IconPalette,
  IconSparkle,
  IconX,
} from '../components/NavIcons'
import { useWorkbench } from '../store'
import { NodeImage } from './CanvasNodeTools'
import { fileName } from './canvasNodePorts'
import { moveReferenceImage } from './canvasReferenceImages'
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

const TEMP_PRESETS: { label: string; value: number | undefined }[] = [
  { label: '默认', value: undefined },
  { label: '严谨 0.2', value: 0.2 },
  { label: '均衡 0.7', value: 0.7 },
  { label: '创意 1.2', value: 1.2 },
]

const MAX_TOKEN_PRESETS: { label: string; value: number | undefined }[] = [
  { label: '默认', value: undefined },
  { label: '1024', value: 1024 },
  { label: '2048', value: 2048 },
  { label: '4096', value: 4096 },
  { label: '8192', value: 8192 },
]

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
  const hasCustom = multiTurn || temperature !== undefined || maxTokens !== undefined
  const resetDefaults = () =>
    onChange({
      multiTurn: false,
      maxContextTurns: DEFAULT_CHAT_CONTEXT_TURNS,
      temperature: undefined,
      maxTokens: undefined,
    })

  return (
    <>
      <button
        type="button"
        className={`chat-icon-btn nodrag${hasCustom ? ' is-configured' : ''}`}
        popoverTarget={popoverId}
        aria-label="对话参数设置"
        title="对话参数设置（多轮 / 温度 / 输出上限）"
      >
        <IconGear size={13} />
        {hasCustom && <i className="chat-config-dot" aria-hidden="true" />}
      </button>
      <div
        id={popoverId}
        popover="auto"
        className="chat-params-popover nodrag nopan nowheel"
        aria-label="智能对话参数设置"
      >
        <div className="chat-params-head">
          <strong>对话参数</strong>
          {hasCustom && (
            <button type="button" className="chat-inline-link" onClick={resetDefaults}>
              恢复默认
            </button>
          )}
        </div>

        <div className="chat-param-group">
          <span className="chat-param-label">对话模式</span>
          <div className="mode-toggle chat-param-seg">
            <button
              type="button"
              className={!multiTurn ? 'active' : ''}
              aria-pressed={!multiTurn}
              onClick={() => onChange({ multiTurn: false })}
            >
              单次运行
            </button>
            <button
              type="button"
              className={multiTurn ? 'active' : ''}
              aria-pressed={multiTurn}
              onClick={() => onChange({ multiTurn: true })}
            >
              多轮对话
            </button>
          </div>
          <small className="chat-param-hint">
            {multiTurn ? '自动携带最近历史轮次连续追问，可在卡片内清空。' : '每次运行仅基于当前元提示词、要求与参考图独立输出。'}
          </small>
        </div>

        {multiTurn && (
          <label className="chat-param-group">
            <div className="chat-param-row">
              <span className="chat-param-label">携带历史轮数</span>
              <span className="chat-param-value">{maxContextTurns} 轮</span>
            </div>
            <input
              type="range"
              min={1}
              max={20}
              step={1}
              value={maxContextTurns}
              onChange={(e) => onChange({ maxContextTurns: Number(e.target.value) })}
            />
          </label>
        )}

        <div className="chat-param-group">
          <div className="chat-param-row">
            <span className="chat-param-label">温度 (Temperature)</span>
            <span className="chat-param-value">{temperature === undefined ? '模型默认' : temperature.toFixed(2)}</span>
          </div>
          <div className="chat-param-chips">
            {TEMP_PRESETS.map((preset) => {
              const active = temperature === preset.value
              return (
                <button
                  key={preset.label}
                  type="button"
                  className={active ? 'active' : ''}
                  aria-pressed={active}
                  onClick={() => onChange({ temperature: preset.value })}
                >
                  {preset.label}
                </button>
              )
            })}
          </div>
          <input
            type="range"
            aria-label="自定义温度"
            min={0}
            max={2}
            step={0.05}
            value={temperature ?? 0.7}
            onChange={(e) => onChange({ temperature: Number(e.target.value) })}
          />
        </div>

        <div className="chat-param-group">
          <div className="chat-param-row">
            <span className="chat-param-label">最大输出 (Max Tokens)</span>
            <span className="chat-param-value">{maxTokens === undefined ? '默认' : maxTokens}</span>
          </div>
          <div className="chat-param-chips">
            {MAX_TOKEN_PRESETS.map((preset) => {
              const active = maxTokens === preset.value
              return (
                <button
                  key={preset.label}
                  type="button"
                  className={active ? 'active' : ''}
                  aria-pressed={active}
                  onClick={() => onChange({ maxTokens: preset.value })}
                >
                  {preset.label}
                </button>
              )
            })}
          </div>
        </div>
      </div>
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
