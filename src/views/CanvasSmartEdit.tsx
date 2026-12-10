import { useId, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import type { CanvasRegion } from '../api'
import { IconCheck, IconImageTool, IconX } from '../components/NavIcons'
import { canvasImageEditProviders, imageModelsForProvider, supportsImageTasks } from '../providerCapabilities'
import { useWorkbench } from '../store'
import { NodeError } from './CanvasNodeTools'
import { useNodeAction } from './canvasNodeData'
import './CanvasSmartEdit.css'

type Point = { x: number; y: number }
type EditRegion = { box: CanvasRegion; text: string }
type Selection = EditRegion & { index: number }
const resolutions = { auto: '自动', '1k': '1K', '2k': '2K', '4k': '4K', source: '原图尺寸' } as const
type Resolution = keyof typeof resolutions

export type SmartEdit = { providerId: string; model: string; prompt: string; size: string; aspectRatio: number; mask?: CanvasRegion[] }

function sizeForEdit(resolution: Resolution, { width, height }: { width: number; height: number }) {
  if (resolution === 'auto') return 'auto'
  if (resolution === 'source') return `${width}x${height}`
  const longEdge = { '1k': 1024, '2k': 2048, '4k': 3840 }[resolution]
  const scale = Math.min(longEdge / Math.max(width, height), Math.sqrt(8_294_400 / (width * height)))
  const snap = (value: number) => Math.max(16, Math.floor(value * scale / 16) * 16)
  return `${snap(width)}x${snap(height)}`
}

function selectionBox(start: Point, end: Point): CanvasRegion {
  return { x: Math.min(start.x, end.x), y: Math.min(start.y, end.y), width: Math.abs(end.x - start.x), height: Math.abs(end.y - start.y) }
}

function displayBox(box: CanvasRegion) {
  return { left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.width * 100}%`, height: `${box.height * 100}%` }
}

export function CanvasSmartEdit({ path, preferred, onClose, onSubmit }: {
  path: string; preferred?: { providerId?: string; model?: string }
  onClose: () => void; onSubmit: (options: SmartEdit) => Promise<void>
}) {
  const imageUrl = useWorkbench(state => state.imageCache[path])
  const ensureImage = useWorkbench(state => state.ensureImageUrl)
  const allProviders = useWorkbench(state => state.providers)
  const available = canvasImageEditProviders(allProviders)
  const configured = [
    ...available,
    ...allProviders
      .filter(p => supportsImageTasks(p) && p.transport === 'dreamina')
      .map(p => ({ ...p, models: imageModelsForProvider(p) }))
      .filter(p => p.models.length > 0),
  ]
  const [globalPrompt, setGlobalPrompt] = useState('')
  const [resolution, setResolution] = useState<Resolution>('4k')
  const [choice, setChoice] = useState<string>()
  const [regions, setRegions] = useState<EditRegion[]>([])
  const [active, setActive] = useState<Selection>()
  const [preview, setPreview] = useState<CanvasRegion>()
  const [dimensions, setDimensions] = useState<{ width: number; height: number }>()
  const [viewport, setViewport] = useState({ left: 0, top: 0, width: window.innerWidth, height: window.innerHeight })
  const [loadFailed, setLoadFailed] = useState(false)
  const [validation, setValidation] = useState('')
  const modal = useRef<HTMLDialogElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const image = useRef<HTMLDivElement>(null)
  const surface = useRef<HTMLButtonElement>(null)
  const areaInput = useRef<HTMLTextAreaElement>(null)
  const editForm = useRef<HTMLElement>(null)
  const gesture = useRef<{ id: number; point: Point } | undefined>(undefined)
  const regionLabel = useId()
  const action = useNodeAction()

  const options = (regions.length && !globalPrompt.trim() ? available : configured).flatMap(provider => provider.models.map(model => ({
    providerId: provider.id, name: provider.name, model, key: JSON.stringify([provider.id, model]),
  })))
  const selected = options.find(option => option.key === choice)
    ?? options.find(option => option.providerId === preferred?.providerId && option.model === preferred?.model) ?? options[0]

  useLayoutEffect(() => {
    const dialog = modal.current
    const canvas = dialog?.closest('.canvas-fullscreen')
    if (!dialog || !canvas) return
    const measure = () => {
      const { left, top, width, height } = canvas.getBoundingClientRect()
      setViewport({ left, top, width, height })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(canvas)
    dialog.showModal()
    return () => observer.disconnect()
  }, [])

  useLayoutEffect(() => {
    if (!imageUrl) void ensureImage(path).catch(() => setLoadFailed(true))
  }, [ensureImage, imageUrl, path])

  const editingIndex = active?.index
  useLayoutEffect(() => { if (editingIndex !== undefined) areaInput.current?.focus({ preventScroll: true }) }, [editingIndex])

  function readPoint(event: PointerEvent<HTMLButtonElement>): Point {
    const { left, top, width, height } = event.currentTarget.getBoundingClientRect()
    const bound = (value: number) => Math.max(0, Math.min(1, value))
    return { x: bound((event.clientX - left) / width), y: bound((event.clientY - top) / height) }
  }

  function closeEditor() {
    setActive(undefined)
    setValidation('')
    requestAnimationFrame(() => surface.current?.focus({ preventScroll: true }))
  }

  function clearGesture() {
    gesture.current = undefined
    setPreview(undefined)
  }

  const confirmRegion = () => {
    if (!active?.text.trim()) return
    const next = { box: active.box, text: active.text.trim() }
    setRegions(current => active.index === current.length ? [...current, next] : current.map((item, i) => i === active.index ? next : item))
    closeEditor()
  }

  const formWidth = Math.max(0, Math.min(300, viewport.width - 24))
  const [editorPosition, setEditorPosition] = useState<Point>()
  const activeBox = active?.box
  useLayoutEffect(() => {
    const picture = image.current, edit = editForm.current, parent = modal.current, field = stage.current
    if (!activeBox || !picture || !edit || !parent || !field) return
    const measure = () => {
      const rect = picture.getBoundingClientRect(), origin = parent.getBoundingClientRect()
      const right = rect.left - origin.left + (activeBox.x + activeBox.width) * rect.width + 10
      const left = rect.left - origin.left + activeBox.x * rect.width - formWidth - 10
      const y = rect.top - origin.top + activeBox.y * rect.height
      const preferLeft = right + formWidth + 12 > viewport.width && left >= 12
      setEditorPosition({
        x: Math.max(12, Math.min(preferLeft ? left : right, viewport.width - formWidth - 12)),
        y: Math.max(56, Math.min(y, viewport.height - edit.offsetHeight - 12)),
      })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(field)
    observer.observe(edit)
    return () => observer.disconnect()
  }, [activeBox, formWidth, viewport.width, viewport.height])

  function submit() {
    if (!selected || !dimensions || action.busy) return
    if (active) {
      setValidation('请先确认当前区域的修改要求')
      areaInput.current?.focus()
      return
    }
    if (!globalPrompt.trim() && !regions.length) {
      setValidation('请填写整图修改要求或框选区域')
      return
    }
    setValidation('')
    void action.run(async () => {
      const { width, height } = dimensions
      const px = (ratio: number, edge: number) => Math.round(ratio * edge)
      const regionalPrompts = regions.map(({ box, text }, index) =>
        `区域 ${index + 1}（左 ${px(box.x, width)}，上 ${px(box.y, height)}，右 ${px(box.x + box.width, width)}，下 ${px(box.y + box.height, height)}）：${text}`)
      const prompt = [`按要求编辑输入图，原图尺寸 ${width} × ${height}。`, ...regionalPrompts,
        globalPrompt.trim() && `整图要求：${globalPrompt.trim()}`, '保留其余内容和构图，输出完整图片。'].filter(Boolean).join('\n')
      await onSubmit({ providerId: selected.providerId, model: selected.model, prompt, size: sizeForEdit(resolution, dimensions), aspectRatio: width / height,
        mask: !globalPrompt.trim() && regions.length ? regions.map(region => region.box) : undefined })
      modal.current?.close()
    })
  }

  return <dialog ref={modal} className="canvas-smart-edit nodrag nopan nowheel" aria-label="智能改图"
    style={{ left: viewport.left, top: viewport.top, width: viewport.width, height: viewport.height }}
    aria-busy={action.busy} onClose={onClose} onCancel={event => {
      if (action.busy || active) event.preventDefault()
      if (!action.busy && active) closeEditor()
    }} onKeyDown={event => event.stopPropagation()}>
    <header className="smart-edit-top">
      <div className="smart-edit-hint"><IconImageTool tool="repair" size={16} />拖动框选区域
        <button type="button" aria-label="清空全部区域" title="清空全部区域" disabled={action.busy || (!regions.length && !active)}
          onClick={() => { setRegions([]); closeEditor() }}><IconImageTool tool="eraser" size={14} /></button>
      </div>
      <button type="button" autoFocus className="smart-edit-close" aria-label="关闭智能改图" disabled={action.busy}
        onClick={() => modal.current?.close()}><IconX size={18} /></button>
    </header>

    <div ref={stage} className="smart-edit-stage">
      {imageUrl && !loadFailed ? <div ref={image} className="smart-edit-image">
        <img src={imageUrl} alt="智能改图原图" draggable={false}
          style={{ maxWidth: viewport.width * .88, maxHeight: Math.max(100, viewport.height - 300) }}
          onError={() => setLoadFailed(true)}
          onLoad={event => setDimensions({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })} />
        <button type="button" ref={surface} className="smart-edit-surface" aria-label="在原图框选区域，按回车从中心添加"
          disabled={action.busy || Boolean(active)} onClick={event => {
            if (event.detail === 0) {
              setValidation('')
              setActive({ index: regions.length, box: { x: .2, y: .2, width: .6, height: .6 }, text: '' })
            }
          }} onPointerDown={event => {
            if (event.button !== 0 || !event.isPrimary) return
            gesture.current = { id: event.pointerId, point: readPoint(event) }
            event.currentTarget.setPointerCapture(event.pointerId)
          }} onPointerMove={event => {
            if (gesture.current?.id === event.pointerId) setPreview(selectionBox(gesture.current.point, readPoint(event)))
          }} onPointerUp={event => {
            if (gesture.current?.id !== event.pointerId) return
            const box = selectionBox(gesture.current.point, readPoint(event))
            const { width, height } = event.currentTarget.getBoundingClientRect()
            clearGesture()
            if (box.width * width < 6 || box.height * height < 6) return
            setValidation('')
            setActive({ index: regions.length, box, text: '' })
          }} onPointerCancel={clearGesture} onLostPointerCapture={clearGesture} />
        {regions.map((region, index) => active?.index !== index && <button type="button" key={index}
          aria-label={`编辑区域 ${index + 1}`} title={region.text} disabled={action.busy || Boolean(active)}
          className="smart-edit-mark is-confirmed" style={displayBox(region.box)} onClick={() => setActive({ ...region, index })}>
          <span>{index + 1}</span>
        </button>)}
        {(active || preview) && <div aria-hidden="true" className="smart-edit-mark" style={displayBox(active?.box ?? preview!)}>
          <span>{(active?.index ?? regions.length) + 1}</span>
        </div>}
      </div> : <p className="smart-edit-image-status" role="status">{loadFailed ? '无法读取原图' : '正在加载原图…'}</p>}
    </div>

    {active && <section ref={editForm} className="smart-edit-region-editor" aria-labelledby={regionLabel}
      style={{ width: formWidth, left: editorPosition?.x, top: editorPosition?.y }}>
      <div><strong id={regionLabel}>区域 {active.index + 1}</strong>
        <button type="button" aria-label="取消区域编辑" onClick={closeEditor}>取消</button></div>
      <textarea ref={areaInput} value={active.text} placeholder="这一区域怎么改？例如：换成红色" aria-label="区域修改要求"
        onChange={event => setActive({ ...active, text: event.target.value })} onKeyDown={event => {
          if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); confirmRegion() }
        }} />
      <div>
        <button type="button" onClick={() => { setRegions(current => current.filter((_, index) => index !== active.index)); closeEditor() }}>删除区域</button>
        <button type="button" className="smart-edit-confirm" aria-label="确认区域修改" onClick={confirmRegion}><IconCheck size={13} />确认</button>
      </div>
    </section>}

    <form className="smart-edit-composer" onSubmit={event => { event.preventDefault(); submit() }}>
      {!!regions.length && <div className="smart-edit-chips" aria-label="已确认区域">
        {regions.map((region, index) => <button type="button" key={index} disabled={Boolean(active) || action.busy}
          onClick={() => setActive({ ...region, index })}>区域 {index + 1} · {region.text}</button>)}
      </div>}
      <div className="smart-edit-prompt">
        <textarea name="prompt" placeholder="补充整图修改要求（可选）" aria-label="整图修改要求" value={globalPrompt} disabled={action.busy}
          onChange={event => { setGlobalPrompt(event.target.value); setValidation('') }} />
        <button type="submit" disabled={!selected || !dimensions || action.busy}>
          <IconImageTool tool="diagonalArrow" size={13} />{action.busy ? '正在提交…' : '发送改图'}
        </button>
      </div>
      <div className="smart-edit-fields">
        <label>模型<select name="model" aria-label="智能改图模型" title={selected?.name} value={selected?.key ?? ''}
          disabled={!options.length || action.busy} onChange={event => setChoice(event.target.value)}>
          {!options.length && <option value="">请选择支持图片编辑的模型</option>}
          {options.map(option => <option key={option.key} title={option.name} value={option.key}>{option.model}</option>)}
        </select></label>
        <label>分辨率<select name="resolution" aria-label="智能改图分辨率" value={resolution} disabled={action.busy}
          onChange={event => setResolution(event.target.value as Resolution)}>
          {Object.entries(resolutions).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
        <span>输出 1 张</span>
      </div>
      <div className="smart-edit-feedback">
        <NodeError error={validation || action.error} />
        {!validation && !action.error && <span role="status">{active ? '填写这一区域的修改要求，确认后可继续框选。'
          : regions.length ? `已确认 ${regions.length} 条修改，可点击条目编辑，发送后统一生成。`
            : '在图片上拖动框选区域，也可直接输入整图修改要求。'}</span>}
      </div>
    </form>
  </dialog>
}
