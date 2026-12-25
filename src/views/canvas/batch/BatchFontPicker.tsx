import { useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { IconCheck, IconChevronDown, IconImageTool } from '../../../components/NavIcons'
import { type LocalFont } from '../../../types'
import { APPROVED_FONTS_KEY, fontCssFamily, readStringList } from './batchFontCatalog'
import { FontDialog } from './FontDialog'
import './BatchFontPicker.css'

export type PickerProps = {
  value?: LocalFont
  sample: string
  language?: string
  disabled: boolean
  onChange: (font?: LocalFont) => void
  children?: ReactNode
}

export function BatchFontPicker({ value, sample, language = '中文', disabled, onChange, children }: PickerProps) {
  const [open, setOpen] = useState(false)
  const [approvedSnapshot, setApprovedSnapshot] = useState<string[]>(() => readStringList(APPROVED_FONTS_KEY))
  const isApproved = Boolean(value && approvedSnapshot.includes(value.family))

  const openPicker = () => {
    setApprovedSnapshot(readStringList(APPROVED_FONTS_KEY))
    setOpen(true)
  }

  return (
    <div className={`batch-font-field${value ? ' is-local-active' : ''}${!children && !value ? ' is-standalone' : ''}`}>
      {value ? (
        <>
          <div className="batch-font-trigger-group">
            <span className="batch-font-trigger-label">
              本地排版字体
              {isApproved && (
                <span className="batch-font-trigger-badge" title="已在本地标记确认商用授权">
                  <IconCheck size={10} />
                  已商用
                </span>
              )}
            </span>
            <button
              type="button"
              className="batch-font-ps-trigger"
              disabled={disabled}
              aria-haspopup="dialog"
              aria-label={`当前本地字体：${value.label}，点击更换字体`}
              title={`${value.label}${value.family !== value.label ? ` (${value.family})` : ''} · 点击打开字体选择器`}
              onClick={openPicker}
            >
              <span className="batch-font-ps-glyph" aria-hidden="true">
                <IconImageTool tool="text" size={12} />
              </span>
              <span className="batch-font-ps-name" style={{ fontFamily: fontCssFamily(value) }}>
                {value.label}
              </span>
              <span className="batch-font-ps-caret" aria-hidden="true">
                <IconChevronDown size={13} />
              </span>
            </button>
          </div>
          <button
            type="button"
            className="canvas-batch-ghost-btn batch-font-ai-reset"
            disabled={disabled}
            title="停用本地排版，恢复 AI 字体风格"
            onClick={() => onChange(undefined)}
          >
            用 AI
          </button>
        </>
      ) : children ? (
        <>
          {children}
          <button
            type="button"
            className="canvas-batch-ghost-btn batch-font-local-btn"
            disabled={disabled}
            aria-haspopup="dialog"
            title="选用本机安装的字体直接排版，所见即所得"
            onClick={openPicker}
          >
            <IconImageTool tool="text" size={12} />
            <span>本地字体</span>
          </button>
        </>
      ) : (
        <div className="batch-font-trigger-group">
          <span className="batch-font-trigger-label">排版字体</span>
          <button
            type="button"
            className="batch-font-ps-trigger is-ai-default"
            disabled={disabled}
            aria-haspopup="dialog"
            title="当前由 AI 自动排版，点击改用本机字体直排"
            onClick={openPicker}
          >
            <span className="batch-font-ps-glyph" aria-hidden="true">
              <IconImageTool tool="text" size={12} />
            </span>
            <span className="batch-font-ps-name">AI 自动排版</span>
            <span className="batch-font-ps-hint">选本地字体</span>
            <span className="batch-font-ps-caret" aria-hidden="true">
              <IconChevronDown size={13} />
            </span>
          </button>
        </div>
      )}
      {open &&
        createPortal(
          <FontDialog
            value={value}
            sample={sample}
            language={language}
            disabled={disabled}
            onChange={next => {
              setApprovedSnapshot(readStringList(APPROVED_FONTS_KEY))
              onChange(next)
            }}
            close={() => {
              setApprovedSnapshot(readStringList(APPROVED_FONTS_KEY))
              setOpen(false)
            }}
          />,
          document.body,
        )}
    </div>
  )
}
