import { memo, useEffect, useId, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react'
import { Handle, Position } from '@xyflow/react'
import { api, type CanvasRegion } from '../api'
import { CANVAS_PREVIEW_THUMB_EDGE } from '../canvasPreviewLoader'
import { IconCheck, IconCube, IconImage, IconImageTool, IconPalette } from '../components/NavIcons'
import { ProviderSelectOptions } from '../components/ProviderSelectOptions'
import { useWorkbench } from '../store'
import type { PromptTemplate, Provider } from '../types'
import { canvasFileKind, fileName, portType } from './canvasNodePorts'
import { DEFAULT_CAMERA, useNodeAction, type Camera, type Table } from './canvasNodeData'
import { CanvasMagneticAddButton } from './CanvasMagneticAddButton'
import { CanvasZoomImage } from './CanvasZoomImage'
import { asPickerPromptTemplates } from './promptLibraryData'
import { sortPromptTemplates, usePromptLibraryPrefs } from './promptLibraryPrefs'

export type NodePatch = (patch: Record<string, unknown>, undoable?: boolean) => void
export type ConnectedInputs = Record<string, string[]>
export type ModelConfig = { providerId?: string; model?: string }
export type CanvasSelectionMedia = 'image' | 'image-or-video' | 'video' | 'media'
export type PickCanvasImages = (
  paths: string[], limit: number, onApply: (paths: string[]) => void, media?: CanvasSelectionMedia,
) => void

const EMPTY_TABLE: Table = { columns: ['字段', '内容'], rows: [['', '']] }

function parseTable(text: string): Table {
  const first = text.split(/\r?\n/, 1)[0]
  const delimiter = first.includes('\t') ? '\t' : first.includes(',') ? ',' : null
  if (!delimiter) return { columns: ['内容'], rows: text.split(/\r?\n/).filter(Boolean).slice(0, 500).map(line => [line]) }
  const matrix: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let index = 0; index < text.length; index++) {
    const char = text[index]
    if (char === '"') {
      if (quoted && text[index + 1] === '"') { cell += '"'; index++ }
      else if (quoted || cell === '') quoted = !quoted
      else cell += char
    } else if (char === delimiter && !quoted) {
      row.push(cell)
      cell = ''
    } else if (char === '\n' && !quoted) {
      matrix.push([...row, cell.replace(/\r$/, '')])
      row = []
      cell = ''
    } else cell += char
  }
  if (quoted) throw new Error('表格中的引号未闭合，请检查 CSV 或 TSV 文件')
  if (row.length || cell) matrix.push([...row, cell.replace(/\r$/, '')])
  const columns = (matrix.shift() ?? ['内容']).slice(0, 30).map((column, index) => column.trim() || `列 ${index + 1}`)
  return { columns, rows: matrix.slice(0, 500).map(cells => columns.map((_, index) => cells[index] ?? '')) }
}

export function ModelFields({ label, providers, value, onChange, modelsFor, layout, labels }: {
  label: string
  providers: Provider[]
  value: ModelConfig
  onChange: (value: ModelConfig) => void
  modelsFor?: (provider: Provider) => string[]
  layout?: 'rows' | 'compact'
  labels?: [platform: string, model: string]
}) {
  const active = providers.find(provider => provider.id === value.providerId) ?? providers[0]
  const models = active ? (modelsFor?.(active) ?? active.models) : []
  const picked = active?.id === value.providerId ? value.model : undefined
  const [platformLabel, modelLabel] = labels ?? (layout === 'rows' ? ['API 平台', '模型'] : [`${label}平台`, `${label}模型`])
  return <div className={`canvas-tool-fields ${layout ? `canvas-model-${layout}` : ''}`}>
    <label><span>{platformLabel}</span><select aria-label={platformLabel} value={active?.id ?? ''} disabled={!providers.length} onChange={event => {
      const provider = providers.find(item => item.id === event.target.value)
      if (provider) onChange({ providerId: provider.id, model: (modelsFor?.(provider) ?? provider.models)[0] ?? '' })
    }}>
      {!active && <option value="">在 API 设置中添加</option>}
      <ProviderSelectOptions providers={providers} />
    </select></label>
    <label><span>{modelLabel}</span>{models.length || modelsFor ? <select aria-label={modelLabel} value={models.includes(picked ?? '') ? picked : models[0] ?? ''}
      disabled={!active} onChange={event => onChange({ providerId: active?.id, model: event.target.value })}>
      {models.map(model => <option key={model}>{model}</option>)}
    </select> : <input aria-label={modelLabel} disabled={!active} value={picked ?? ''}
      onChange={event => onChange({ providerId: active?.id, model: event.target.value })} />}</label>
  </div>
}

