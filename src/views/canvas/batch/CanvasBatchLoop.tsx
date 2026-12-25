import { useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type Ref } from 'react'
import { IconImage, IconImageTool } from '../../../components/NavIcons'
import { imageTaskFailureReason } from '../../../imageTaskFailure'
import type { Task } from '../../../types'
import {
  BATCH_IMAGE_NUMBER,
  BATCH_LOOP_MAX_IMAGES,
  isBatchLoopRotatePromptsActive,
  resolveLoopPromptRowStatus,
  resolveLoopRowStatus,
  resolveSelectedLoopImages,
  setAllLoopImagesSelection,
  toggleLoopImageSelection,
  type BatchLoopSettings,
  type BatchLoopTask,
  type planBatchLoop,
} from './batchLoopPlan'
import { NodeChoices, NodeError, NodeImage } from '../graph/CanvasNodeTools'
import { fileName } from '../graph/canvasNodePorts'

type PromptEditorHandle = { insertNumber: () => void }

const LOOP_COUNT_PRESETS = [1, 2, 3, 4, 5, 6, 8, 10]

function LoopChevron({ size = 12, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
      <path d="m6 9 6 6 6-6" />
    </svg>
  )
}

function LoopPlus({ size = 15 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 5v14M5 12h14" />
    </svg>
  )
}

function LoopClose({ size = 11 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M18 6 6 18M6 6l12 12" />
    </svg>
  )
}

function imageNumberChip() {
  const chip = document.createElement('span')
  chip.className = 'canvas-loop-number'
  chip.contentEditable = 'false'
  chip.dataset.imageNumber = ''
  chip.append('图片序号')
  const remove = document.createElement('button')
  remove.type = 'button'
  remove.tabIndex = -1
  remove.setAttribute('aria-label', '删除图片序号')
  remove.textContent = '×'
  chip.append(remove)
  return chip
}

function promptText(element: Element): string {
  return Array.from(element.childNodes).map(node => {
    if (node instanceof Text) return node.data
    if (!(node instanceof HTMLElement)) return ''
    if (Object.hasOwn(node.dataset, 'imageNumber')) return BATCH_IMAGE_NUMBER
    if (node.tagName === 'BR') return '\n'
    return promptText(node)
  }).join('')
}

function LoopPromptEditor({ ref, index, value, locked, onChange, onFocus }: {
  ref?: Ref<PromptEditorHandle>
  index: number
  value: string
  locked: boolean
  onChange: (value: string) => void
  onFocus: () => void
}) {
  const editor = useRef<HTMLDivElement>(null)
  const lastRange = useRef<Range | null>(null)
  const placeholder = '输入本条轮换提示词，可插入图片序号'

  useLayoutEffect(() => {
    const area = editor.current
    if (!area || promptText(area) === value) return
    area.replaceChildren()
    const pieces = value.split(BATCH_IMAGE_NUMBER)
    for (const [position, text] of pieces.entries()) {
      if (position) area.append(imageNumberChip())
      if (text) area.append(text)
    }
    lastRange.current = null
  }, [value])

  function rememberSelection() {
    const selection = window.getSelection()
    const range = selection?.rangeCount ? selection.getRangeAt(0) : undefined
    if (range && editor.current?.contains(range.commonAncestorContainer)) lastRange.current = range.cloneRange()
  }

  function insert(content: Text | HTMLElement) {
    const area = editor.current
    if (!area || locked) return
    area.focus()
    const saved = lastRange.current
    const range = saved && area.contains(saved.commonAncestorContainer) ? saved : document.createRange()
    if (range !== saved) {
      range.selectNodeContents(area)
      range.collapse(false)
    }
    range.deleteContents()
    const tail = content instanceof HTMLElement ? document.createTextNode(' ') : content
    if (tail !== content) {
      const fragment = document.createDocumentFragment()
      fragment.append(content, tail)
      range.insertNode(fragment)
    } else {
      range.insertNode(content)
    }
    range.setStartAfter(tail)
    range.collapse(true)
    const selection = window.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(range)
    lastRange.current = range.cloneRange()
    onChange(promptText(area))
  }

  useImperativeHandle(ref, () => ({ insertNumber: () => insert(imageNumberChip()) }))

  return <div ref={editor} className="canvas-loop-prompt-editor nowheel" contentEditable={!locked} role="textbox"
    aria-label={`第 ${index + 1} 条提示词`} aria-placeholder={placeholder} aria-multiline="true" aria-readonly={locked} data-placeholder={placeholder}
    onFocus={onFocus} onMouseUp={rememberSelection} onKeyUp={rememberSelection}
    onBlur={event => { event.currentTarget.scrollTop = 0 }}
    onInput={event => {
      const area = event.currentTarget
      const text = promptText(area)
      if (text === '\n' && area.childNodes.length === 1 && area.firstChild instanceof HTMLBRElement) {
        area.replaceChildren()
        onChange('')
      } else {
        onChange(text)
      }
      rememberSelection()
    }}
    onKeyDown={event => {
      if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
        event.stopPropagation()
        event.currentTarget.blur()
      }
      if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
        event.preventDefault()
        rememberSelection()
        insert(document.createTextNode('\n'))
      }
    }}
    onPaste={event => {
      event.preventDefault()
      rememberSelection()
      insert(document.createTextNode(event.clipboardData.getData('text/plain')))
    }}
    onClick={event => {
      const target = event.target
      if (locked || !(target instanceof HTMLElement) || !target.closest('button')) return
      const chip = target.closest<HTMLElement>('[data-image-number]')
      if (!chip) return
      const separator = chip.nextSibling
      if (separator instanceof Text && separator.data.startsWith(' ')) separator.deleteData(0, 1)
      chip.remove()
      onChange(promptText(event.currentTarget))
    }}
  />
}

