import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from 'react'
import { IconImageTool, IconImage } from '../components/NavIcons'
import { imageTaskFailureReason } from '../imageTaskFailure'
import type { Task } from '../types'
import { BATCH_IMAGE_NUMBER, type BatchLoopSettings, type BatchLoopTask, type planBatchLoop } from './batchLoopPlan'
import { NodeChoices, NodeError, NodeImage } from './CanvasNodeTools'
import { fileName } from './canvasNodePorts'

type PromptEditorHandle = { insertNumber: () => void }

const LOOP_COUNT_PRESETS = [1, 2, 3, 4, 5, 6, 8, 10]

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
  const placeholder = '输入这一条提示词，可插入图片序号'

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

  return <div ref={editor} className="canvas-loop-prompt-editor" contentEditable={!locked} role="textbox"
    aria-label={`第 ${index + 1} 条提示词`} aria-placeholder={placeholder} aria-multiline="true" aria-readonly={locked} data-placeholder={placeholder}
    onFocus={onFocus} onMouseUp={rememberSelection} onKeyUp={rememberSelection}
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
        <span className="canvas-loop-count-prefix">{before}</span>
        <strong>{value}</strong>
        <span className="canvas-loop-count-suffix">{after}</span>
        <span className="canvas-loop-count-caret" aria-hidden="true">⌄</span>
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
  settings, imagePaths, jobs, tasks, runs, sequential, locked, running, waitingLabel, error, hasLoopTarget,
  onChange, onOrderChange, onRun, onStop, onEnsureLoopPaint,
}: {
  settings: BatchLoopSettings
  imagePaths: string[]
  jobs: ReturnType<typeof planBatchLoop>
  tasks: Task[]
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
}) {
  const fields = useRef(new Map<number, PromptEditorHandle>())
  const [activePrompt, setActivePrompt] = useState(0)
  const swap = settings.swapImages ?? true
  const rotate = settings.rotatePrompts ?? true
  const prompts = settings.prompts?.length ? settings.prompts : ['']
  const start = Math.min(imagePaths.length || 1, settings.startImage ?? 1)
  const range = Math.max(1, imagePaths.length - start + 1)
  const effectiveCount = Math.min(range, settings.imageCount ?? 1)
  const first = jobs[0]?.first
  const last = jobs.at(-1)?.last
  const edit = (index: number, value: string) => onChange({ prompts: prompts.map((prompt, position) => position === index ? value : prompt) })
  return <div className="canvas-node-tools canvas-batch-loop">
    <div className="canvas-node-tools canvas-loop-order">
      <span>生成顺序</span>
      <fieldset disabled={locked}>
        <NodeChoices label="生成顺序" values={['同时生成', '按顺序生成']} value={sequential ? '按顺序生成' : '同时生成'} onChange={onOrderChange} />
      </fieldset>
      <small>{sequential ? '一张结束后，再生成下一张' : '多张一起生成，超过并发上限的任务排队'}</small>
    </div>
    <div className="canvas-node-tools canvas-loop-toggles">
      <strong>每轮要换什么？可同时打开</strong>
      <div className="canvas-tool-row">
        <button type="button" disabled={locked} aria-pressed={swap} onClick={() => onChange({ swapImages: !swap })}><IconImage size={13} />逐张换图片</button>
        <button type="button" disabled={locked} aria-pressed={rotate} onClick={() => onChange({ rotatePrompts: !rotate })}><IconImageTool tool="edit" size={13} />轮换提示词</button>
      </div>
    </div>
    {swap && <div className="canvas-node-tools canvas-loop-panel">
      <strong>已接入 {imagePaths.length} 张图片</strong>
      {!!imagePaths.length && <div className="canvas-loop-thumbs nowheel" aria-label="图片顺序">
        {imagePaths.map((path, index) => <div key={path} title={fileName(path)}>
          <NodeImage path={path} label={`循环图片 ${index + 1}`} /><span>{`图${index + 1}`}</span>
        </div>)}
      </div>}
      <LoopCount
        label="每次使用图片数"
        before="每次用"
        after="张图"
        value={Math.min(imagePaths.length || 1, settings.imagesPerRun ?? 1)}
        maximum={Math.max(10, imagePaths.length || 1)}
        disabled={locked}
        fullWidth
        onChange={imagesPerRun => onChange({ imagesPerRun })}
      />
    </div>}
    {rotate && <div className="canvas-node-tools canvas-loop-panel">
      <strong>每张图使用的提示词</strong>
      {prompts.map((value, index) => <div className="canvas-loop-prompt" key={index}>
        <small aria-hidden="true">{index + 1}</small>
        <LoopPromptEditor ref={editor => {
          if (editor) fields.current.set(index, editor)
          else fields.current.delete(index)
        }} index={index} value={value} locked={locked} onChange={text => edit(index, text)} onFocus={() => setActivePrompt(index)} />
        <button type="button" className="canvas-loop-remove-prompt" disabled={locked} aria-label={`移除第 ${index + 1} 条提示词`}
          onClick={() => { setActivePrompt(0); onChange({ prompts: prompts.filter((_, position) => position !== index) }) }}>×</button>
      </div>)}
      <div className="canvas-tool-row canvas-loop-insert">
        <button type="button" disabled={locked} onMouseDown={event => event.preventDefault()}
          onClick={() => (fields.current.get(activePrompt) ?? fields.current.get(0))?.insertNumber()}>插入图片序号</button>
        <small>生成时会依次填入 1、2、3…</small>
      </div>
      <button type="button" disabled={locked || prompts.length >= 20} className="canvas-loop-add-prompt"
        onClick={() => onChange({ prompts: [...prompts, ''] })}>＋ 添加下一条提示词</button>
    </div>}
    <div className="canvas-loop-preview nowheel" aria-label="处理顺序">
      {jobs.length ? swap ? `将依次处理图${first}${first === last ? '' : `至图${last}`}，共提交 ${jobs.length} 次生成`
        : `将依次运行 ${jobs.length} 次` : swap ? '把图片连到左侧后，这里会显示处理顺序' : '请选择每轮需要切换的内容'}
    </div>
    {!hasLoopTarget && onEnsureLoopPaint && (
      <div className="canvas-loop-target-hint">
        <span>未连接下游绘画节点</span>
        <button type="button" disabled={locked} onClick={onEnsureLoopPaint}>+ 自动创建并连接</button>
      </div>
    )}
    <div className="canvas-tool-row canvas-loop-run">
      {swap ? <>
        <LoopCount
          label="起始图片"
          before="从图"
          after="开始"
          value={start}
          maximum={Math.max(10, imagePaths.length || 1)}
          disabled={locked}
          onChange={startImage => onChange({ startImage })}
        />
        <LoopCount
          label="处理图片数"
          before="处理"
          after="张图"
          value={effectiveCount}
          maximum={Math.max(10, range)}
          disabled={locked}
          onChange={imageCount => onChange({ imageCount })}
        />
      </> : rotate && (
        <LoopCount
          label="运行次数"
          before="运行"
          after="次"
          value={settings.repetitions ?? 1}
          maximum={20}
          disabled={locked}
          onChange={repetitions => onChange({ repetitions })}
        />
      )}
      <button type="button" disabled={locked} className="primary" onClick={onRun}>
        <IconImageTool tool="flow" size={14} />
        <span role="status">{waitingLabel || (running ? '正在生成' : '开始生成')}</span>
      </button>
      {running && <button type="button" onClick={onStop}>取消剩余任务</button>}
    </div>
    <NodeError error={error} />
    {!!runs.length && <div className="canvas-loop-results nowheel" aria-label="循环生成结果">
      {runs.map(({ title, taskId }) => {
        const task = tasks.find(item => item.id === taskId)
        return <div className="canvas-node-tools canvas-loop-panel" key={taskId}>
          <strong>{title} · {task?.status === 'succeeded' ? '已生成' : task?.status === 'failed' ? '生成失败'
            : task?.status === 'cancelled' ? '已取消' : task?.status === 'running' ? '生成中' : '排队中'}</strong>
          <NodeError error={task?.error ? imageTaskFailureReason(task.error) : undefined} />
          {task?.resultPaths.map((path, index) => <NodeImage key={path} path={path} label={`${title}的结果 ${index + 1}`} />)}
        </div>
      })}
    </div>}
  </div>
}