export function NodeChoices<T extends string>({ label, values, value, onChange, display, disabled }: {
  label: string; values: readonly T[]; value: T; onChange: (value: T) => void; display?: (value: T) => string; disabled?: boolean
}) {
  return <div className="canvas-node-choices" role="group" aria-label={label}>
    {values.map(item => <button type="button" key={item} aria-pressed={item === value} disabled={disabled}
      onClick={() => onChange(item)}>{display ? display(item) : item}</button>)}
  </div>
}

export function NodePorts({ inputs, outputs, labels, onAddImageOutput, imageOutputTop, separateOutputShortcut }: {
  inputs: string[]; outputs: string[]; labels?: Record<string, string>
  onAddImageOutput?: (x: number, y: number, sourceHandle?: string) => void
  imageOutputTop?: number
  separateOutputShortcut?: string
}) {
  const defaultLabels: Record<string, string> = {
    image: '图片', prompt: '文本', video: '视频', audio: '音频', file: '文档',
    media: '图片、视频或音频', table: '文本或表格数据', mixed: '内容',
    'paint-input': '图片或提示词', 'prompt-input': '文本或图片',
    'chat-input': '文本、图片或文件', 'fusion-input': '原图或局部修改图',
    'video-input': '提示词、图片、视频或音频',
  }
  return <>
    {inputs.map((id, index) => <Handle key={id} id={id} type="target" position={Position.Left}
      title={`输入${labels?.[id] ?? defaultLabels[id] ?? defaultLabels[portType(id) ?? ''] ?? id}`}
      style={{ top: `${(index + 1) / (inputs.length + 1) * 100}%` }} className="xm-handle" />)}
    {outputs.map((id, index) => {
      const add = onAddImageOutput && (outputs.length === 1 || id === 'image' || id === 'mixed') ? onAddImageOutput : undefined
      const top = (id === 'image' || outputs.length === 1 ? imageOutputTop : undefined) ?? `${(index + 1) / (outputs.length + 1) * 100}%`
      const separateShortcut = id === separateOutputShortcut
      return <Handle key={id} id={id} type="source" position={Position.Right}
        title={`输出${defaultLabels[id] ?? defaultLabels[portType(id) ?? ''] ?? id}`}
        style={{ top }} className={add && !separateShortcut ? 'xm-handle canvas-output-shortcut' : 'xm-handle'}>
        {add && <CanvasMagneticAddButton ariaLabel="添加下游节点"
          zoneClassName={separateShortcut ? 'canvas-output-shortcut-zone' : undefined}
          onClick={event => {
            event.stopPropagation()
            const point = event.currentTarget.getBoundingClientRect()
            add(point.right + 24, point.top + point.height / 2, id)
          }} />}
      </Handle>
    })}
  </>
}

export function NodeError({ error }: { error?: string }) {
  return error ? <div role="status" className="canvas-node-error">{error}</div> : null
}

export function NumberField({ label, value, min, max, onChange, step = 1 }: {
  label: string; value: number; min: number; max?: number; onChange: (value: number) => void; step?: number
}) {
  const [draft, setDraft] = useState<string>()
  return <label>{label}<input type="number" min={min} max={max} step={step} value={draft ?? value}
    onChange={event => {
      setDraft(event.currentTarget.value)
      const next = event.currentTarget.valueAsNumber
      if (Number.isFinite(next) && event.currentTarget.validity.valid) onChange(next)
    }}
    onBlur={() => setDraft(undefined)} /></label>
}

