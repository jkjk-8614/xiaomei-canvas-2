import type { KeyboardEvent, ReactNode, RefObject } from 'react'
import { buildCollapsedPromptPreview, isLongCanvasPrompt } from './canvasPromptCollapse'

export function CanvasPromptEditor({
  textareaRef,
  ariaLabel,
  placeholder,
  value,
  expanded,
  forceExpanded = false,
  onExpand,
  onCollapse,
  onChange,
  onSubmit,
  actions,
}: {
  textareaRef: RefObject<HTMLTextAreaElement | null>
  ariaLabel: string
  placeholder: string
  value: string
  expanded: boolean
  forceExpanded?: boolean
  onExpand: () => void
  onCollapse: () => void
  onChange: (next: string) => void
  onSubmit?: () => void
  actions?: ReactNode
}) {
  const longPrompt = isLongCanvasPrompt(value)
  const showCollapsed = longPrompt && !expanded && !forceExpanded
  const preview = showCollapsed ? buildCollapsedPromptPreview(value) : null

  function expandAndFocus() {
    onExpand()
    window.requestAnimationFrame(() => {
      const el = textareaRef.current
      if (!el) return
      el.focus()
      el.setSelectionRange(0, 0)
      el.scrollTop = 0
    })
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && onSubmit) {
      event.preventDefault()
      onSubmit()
      return
    }
    if (event.key === 'Escape' && longPrompt && !forceExpanded) {
      if (event.nativeEvent.isComposing || event.keyCode === 229) return
      event.stopPropagation()
      event.currentTarget.blur()
      onCollapse()
    }
  }

  if (showCollapsed && preview) {
    return (
      <div className="composer-textarea-wrap is-collapsed">
        <div
          className="composer-prompt-collapsed"
          onClick={expandAndFocus}
        >
          <div className="composer-prompt-collapsed-head">
            <span className="composer-prompt-collapsed-label">提示词已收起</span>
            <button
              type="button"
              className="composer-prompt-expand-btn"
              aria-expanded={false}
              onClick={event => {
                event.stopPropagation()
                expandAndFocus()
              }}
            >
              展开
            </button>
          </div>
          <div className="composer-prompt-collapsed-body" aria-label={ariaLabel}>
            {preview.lines.map((line, index) => (
              <p key={index} className={line ? undefined : 'is-blank'}>
                {line || '\u00A0'}
              </p>
            ))}
            {preview.truncated && <span className="composer-prompt-collapsed-ellipsis" aria-hidden="true">…</span>}
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="composer-textarea-wrap">
      <div className="composer-textarea-sizer" data-replicated-value={value}>
        <textarea
          ref={textareaRef}
          aria-label={ariaLabel}
          rows={4}
          value={value}
          onFocus={onExpand}
          onInput={event => {
            const sizer = event.currentTarget.parentElement
            if (sizer) sizer.dataset.replicatedValue = event.currentTarget.value
          }}
          onChange={event => {
            const next = event.target.value
            if (isLongCanvasPrompt(next)) onExpand()
            onChange(next)
          }}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
        />
      </div>
      {actions}
    </div>
  )
}