function LoopCount({ label, before, after, value, maximum, disabled, fullWidth, onChange }: {
  label: string
  before: string
  after: string
  value: number
  maximum: number
  disabled: boolean
  fullWidth?: boolean
  onChange: (value: number) => void
}) {
  const [open, setOpen] = useState(false)
  const [customDraft, setCustomDraft] = useState(String(value))
  const hostRef = useRef<HTMLDivElement>(null)
  const safeMax = Math.max(1, maximum)

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      if (hostRef.current && !hostRef.current.contains(event.target as globalThis.Node)) {
        setOpen(false)
      }
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  function pick(next: number) {
    const clamped = Math.min(safeMax, Math.max(1, Math.round(next)))
    onChange(clamped)
    setCustomDraft(String(clamped))
    setOpen(false)
  }

  return (
    <div ref={hostRef} className={`canvas-loop-count-picker${fullWidth ? ' is-full' : ''}`}>
      <button
        type="button"
        className="canvas-loop-count-trigger"
        aria-label={label}
        aria-expanded={open}
        disabled={disabled}
        onClick={() => {
          setCustomDraft(String(value))
          setOpen(prev => !prev)
        }}
      >
        {before && <span className="canvas-loop-count-prefix">{before}</span>}
        <strong>{value}</strong>
        <span className="canvas-loop-count-suffix">{after}</span>
        <LoopChevron size={12} className="canvas-loop-count-caret" />
      </button>
      {open && (
        <div className="canvas-loop-count-popover nodrag nopan" role="dialog" aria-label={`选择${label}`}>
          <div className="canvas-loop-count-presets">
            {LOOP_COUNT_PRESETS.map(preset => (
              <button
                key={preset}
                type="button"
                className={preset === value ? 'is-active' : undefined}
                disabled={preset > safeMax}
                onClick={() => pick(preset)}
              >
                {preset}
              </button>
            ))}
          </div>
          <div className="canvas-loop-count-custom">
            <input
              type="number"
              min={1}
              max={safeMax}
              aria-label={`自定义${label}`}
              value={customDraft}
              onChange={event => setCustomDraft(event.target.value)}
              onKeyDown={event => {
                if (event.key === 'Enter') {
                  const parsed = Number(customDraft)
                  if (Number.isFinite(parsed)) pick(parsed)
                }
              }}
            />
            <button
              type="button"
              onClick={() => {
                const parsed = Number(customDraft)
                if (Number.isFinite(parsed)) pick(parsed)
              }}
            >
              确定
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

export function CanvasBatchLoop({
  settings, imagePaths, connectedImagePaths, jobs, tasksById, runs, sequential, locked, running, waitingLabel, error, hasLoopTarget,
  onChange, onOrderChange, onRun, onStop, onEnsureLoopPaint, onAddLocalImages, onPickCanvasImages,
}: {
  settings: BatchLoopSettings
  imagePaths: string[]
  connectedImagePaths: string[]
  jobs: ReturnType<typeof planBatchLoop>
  tasksById: Record<string, Task>
  runs: BatchLoopTask[]
  sequential: boolean
  locked: boolean
  running: boolean
  waitingLabel?: string
  error: string
  hasLoopTarget?: boolean
  onChange: (change: Partial<BatchLoopSettings>) => void
  onOrderChange: (order: '同时生成' | '按顺序生成') => void
  onRun: () => void
  onStop: () => void
  onEnsureLoopPaint?: () => void
  onAddLocalImages?: () => void
  onPickCanvasImages?: () => void
}) {
  const fields = useRef(new Map<number, PromptEditorHandle>())
  const selectAllRef = useRef<HTMLInputElement>(null)
  const addMenuRef = useRef<HTMLDivElement>(null)
  const [activePrompt, setActivePrompt] = useState(0)
  const [addMenuOpen, setAddMenuOpen] = useState(false)

  const swap = settings.swapImages ?? true
  const rotate = isBatchLoopRotatePromptsActive(settings)
  const prompts = settings.prompts?.length ? settings.prompts : ['']
  const filledPromptCount = prompts.filter(item => item.trim()).length
  const perRun = Math.max(1, settings.imagesPerRun ?? 1)
  const sortByPosition = Boolean(settings.sortByPosition)
  const reverseOrder = Boolean(settings.reverseOrder)
  const connectedSet = useMemo(() => new Set(connectedImagePaths), [connectedImagePaths])
  const selectedSet = useMemo(() => resolveSelectedLoopImages(settings, imagePaths), [settings, imagePaths])
  const selectedCount = useMemo(
    () => imagePaths.reduce((count, path) => count + (selectedSet.has(path) ? 1 : 0), 0),
    [imagePaths, selectedSet],
  )
  const allChecked = imagePaths.length > 0 && selectedCount === imagePaths.length
  const someChecked = selectedCount > 0 && selectedCount < imagePaths.length

  useEffect(() => {
    if (selectAllRef.current) selectAllRef.current.indeterminate = someChecked
  }, [someChecked])

  useEffect(() => {
    if (!addMenuOpen) return
    const onPointerDown = (event: PointerEvent) => {
      if (addMenuRef.current && !addMenuRef.current.contains(event.target as globalThis.Node)) {
        setAddMenuOpen(false)
      }
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setAddMenuOpen(false)
    }
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [addMenuOpen])

  const groupIndexByPath = useMemo(() => {
    const map = new Map<string, number>()
    if (perRun <= 1) return map
    let activeIdx = 0
    for (const path of imagePaths) {
      if (!selectedSet.has(path)) continue
      map.set(path, Math.floor(activeIdx / perRun) + 1)
      activeIdx += 1
    }
    return map
  }, [imagePaths, perRun, selectedSet])

  const failures = runs.flatMap(({ title, taskId }) => {
    const task = tasksById[taskId]
    return task?.status === 'failed' ? [`${title}：${task.error ? imageTaskFailureReason(task.error) : '生成失败'}`] : []
  })
  const failure = failures.length > 1 ? `${failures.length} 项生成失败，详情见历史记录` : failures[0]
  const doneCount = runs.filter(run => tasksById[run.taskId]?.status === 'succeeded').length
  const unit = swap ? '张' : '次'
  const canAddMore = !locked && imagePaths.length < BATCH_LOOP_MAX_IMAGES

  const rulesSummary = [
    sequential ? '按顺序' : '并发',
    swap ? `每次 ${perRun} 张` : `运行 ${settings.repetitions ?? (filledPromptCount || 1)} 次`,
    rotate ? (filledPromptCount ? `${filledPromptCount} 条轮换词` : '轮换词') : null,
  ].filter(Boolean).join(' · ')

  const editPrompt = (index: number, value: string) => {
    onChange({ prompts: prompts.map((prompt, position) => position === index ? value : prompt) })
  }

  function removeManualImage(path: string) {
    onChange({
      extraImages: (settings.extraImages ?? []).filter(item => item !== path),
      excludedImages: (settings.excludedImages ?? []).filter(item => item !== path),
    })
  }

  function handleAddClick() {
    if (!canAddMore) return
    if (onPickCanvasImages && onAddLocalImages) {
      setAddMenuOpen(prev => !prev)
    } else if (onPickCanvasImages) {
      onPickCanvasImages()
    } else {
      onAddLocalImages?.()
    }
  }

  return (
    <div className="canvas-node-tools canvas-batch-loop">
      {swap && (
        <>
          <div className="canvas-loop-source-bar">
            <div className="canvas-loop-source-meta">
              <strong>图片</strong>
              <span>{imagePaths.length} / {BATCH_LOOP_MAX_IMAGES}</span>
            </div>
            <div className="canvas-loop-strip nowheel" aria-label="已加入批量队列的图片">
              {imagePaths.map((path, index) => {
                const checked = selectedSet.has(path)
                const isManual = !connectedSet.has(path)
                return (
                  <div key={path} className={`canvas-loop-strip-item${checked ? '' : ' is-excluded'}`}>
                    <button
                      type="button"
                      className="canvas-loop-strip-thumb"
                      disabled={locked}
                      aria-pressed={checked}
                      title={`${fileName(path)}（点击${checked ? '跳过' : '恢复参与'}）`}
                      onClick={() => onChange(toggleLoopImageSelection(settings, imagePaths, path, !checked))}
                    >
                      <NodeImage path={path} label={`队列图片 ${index + 1}`} thumbnail />
                    </button>
                    {isManual && !locked && (
                      <button
                        type="button"
                        className="canvas-loop-strip-remove"
                        aria-label={`移除手动图片 ${fileName(path)}`}
                        title="移除此图片"
                        onClick={event => {
                          event.stopPropagation()
                          removeManualImage(path)
                        }}
                      >
                        <LoopClose size={10} />
                      </button>
                    )}
                  </div>
                )
              })}
            </div>
            <div ref={addMenuRef} className="canvas-loop-add-host">
              <button
                type="button"
                className="canvas-loop-add-btn"
                disabled={!canAddMore}
                aria-label="添加批量图片"
                aria-expanded={onPickCanvasImages && onAddLocalImages ? addMenuOpen : undefined}
                title={imagePaths.length >= BATCH_LOOP_MAX_IMAGES ? `最多支持 ${BATCH_LOOP_MAX_IMAGES} 张图片` : '添加图片到批量队列'}
                onClick={handleAddClick}
              >
                <LoopPlus size={16} />
              </button>
              {addMenuOpen && (
                <div className="canvas-loop-add-popover nodrag nopan">
                  <button
                    type="button"
                    onClick={() => {
                      setAddMenuOpen(false)
                      onAddLocalImages?.()
                    }}
                  >
                    <IconImage size={13} />
                    <span>上传本地图片</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAddMenuOpen(false)
                      onPickCanvasImages?.()
                    }}
                  >
                    <IconImageTool tool="grid" size={13} />
                    <span>从画布选择</span>
                  </button>
                </div>
              )}
            </div>
          </div>

          <div className="canvas-loop-toolbar">
            <label className={`canvas-loop-check-all${!imagePaths.length ? ' is-disabled' : ''}`}>
              <input
                ref={selectAllRef}
                type="checkbox"
                className="canvas-loop-checkbox"
                checked={allChecked}
                disabled={locked || !imagePaths.length}
                onChange={event => onChange(setAllLoopImagesSelection(imagePaths, event.target.checked))}
              />
              <span>
                {someChecked ? `已选 ${selectedCount}/${imagePaths.length}` : '全选'}
              </span>
            </label>
            <div className="canvas-loop-sort-actions" role="group" aria-label="队列排序">
              <button
                type="button"
                className={sortByPosition ? 'is-active' : undefined}
                aria-pressed={sortByPosition}
                disabled={locked || imagePaths.length < 2}
                title="按上游图片在画布中的从上到下、从左到右位置排序"
                onClick={() => onChange({ sortByPosition: !sortByPosition })}
              >
                按位置排序
              </button>
              <button
                type="button"
                className={reverseOrder ? 'is-active' : undefined}
                aria-pressed={reverseOrder}
                disabled={locked || imagePaths.length < 2}
                title="翻转当前执行队列顺序"
                onClick={() => onChange({ reverseOrder: !reverseOrder })}
              >
                倒序
              </button>
            </div>
          </div>

          <div className="canvas-loop-queue nowheel" aria-label="批量执行队列">
            {imagePaths.length ? (
              <ul className="canvas-loop-list">
                {imagePaths.map((path, index) => {
                  const checked = selectedSet.has(path)
                  const status = resolveLoopRowStatus(path, checked, runs, tasksById)
                  const groupNo = groupIndexByPath.get(path)
                  return (
                    <li key={path} className={`canvas-loop-item${checked ? '' : ' is-skipped'}`}>
                      <label className="canvas-loop-row">
                        <input
                          type="checkbox"
                          className="canvas-loop-checkbox"
                          checked={checked}
                          disabled={locked}
                          aria-label={`勾选第 ${index + 1} 项 ${fileName(path)}`}
                          onChange={event => onChange(toggleLoopImageSelection(settings, imagePaths, path, event.target.checked))}
                        />
                        <span className="canvas-loop-index">{index + 1}</span>
                        <span className="canvas-loop-row-thumb">
                          <NodeImage path={path} label={`队列项 ${index + 1}`} thumbnail />
                        </span>
                        <span className="canvas-loop-row-main">
                          <span className="canvas-loop-row-name" title={fileName(path)}>{fileName(path)}</span>
                          {groupNo !== undefined && <span className="canvas-loop-row-group">第{groupNo}组</span>}
                        </span>
                        <span
                          className={`canvas-loop-row-status is-${status.code}`}
                          title={status.error || status.label}
                        >
                          {status.label}
                        </span>
                      </label>
                    </li>
                  )
                })}
              </ul>
            ) : (
              <div className="canvas-loop-empty">
                <IconImage size={18} />
                <span>连线接入图片，或点击右上角添加</span>
              </div>
            )}
          </div>
        </>
      )}

      {!swap && rotate && (
        <div className="canvas-loop-queue nowheel" aria-label="轮换提示词队列">
          <ul className="canvas-loop-list">
            {jobs.map(job => {
              const status = resolveLoopPromptRowStatus(job.runIndex, runs, tasksById)
              const snippet = job.prompt.trim()
              return (
                <li key={job.runIndex} className="canvas-loop-item">
                  <div className="canvas-loop-row is-static">
                    <span className="canvas-loop-index">{job.runIndex}</span>
                    <span className="canvas-loop-row-main">
                      <span className="canvas-loop-row-name" title={snippet || '使用下游绘画节点提示词'}>
                        {snippet || '使用下游绘画节点提示词'}
                      </span>
                    </span>
                    <span className={`canvas-loop-row-status is-${status.code}`} title={status.error || status.label}>
                      {status.label}
                    </span>
                  </div>
                </li>
              )
            })}
          </ul>
        </div>
      )}

      {!swap && !rotate && (
        <div className="canvas-loop-queue">
          <div className="canvas-loop-empty">
            <span>请在下方执行规则中开启「逐张换图」或「轮换提示词」</span>
          </div>
        </div>
      )}

      <details className="canvas-loop-rules">
        <summary className="canvas-loop-rules-summary">
          <span className="canvas-loop-rules-title">
            <IconImageTool tool="settings" size={13} />
            <span>执行规则</span>
          </span>
          <span className="canvas-loop-rules-meta">
            <span>{rulesSummary}</span>
            <LoopChevron size={13} className="canvas-loop-rules-caret" />
          </span>
        </summary>
        <div className="canvas-loop-rules-body">
          <div className="canvas-loop-rule-row">
            <span className="canvas-loop-rule-label">执行顺序</span>
            <fieldset className="canvas-loop-rule-control" disabled={locked}>
              <NodeChoices
                label="执行顺序"
                values={['同时生成', '按顺序生成']}
                value={sequential ? '按顺序生成' : '同时生成'}
                display={item => (item === '同时生成' ? '并发' : '按顺序')}
                onChange={onOrderChange}
              />
            </fieldset>
          </div>

          <div className="canvas-loop-rule-row">
            <span className="canvas-loop-rule-label">轮换内容</span>
            <div className="canvas-loop-rule-toggles">
              <button
                type="button"
                disabled={locked}
                aria-pressed={swap}
                onClick={() => onChange({ swapImages: !swap })}
              >
                <IconImage size={12} />
                <span>逐张换图</span>
              </button>
              <button
                type="button"
                disabled={locked}
                aria-pressed={rotate}
                onClick={() => onChange({ rotatePrompts: !rotate })}
              >
                <IconImageTool tool="edit" size={12} />
                <span>轮换提示词</span>
              </button>
            </div>
          </div>

          {swap && (
            <div className="canvas-loop-rule-row">
              <span className="canvas-loop-rule-label">每轮用图</span>
              <div className="canvas-loop-rule-control">
                <LoopCount
                  label="每次使用图片数"
                  before="每次用"
                  after="张图"
                  value={Math.min(Math.max(1, imagePaths.length || 1), perRun)}
                  maximum={Math.max(10, imagePaths.length || 1)}
                  disabled={locked}
                  fullWidth
                  onChange={imagesPerRun => onChange({ imagesPerRun })}
                />
              </div>
            </div>
          )}

          {!swap && rotate && (
            <div className="canvas-loop-rule-row">
              <span className="canvas-loop-rule-label">运行次数</span>
              <div className="canvas-loop-rule-control">
                <LoopCount
                  label="运行次数"
                  before="共运行"
                  after="次"
                  value={settings.repetitions ?? (filledPromptCount || 1)}
                  maximum={20}
                  disabled={locked}
                  fullWidth
                  onChange={repetitions => onChange({ repetitions })}
                />
              </div>
            </div>
          )}

          {rotate && (
            <div className="canvas-loop-prompts-section">
              <div className="canvas-loop-prompts-head">
                <strong>轮换提示词</strong>
                <div className="canvas-loop-prompts-actions">
                  <button
                    type="button"
                    className="canvas-loop-inline-btn"
                    disabled={locked}
                    title="在光标处插入当前轮次序号（1、2、3…）"
                    onMouseDown={event => event.preventDefault()}
                    onClick={() => (fields.current.get(activePrompt) ?? fields.current.get(0))?.insertNumber()}
                  >
                    插入序号
                  </button>
                  <button
                    type="button"
                    className="canvas-loop-inline-btn"
                    disabled={locked || prompts.length >= 20}
                    onClick={() => onChange({ prompts: [...prompts, ''] })}
                  >
                    <LoopPlus size={11} />
                    <span>添加</span>
                  </button>
                </div>
              </div>
              <div className="canvas-loop-prompt-list">
                {prompts.map((value, index) => (
                  <div className="canvas-loop-prompt" key={index}>
                    <div className="canvas-loop-prompt-bar">
                      <span className="canvas-loop-prompt-badge">#{index + 1}</span>
                      {prompts.length > 1 && (
                        <button
                          type="button"
                          className="canvas-loop-remove-prompt"
                          disabled={locked}
                          aria-label={`移除第 ${index + 1} 条提示词`}
                          title="移除此条提示词"
                          onClick={() => {
                            setActivePrompt(0)
                            onChange({ prompts: prompts.filter((_, position) => position !== index) })
                          }}
                        >
                          <LoopClose size={11} />
                        </button>
                      )}
                    </div>
                    <LoopPromptEditor
                      ref={editor => {
                        if (editor) fields.current.set(index, editor)
                        else fields.current.delete(index)
                      }}
                      index={index}
                      value={value}
                      locked={locked}
                      onChange={text => editPrompt(index, text)}
                      onFocus={() => setActivePrompt(index)}
                    />
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </details>

      {!hasLoopTarget && onEnsureLoopPaint ? (
        <div className="canvas-loop-target-hint">
          <span>连接下游绘画节点以执行</span>
          <button type="button" disabled={locked} onClick={onEnsureLoopPaint}>
            <LoopPlus size={12} />
            <span>创建并连接</span>
          </button>
        </div>
      ) : (
        <div className="canvas-loop-footer">
          <span className="canvas-loop-footer-meta" role="status">
            {waitingLabel
              || (running
                ? `执行中 ${doneCount}/${Math.max(doneCount, jobs.length)}`
                : jobs.length
                  ? (swap && perRun > 1 ? `已选 ${selectedCount} 张 · 共 ${jobs.length} 次` : `共 ${jobs.length} ${unit}待执行`)
                  : swap
                    ? (imagePaths.length ? '请勾选待执行图片' : '等待接入图片')
                    : '未选择轮换内容')}
          </span>
          <div className="canvas-loop-footer-actions">
            {running && (
              <button type="button" className="canvas-loop-stop-btn" onClick={onStop}>
                停止
              </button>
            )}
            <button
              type="button"
              className="canvas-loop-submit-btn"
              disabled={locked || !jobs.length}
              onClick={onRun}
            >
              <IconImageTool tool="batchQueue" size={14} />
              <span>{running ? '执行中…' : `执行 ${jobs.length} ${unit}`}</span>
            </button>
          </div>
        </div>
      )}

      <NodeError error={error || failure} />
    </div>
  )
}