export const NodeImage = memo(function NodeImage({ path, label, canDrag, onLoad, style, decoding = 'async', thumbnail = false }: {
  path?: string; label: string; canDrag?: boolean; onLoad?: (width: number, height: number) => void
  style?: CSSProperties; decoding?: 'sync' | 'async' | 'auto'; thumbnail?: boolean
}) {
  const preview = useWorkbench(state => path ? state.canvasPreviewCache[path] : undefined)
  const fallback = useWorkbench(state => path ? state.imageCache[path] : undefined)
  const ensure = useWorkbench(state => state.ensureCanvasPreview)
  const placeholder = useRef<HTMLSpanElement>(null)
  const url = preview?.url ?? fallback
  useEffect(() => {
    if (!path) return
    if (!thumbnail) {
      void ensure(path)
      return
    }
    if (preview) return
    const tile = placeholder.current?.parentElement
    const load = () => void ensure(path, 'image', { maxEdge: CANVAS_PREVIEW_THUMB_EDGE, priority: 'high' })
    if (!tile) return load()
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return
      observer.disconnect()
      load()
    }, { rootMargin: '220px' })
    observer.observe(tile)
    return () => observer.disconnect()
  }, [path, ensure, thumbnail, preview])
  if (!path) return null
  if (!url) return <span ref={placeholder} title={path}>{fileName(path)}</span>
  const props = {
    className: 'canvas-tool-image', src: url, alt: label, draggable: false, decoding, style,
    'data-original-image': path, 'data-canvas-image': canDrag ? path : undefined,
    onLoad: onLoad ? (event: React.SyntheticEvent<HTMLImageElement>) => onLoad(
      preview?.width ?? event.currentTarget.naturalWidth,
      preview?.height ?? event.currentTarget.naturalHeight,
    ) : undefined,
  }
  return thumbnail ? <CanvasZoomImage key={path} path={path} preview={preview} {...props} /> : <img {...props} />
})

