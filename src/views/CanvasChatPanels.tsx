import { useEffect, useId, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react'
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
import {
  DEFAULT_CHAT_CONTEXT_TURNS,
  formatChatElapsed,
  reorderChatImages,
  type ChatConversationTurn,
} from './canvasChatUtils'

function fileBaseName(path: string) {
  return path.split(/[\\/]/).pop() || path
}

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

function ChatImagePreviewDialog({
  images,
  index,
  onIndexChange,
  onClose,
}: {
  images: string[]
  index: number | null
  onIndexChange: (next: number) => void
  onClose: () => void
}) {
  const open = index !== null && images.length > 0 && index >= 0 && index < images.length
  const dialogRef = useModalDialogControl(open, onClose)
  const titleId = useId()
  const path = open ? images[index] : undefined
  const preview = useWorkbench((state) => (path ? state.canvasPreviewCache[path] : undefined))
  const fallback = useWorkbench((state) => (path ? state.imageCache[path] : undefined))
  const ensureImageUrl = useWorkbench((state) => state.ensureImageUrl)
  const url = fallback ?? preview?.url

  useEffect(() => {
    if (open && path) void ensureImageUrl(path)
  }, [open, path, ensureImageUrl])

  useEffect(() => {
    if (!open || index === null) return
    const onKey = (event: KeyboardEvent) => {
      if (images.length <= 1) return
      if (event.key === 'ArrowLeft') {
        event.preventDefault()
        onIndexChange((index - 1 + images.length) % images.length)
      } else if (event.key === 'ArrowRight') {
        event.preventDefault()
        onIndexChange((index + 1) % images.length)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, index, images.length, onIndexChange])

  if (!open || index === null || !path) return null

  return createPortal(
    <dialog
      ref={dialogRef}
      {...({ closedby: 'any' } as Record<string, unknown>)}
      aria-labelledby={titleId}
      className="chat-modal-dialog chat-image-lightbox"
    >
      <div className="chat-modal-head">
        <div className="chat-modal-title-group">
          <span className="chat-modal-badge">图{index + 1}</span>
          <strong id={titleId} title={path}>{fileBaseName(path)}</strong>
          <span className="chat-modal-meta">{index + 1} / {images.length}</span>
        </div>
        <button type="button" className="chat-icon-btn" aria-label="关闭参考图预览" onClick={onClose}>
          <IconX size={15} />
        </button>
      </div>
      <div className="chat-lightbox-stage">
        {images.length > 1 && (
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
          <img src={url} alt={`图${index + 1} ${fileBaseName(path)}`} draggable={false} />
        ) : (
          <span className="muted">正在加载图片…</span>
        )}
        {images.length > 1 && (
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

export function ChatRefStrip({
  images,
  onReorder,
  onRemove,
}: {
  images: string[]
  onReorder: (nextOrder: string[]) => void
  onRemove: (path: string) => void
}) {
  const [previewIndex, setPreviewIndex] = useState<number | null>(null)
  const [dragState, setDragState] = useState<{
    fromIndex: number
    overIndex: number
    x: number
    y: number
    path: string
  } | null>(null)
  const suppressClickRef = useRef(false)
  const stripRef = useRef<HTMLDivElement>(null)

  const handleThumbPointerDown = (event: ReactPointerEvent<HTMLDivElement>, index: number, path: string) => {
    if (event.button !== 0) return
    if ((event.target as HTMLElement).closest('button')) return
    event.stopPropagation()
    const startX = event.clientX
    const startY = event.clientY
    let activated = false
    let latestOver = index

    const onMove = (moveEvent: PointerEvent) => {
      const dx = moveEvent.clientX - startX
      const dy = moveEvent.clientY - startY
      if (!activated && Math.hypot(dx, dy) < 5) return
      activated = true
      suppressClickRef.current = true
      const hit = document
        .elementsFromPoint(moveEvent.clientX, moveEvent.clientY)
        .find((el) => el instanceof HTMLElement && el.dataset.chatRefIndex !== undefined && stripRef.current?.contains(el)) as
        | HTMLElement
        | undefined
      if (hit?.dataset.chatRefIndex !== undefined) {
        const parsed = Number(hit.dataset.chatRefIndex)
        if (Number.isInteger(parsed)) latestOver = parsed
      }
      setDragState({
        fromIndex: index,
        overIndex: latestOver,
        x: Math.max(8, Math.min(window.innerWidth - 68, moveEvent.clientX - 28)),
        y: Math.max(8, Math.min(window.innerHeight - 68, moveEvent.clientY - 28)),
        path,
      })
    }

    const onEnd = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onEnd)
      window.removeEventListener('pointercancel', onEnd)
      setDragState(null)
      if (activated) {
        if (latestOver !== index) {
          onReorder(reorderChatImages(images, index, latestOver))
        }
        window.setTimeout(() => {
          suppressClickRef.current = false
        }, 0)
      }
    }

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onEnd)
    window.addEventListener('pointercancel', onEnd)
  }

  return (
    <>
      <div
        ref={stripRef}
        className="chat-ref-strip nodrag"
        aria-label={`参考图序列（共 ${images.length} 张，拖动可调整图序，单击预览）`}
      >
        {images.map((path, idx) => {
          const isSource = dragState?.fromIndex === idx
          const isDropTarget = dragState !== null && dragState.overIndex === idx && dragState.fromIndex !== idx
          return (
            <div
              key={path}
              data-chat-ref-index={idx}
              className={`chat-ref-thumb${isSource ? ' is-dragging' : ''}${isDropTarget ? ' is-drop-target' : ''}`}
              title={`图${idx + 1}：${fileBaseName(path)}（单击查看大图，拖动调整顺序）`}
              onPointerDown={(e) => handleThumbPointerDown(e, idx, path)}
              onClick={(e) => {
                if ((e.target as HTMLElement).closest('button')) return
                if (suppressClickRef.current) {
                  suppressClickRef.current = false
                  return
                }
                setPreviewIndex(idx)
              }}
            >
              <NodeImage path={path} label={`图${idx + 1}`} />
              <span className="chat-ref-badge" aria-hidden="true">图{idx + 1}</span>
              <button
                type="button"
                className="chat-ref-remove nodrag"
                aria-label={`移除图${idx + 1}`}
                title={`移除图${idx + 1}`}
                onClick={(e) => {
                  e.stopPropagation()
                  onRemove(path)
                }}
              >
                ×
              </button>
            </div>
          )
        })}
      </div>

      {dragState &&
        createPortal(
          <div
            className="chat-ref-drag-ghost"
            style={{ left: dragState.x, top: dragState.y } as CSSProperties}
            aria-hidden="true"
          >
            <NodeImage path={dragState.path} label={`图${dragState.fromIndex + 1}`} />
            <span className="chat-ref-badge">图{dragState.fromIndex + 1}</span>
          </div>,
          document.body,
        )}

      <ChatImagePreviewDialog
        images={images}
        index={previewIndex}
        onIndexChange={setPreviewIndex}
        onClose={() => setPreviewIndex(null)}
      />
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