export function NodeMedia({ path, inline = false, play = false, videoSize }: {
  path: string; inline?: boolean; play?: boolean; videoSize?: { width: number; height: number }
}) {
  const [media, setMedia] = useState<{ path: string; url?: string; error?: string }>()
  const [playbackError, setPlaybackError] = useState<string>()
  const action = useNodeAction()
  const kind = canvasFileKind(path)
  useEffect(() => {
    if (kind !== 'video' && kind !== 'audio') return
    let loadedUrl = ''
    let cancelled = false
    void api.readCanvasMedia(path).then(bytes => {
      if (cancelled) return
      const extension = path.split('.').at(-1)?.toLowerCase()
      const type = ({ mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mkv: 'video/x-matroska',
        mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', aac: 'audio/aac', ogg: 'audio/ogg', flac: 'audio/flac' } as Record<string, string>)[extension ?? '']
      loadedUrl = URL.createObjectURL(new Blob([bytes], { type }))
      setMedia({ path, url: loadedUrl })
    }).catch(error => { if (!cancelled) setMedia({ path, error: String(error) }) })
    return () => {
      cancelled = true
      if (loadedUrl) URL.revokeObjectURL(loadedUrl)
    }
  }, [kind, path])
  const current = media?.path === path ? media : undefined
  const error = current?.error || (playbackError === path ? '无法在节点中预览，请用系统播放器打开。' : undefined)
  return <div className="canvas-node-tools">
    {kind === 'video' && current?.url && !error && <video controls src={current.url} aria-label={fileName(path)}
      width={videoSize?.width} height={videoSize?.height} autoPlay={play} playsInline={play}
      onError={() => setPlaybackError(path)} />}
    {kind === 'audio' && current?.url && <audio controls src={current.url} aria-label={fileName(path)} />}
    {inline && !current && <span role="status">正在读取成片…</span>}
    {(!inline || error) && <button type="button" title={path}
      onClick={() => void action.run(() => api.openCanvasFile(path))}>打开 {fileName(path)}</button>}
    <NodeError error={action.error || error} />
  </div>
}

export function ImageSlots({ slots, connected, local, patch, canDrag, layout, limits, previewPaths, onPickCanvasImages }: {
  slots: [string, string][]; connected: ConnectedInputs; local?: ConnectedInputs; patch: NodePatch; canDrag?: boolean
  layout?: 'preview' | 'compact' | 'render' | 'batch' | 'fusion'
  limits?: Record<string, number>
  previewPaths?: Record<string, string | undefined>
  onPickCanvasImages?: PickCanvasImages
}) {
  const action = useNodeAction()
  return <div className={`stack canvas-image-slots ${layout ? `is-${layout}` : ''}`}>
    {slots.map(([key, label]) => {
      const links = connected[key] ?? []
      const paths = links.length ? links : local?.[key] ?? []
      const preview = previewPaths?.[key] ?? paths[0]
      const limit = limits?.[key]
      const visual = layout === 'preview' || layout === 'fusion'
      const apply = (selected: string[]) => patch({ slotPaths: { ...local, [key]: selected } })
      const pick = () => void action.run(async () => {
        const selected = await api.pickImageFiles(limit !== 1)
        if (limit && selected.length > limit) throw new Error(`${label}最多选 ${limit} 张图片，请重新选择`)
        if (selected.length) apply(selected)
      })
      const choose = () => onPickCanvasImages ? onPickCanvasImages(paths, limit ?? 20, apply) : pick()
      if (layout === 'batch') return <div className="canvas-image-slot" key={key}>
        <Handle id={key} type="target" position={Position.Left} title={`输入${label}`} className="xm-handle canvas-role-port" />
        <div className="canvas-tool-row canvas-clone-slot-heading">
          <div className="canvas-paired-slot-label"><strong>{label}</strong>
            <small>{paths.length} 张</small></div>
          {!links.length && <button type="button" className="canvas-slot-pick" aria-label={`${paths.length ? '更换' : '添加'}${label}`}
            disabled={action.busy} onClick={choose}>
            ＋ {paths.length ? '更换' : '添加'}
          </button>}
        </div>
        {!!paths.length && <div className="canvas-tool-thumbs">
          {paths.map((path, index) => <NodeImage key={`${path}/${index}`} path={path} label={label} canDrag={canDrag} />)}
        </div>}
      </div>
      if (layout === 'render') {
        const required = key === 'image'
        return <div className={`canvas-image-slot ${required && !paths.length ? 'is-required' : ''}`} key={key}>
          <Handle id={key} type="target" position={Position.Left} title={`输入${label}`} className="xm-handle canvas-role-port" />
          <div className="canvas-render-slot-heading">
            {key === 'image:style' ? <IconPalette size={14} /> : <IconCube size={14} />}
            <strong>{label}</strong>
            <span>{required ? '必填' : '可选'} · {paths.length}/{limit}</span>
          </div>
          <div className="canvas-tool-row canvas-render-slot-items">
            {paths.map((path, index) => <NodeImage key={`${path}/${index}`} path={path} label={label} canDrag={canDrag} />)}
            {!links.length && <button type="button" aria-label={`${paths.length ? '更换' : '添加'}${label}`} disabled={action.busy}
              onClick={choose}>＋ {paths.length ? '更换' : '添加'}</button>}
          </div>
        </div>
      }
      return <div className="canvas-image-slot" key={key}>
        <div className="canvas-tool-row">
          <strong>{label}</strong>
          {layout !== 'fusion' && layout !== 'preview' && <span className="muted">{limit ? `${paths.length}/${limit}` : `${paths.length} 张`}</span>}
          {!links.length && (!visual || !!paths.length) && <button type="button" className="canvas-slot-pick"
            aria-label={`${paths.length ? '更换' : '添加'}${label}`} disabled={action.busy} onClick={choose}>
            {layout === 'compact' ? '+' : paths.length ? '更换' : '添加图片'}
          </button>}
          {!!paths.length && !links.length && <button type="button" aria-label={`清空${label}`}
            onClick={() => patch({ slotPaths: { ...local, [key]: [] } })}>清空</button>}
        </div>
        {!!paths.length && <div className="canvas-tool-thumbs">
          {(visual ? [preview] : paths.slice(0, 8)).map(path =>
            path && <NodeImage key={path} path={path} label={label} canDrag={canDrag} />)}
        </div>}
        {visual && !paths.length && <button type="button" className="canvas-slot-empty" aria-label={`添加${label}`}
          disabled={action.busy} onClick={choose}>
          {layout === 'fusion' ? <><IconImage size={20} /><span>待连接</span></>
            : <><span>添加图片</span><small>也可连接画布上的图片节点</small></>}
        </button>}
      </div>
    })}
    <NodeError error={action.error} />
  </div>
}

type NodeDialogFrameProps = {
  title: string; children: ReactNode; className?: string
  onOpenChange?: (open: boolean) => void; actions?: ReactNode
  closeIcon?: boolean
  heading?: ReactNode
}

export function NodeDialogFrame({ dialog, title, children, className, onOpenChange, actions, closeIcon, heading }:
  NodeDialogFrameProps & { dialog: RefObject<HTMLDialogElement | null> }) {
  const headingId = useId()
  return <dialog ref={dialog} aria-labelledby={headingId} className={`canvas-node-edit-dialog nodrag nopan nowheel ${className ?? ''}`}
    onKeyDown={event => event.stopPropagation()} onClose={() => onOpenChange?.(false)}>
    <header>{heading ? <div className="canvas-node-edit-heading"><h2 id={headingId}>{title}</h2>{heading}</div> : <h2 id={headingId}>{title}</h2>}
      <div className="canvas-tool-row">{actions}
        <form method="dialog"><button type="submit" aria-label="关闭">{closeIcon ? '×' : '关闭'}</button></form>
      </div></header>
    {children}
  </dialog>
}

export function NodeDialog({ button, disabled, icon, iconOnly, triggerClassName, ...frame }: NodeDialogFrameProps & {
  button: string; disabled?: boolean; icon?: ReactNode; iconOnly?: boolean; triggerClassName?: string
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  return <>
    <button type="button" disabled={disabled} className={triggerClassName} aria-label={iconOnly ? button : undefined}
      title={iconOnly ? button : undefined} aria-haspopup="dialog" onClick={() => {
      dialog.current?.showModal()
      frame.onOpenChange?.(true)
    }}>{icon}{!iconOnly && button}</button>
    <NodeDialogFrame dialog={dialog} {...frame} />
  </>
}

export function CanvasTemplatePicker({ label, templates, onUse, icon, iconOnly, triggerClassName }: {
  label: string; templates: PromptTemplate[]; onUse: (text: string) => void
  icon?: ReactNode; iconOnly?: boolean; triggerClassName?: string
}) {
  const [query, setQuery] = useState('')
  const prefs = usePromptLibraryPrefs()
  const merged = sortPromptTemplates(
    asPickerPromptTemplates(templates, prefs.builtinFavoriteIds).map((item) => ({
      ...item,
      negativeBody: item.negativeBody ?? '',
      category: item.category ?? '',
      favorite: Boolean(item.favorite),
      builtin: item.id.startsWith('builtin-'),
    })),
    prefs.templateOrder,
  )
  const search = query.trim().toLocaleLowerCase()
  const matches = merged.filter(template => [template.title, template.category ?? '', ...template.tags, template.body]
    .some(value => value.toLocaleLowerCase().includes(search)))
  return <NodeDialog title="提示词模板库" button={label} icon={icon} iconOnly={iconOnly} triggerClassName={triggerClassName}>
    <div className="canvas-node-tools">
      <label>搜索模板<input type="search" value={query} autoFocus
        onChange={event => setQuery(event.target.value)} placeholder="标题、标签或正文" /></label>
      <div className="paint-template-list">
        {matches.map(template => <details key={template.id}>
          <summary>{template.favorite ? '★ ' : ''}{template.title}</summary>
          <pre>{template.body}</pre>
          <form method="dialog"><button type="submit" onClick={() => onUse(template.body)}>使用模板</button></form>
        </details>)}
        {!matches.length && <p>{merged.length ? '没有匹配的提示词模板' : '提示词库里还没有模板'}</p>}
      </div>
    </div>
  </NodeDialog>
}

export function CanvasTable({ table = EMPTY_TABLE, upstreamText, files, patch }: {
  table?: Table; upstreamText: string; files: string[]; patch: NodePatch
}) {
  const action = useNodeAction()
  const source = files.find(path => /\.(txt|csv|tsv)$/i.test(path))
  return <>
    <div className="canvas-table-heading"><strong>多维表格</strong>
      <span>{table.rows.length} 行 · {table.columns.length} 列</span></div>
    <div className="canvas-table-scroll nowheel">
      <table aria-label="多维表格数据" style={{ minWidth: table.columns.length * 90 }}>
        <thead><tr>{table.columns.map((name, column) => <th key={column} scope="col"><input aria-label={`第 ${column + 1} 列名称`} value={name}
          readOnly={action.busy}
          onChange={event => patch({ table: { ...table, columns: table.columns.map((current, index) => index === column ? event.target.value : current) } })} /></th>)}</tr></thead>
        <tbody>{table.rows.map((cells, row) => <tr key={row}>{table.columns.map((name, column) => <td key={column}>
          <input aria-label={`第 ${row + 1} 行，${name || column + 1}`} value={cells[column] ?? ''}
            readOnly={action.busy}
            onChange={event => patch({ table: { ...table, rows: table.rows.map((current, index) => index === row
              ? table.columns.map((_, i) => i === column ? event.target.value : current[i] ?? '') : current) } })} />
        </td>)}</tr>)}</tbody>
      </table>
    </div>
    <div className="canvas-tool-row">
      <button type="button" aria-label="添加行" disabled={action.busy || table.rows.length >= 500}
        onClick={() => patch({ table: { ...table, rows: [...table.rows, table.columns.map(() => '')] } })}>＋ 行</button>
      <button type="button" aria-label="添加列" disabled={action.busy || table.columns.length >= 30}
        onClick={() => patch({ table: { ...table, columns: [...table.columns, `字段${table.columns.length + 1}`] } })}>＋ 列</button>
      <button type="button" disabled={action.busy || !table.rows.length}
        onClick={() => patch({ table: { ...table, rows: table.rows.slice(0, -1) } })}>删除末行</button>
      {!!(source || upstreamText) && <button type="button" disabled={action.busy} onClick={() => void action.run(async () => {
        const text = source ? await api.readCanvasTableFile(source) : upstreamText
        if (!text.trim()) throw new Error('上游没有可导入的文字或表格内容')
        patch({ table: parseTable(text) })
      })}>{action.busy ? '正在导入…' : '导入上游数据'}</button>}
    </div>
    <NodeError error={action.error} />
  </>
}

const CAMERA_INPUTS = [
  { key: 'pitch', label: '俯仰角', name: 'Pitch', min: -85, max: 85, step: 0.5 },
  { key: 'yaw', label: '偏航角', name: 'Yaw', min: -180, max: 180, step: 0.5 },
  { key: 'distance', label: '距离', name: 'Distance', min: 1.4, max: 18, step: 0.1 },
  { key: 'fov', label: '视野角', name: 'FOV', min: 18, max: 120, step: 0.5 },
  { key: 'roll', label: '翻滚角', name: 'Roll', min: -45, max: 45, step: 0.5 },
] as const

function wrapCameraYaw(value: number) {
  return value >= -180 && value <= 180 ? value : ((value + 180) % 360 + 360) % 360 - 180
}

export function CameraTool({ path, camera, patch, view, onPickReference }: {
  path?: string; camera?: Camera; patch: NodePatch; view?: string; onPickReference: () => void
}) {
  const values = { ...DEFAULT_CAMERA, ...camera }
  const start = useRef<{ x: number; y: number; pitch: number; yaw: number } | null>(null)
  const scale = 6.5 / values.distance * 50 / values.fov
  const preview = <div className={`canvas-camera-preview ${view === 'third' ? 'third-person' : ''}`}
    onPointerDown={event => {
      if (!event.isPrimary || event.button !== 0) return
      event.currentTarget.setPointerCapture(event.pointerId)
      start.current = { x: event.clientX, y: event.clientY, pitch: values.pitch, yaw: values.yaw }
    }}
    onPointerMove={event => {
      if (!start.current) return
      patch({ camera: { ...values, pitch: Math.round(Math.max(-85, Math.min(85, start.current.pitch + (event.clientY - start.current.y) / 2))),
        yaw: wrapCameraYaw(Math.round(start.current.yaw + (event.clientX - start.current.x) / 2)) } })
    }} onLostPointerCapture={() => { start.current = null }}
    onWheel={event => patch({ camera: { ...values, distance: Math.round(Math.max(1.4, Math.min(18, values.distance + Math.sign(event.deltaY) * 0.4)) * 10) / 10 } })}>
    {path ? <div style={{ transform: `perspective(700px) scale(${Math.min(3, scale)}) rotateZ(${values.roll}deg) rotateX(${values.pitch}deg) rotateY(${values.yaw}deg)` }}><NodeImage path={path} label="视角参考图" /></div>
      : <div className="canvas-camera-stage-empty">
          <div className="canvas-camera-stage-plane"
            style={{ transform: `perspective(700px) scale(${Math.min(1.6, Math.max(0.5, scale * 0.72))}) rotateZ(${values.roll}deg) rotateX(${values.pitch}deg) rotateY(${values.yaw}deg)` }} />
          <span>请先连接参考图像，当前显示为空场景</span>
        </div>}
  </div>
  return <>
    <div className="canvas-camera-card-preview">
      {path ? <NodeImage path={path} label="视角参考图" /> : <span className="canvas-camera-empty"><IconImage size={24} />等待连接参考图像</span>}
      <button type="button" className="canvas-camera-reference" onClick={onPickReference}><IconImageTool tool="camera" size={12} />参考图</button>
    </div>
    <NodeDialog title="编辑视角" button="编辑视角" className="canvas-camera-dialog" closeIcon
      heading={<span className="camera-dialog-caption">CAINFLOW CAMERA CONTROL</span>} icon={<IconImageTool tool="camera" size={15} />}>
      <div className="canvas-camera-layout">
        <div>{preview}<p className="camera-preview-tip">拖拽调整水平 / 垂直视角，滚轮调整距离</p></div>
        <div className="canvas-node-tools canvas-camera-controls">
          <div className="canvas-camera-mode">
            <span>预览模式</span>
            <NodeChoices label="预览模式" values={['第一人称', '第三人称']} value={view === 'third' ? '第三人称' : '第一人称'}
              onChange={value => patch({ cameraView: value === '第三人称' ? 'third' : 'first' })} />
          </div>
          {CAMERA_INPUTS.map(({ key, label, name, min, max, step }) => <div className="canvas-camera-setting" key={key}>
            <div className="canvas-tool-row"><strong>{label} {name}</strong><small>
              {key === 'distance' ? `${min} – ${max}` : `${min}° – ${max}°`}</small></div>
            <div className="canvas-camera-adjust">
              <input aria-label={label} type="range" min={min} max={max} step={step} value={values[key]}
                onChange={event => patch({ camera: { ...values, [key]: event.target.valueAsNumber } })} />
              <input aria-label={`${label}数值`} type="number" min={min} max={max} step={step} defaultValue={values[key]}
                key={values[key]} onBlur={event => {
                  const value = event.currentTarget.valueAsNumber
                  const next = !Number.isFinite(value) ? values[key] : key === 'yaw'
                    ? wrapCameraYaw(value) : Math.min(max, Math.max(min, value))
                  if (next !== values[key]) patch({ camera: { ...values, [key]: next } })
                  event.currentTarget.value = String(next)
                }} onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur() }} />
            </div>
          </div>)}
          <div className="canvas-tool-row camera-dialog-actions">
            <button type="button" onClick={() => patch({ camera: DEFAULT_CAMERA, cameraView: 'first' })}>
              <IconImageTool tool="undo" size={13} />重置</button>
            <form method="dialog"><button type="submit" className="primary"><IconCheck size={13} />完成</button></form>
          </div>
          <p className="camera-dialog-help"><IconImageTool tool="info" size={14} />
            2.5D 预览用于辅助构图。相机提示词已内置，实际生图由下游绘画节点完成。
          </p>
        </div>
      </div>
    </NodeDialog>
    <div className="canvas-tool-readout">{CAMERA_INPUTS.map(({ key, label, name }) => <div key={key}>
      <small>{key === 'fov' || key === 'roll' ? name : `${label.replace(/角$/, '')} ${name}`}</small>
      <strong>{values[key]}{key === 'distance' ? '' : '°'}</strong>
    </div>)}</div>
    <div className="canvas-camera-callout"><IconImageTool tool="camera" size={13} />相机提示词已内置，下游绘画节点自动使用</div>
    <div className="canvas-camera-footer">连接参考图像<span>连接下游绘画节点或提示词节点</span></div>
  </>
}

export function RegionPicker({ path, value, onChange, pixels }: {
  path: string; value?: CanvasRegion; onChange: (region: CanvasRegion | null) => void; pixels?: boolean
}) {
  const url = useWorkbench(state => state.imageCache[path])
  const ensure = useWorkbench(state => state.ensureImageUrl)
  const start = useRef<{ x: number; y: number } | null>(null)
  const [draft, setDraft] = useState<CanvasRegion>()
  const [dimensions, setDimensions] = useState<{ path: string; width: number; height: number }>()
  useEffect(() => { void ensure(path) }, [path, ensure])
  const imageSize = dimensions?.path === path ? dimensions : undefined
  const region = draft ?? value
  const at = (event: React.PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    return { x: Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)) }
  }
  const bounds = (event: React.PointerEvent<HTMLDivElement>) => {
    const end = at(event)
    const begin = start.current ?? end
    return { x: Math.min(begin.x, end.x), y: Math.min(begin.y, end.y), width: Math.abs(begin.x - end.x), height: Math.abs(begin.y - end.y) }
  }
  return <>
    {url && <div className="canvas-region-image" onPointerDown={event => {
      start.current = at(event)
      event.currentTarget.setPointerCapture(event.pointerId)
      setDraft(bounds(event))
    }} onPointerMove={event => { if (start.current) setDraft(bounds(event)) }}
      onPointerUp={event => {
        if (!start.current) return
        const chosen = bounds(event)
        start.current = null
        setDraft(undefined)
        if (chosen.width >= 0.01 && chosen.height >= 0.01) onChange(chosen)
      }} onLostPointerCapture={() => { start.current = null; setDraft(undefined) }}>
      <img src={url} alt="拖动以框选图片区域" draggable={false}
        onLoad={event => setDimensions({ path, width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })} />
      {region && <span style={{ left: `${region.x * 100}%`, top: `${region.y * 100}%`,
        width: `${region.width * 100}%`, height: `${region.height * 100}%` }} />}
    </div>}
    <div className="canvas-tool-fields">
      {([['x', '左'], ['y', '上'], ['width', '宽'], ['height', '高']] as const).map(([key, label]) => {
        const extent = pixels ? (key === 'x' || key === 'width' ? imageSize?.width : imageSize?.height) : 100
        return <label key={key}>{label}（{pixels ? '像素' : '%'}）<input type="number" min={0} max={extent}
          disabled={!extent} value={extent ? Math.round((region?.[key] ?? 0) * extent) : ''}
          onChange={event => {
            if (!extent || !event.currentTarget.validity.valid) return
            const value = event.currentTarget.valueAsNumber
            if (Number.isFinite(value)) onChange({ x: 0, y: 0, width: 1, height: 1, ...region, [key]: value / extent })
          }} /></label>
      })}
      <button type="button" disabled={!region} onClick={() => onChange(null)}>清空选区</button>
    </div>
  </>
}
