import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react'
import { api, type CanvasCompressionInfo } from '../../../api'
import { IconImageTool, IconX } from '../../../components/NavIcons'
import { useWorkbench } from '../../../store'
import { applyScrollZoomAnchor, captureScrollZoomAnchor, type ScrollZoomAnchor } from './canvasImagePreview'
import { useNodeAction } from '../graph/canvasNodeData'
import './CanvasImageCompression.css'

const bytesPerUnit = { KB: 1000, MB: 1_000_000 }
const ratioPresets = [30, 50, 70, 85]
const sizePresets = [10, 50, 100, 200, 500, 1000, 2000, 3000, 5000, 10000]
type Unit = keyof typeof bytesPerUnit

function unitFor(bytes: number): Unit {
  return bytes >= bytesPerUnit.MB ? 'MB' : 'KB'
}

function formatCompressionSize(bytes: number): string {
  if (bytes >= bytesPerUnit.MB) return `${(bytes / bytesPerUnit.MB).toFixed(2)} MB`
  if (bytes >= bytesPerUnit.KB) {
    const kb = bytes / bytesPerUnit.KB
    return `${kb >= 100 ? Math.round(kb) : Number(kb.toFixed(1))} KB`
  }
  return `${Math.max(0, Math.round(bytes))} B`
}

function inputValue(bytes: number, unit: Unit, maxExclusive?: number): string {
  const scale = unit === 'MB' ? 10_000 : 100
  const raw = bytes / bytesPerUnit[unit]
  let value = Math.round(raw * scale) / scale
  if (maxExclusive && Math.floor(value * bytesPerUnit[unit]) >= maxExclusive) {
    value = Math.floor(raw * scale) / scale
  }
  if (value <= 0 && bytes > 0) value = 1 / scale
  return String(value)
}

function quantizedBytes(bytes: number, maxExclusive?: number): number {
  const u = unitFor(bytes)
  return Math.floor(Number(inputValue(bytes, u, maxExclusive)) * bytesPerUnit[u])
}

export function CanvasImageCompression({ path, onClose, onSave }: {
  path: string
  onClose: () => void
  onSave: (path: string) => void
}) {
  const modal = useRef<HTMLDialogElement>(null)
  const previewPane = useRef<HTMLDivElement>(null)
  const scrollAnchor = useRef<ScrollZoomAnchor | null>(null)
  const panState = useRef<{ x: number; y: number; scrollLeft: number; scrollTop: number } | null>(null)
  const heading = useId()
  const action = useNodeAction()
  const [source, setSource] = useState<CanvasCompressionInfo>()
  const [loadError, setLoadError] = useState('')
  const [unit, setUnit] = useState<Unit>('KB')
  const [amount, setAmount] = useState('')
  const [zoom, setZoom] = useState(100)
  const [panning, setPanning] = useState(false)
  const [attemptedLimit, setAttemptedLimit] = useState<number>()

  const fileSize = source?.bytes ?? 0
  const target = Math.floor(Number(amount) * bytesPerUnit[unit])
  const ratio = fileSize ? Math.round(100 * target / fileSize) : 50
  const sliderRatio = Math.max(1, Math.min(99, ratio))
  const valid = Number.isFinite(target) && target > 0 && target < fileSize
  const saved = fileSize - target
  const savedPercent = fileSize ? Math.round(100 * saved / fileSize) : 0
  const availablePresets = sizePresets.filter(kb => kb * bytesPerUnit.KB < fileSize).slice(-4)
  const preview = useWorkbench(state => state.imageCache[path] ?? state.canvasPreviewCache[path]?.url)
  const ensureImageUrl = useWorkbench(state => state.ensureImageUrl)
  const pushToast = useWorkbench(state => state.pushToast)

  useEffect(() => {
    const dialog = modal.current
    if (dialog && !dialog.open) dialog.showModal()
  }, [])

  useEffect(() => {
    let active = true
    void ensureImageUrl(path)
    void api.inspectCanvasCompression(path).then(info => {
      if (!active) return
      setSource(info)
      const bytes = Math.floor(info.bytes / 2)
      const nextUnit = unitFor(bytes)
      setUnit(nextUnit)
      setAmount(inputValue(bytes, nextUnit, info.bytes))
    }).catch(error => {
      if (active) setLoadError(error instanceof Error ? error.message : String(error))
    })
    return () => { active = false }
  }, [ensureImageUrl, path])

  function setLimit(bytes: number, nextUnit = unitFor(bytes)) {
    setUnit(nextUnit)
    setAmount(inputValue(bytes, nextUnit, fileSize))
  }

  function setRatio(percent: number) {
    setLimit(Math.max(1, Math.floor(fileSize * percent / 100)))
  }

  function startPan(event: PointerEvent<HTMLDivElement>) {
    if (zoom <= 100 || event.button !== 0 || !previewPane.current) return
    event.currentTarget.setPointerCapture(event.pointerId)
    panState.current = {
      x: event.clientX,
      y: event.clientY,
      scrollLeft: previewPane.current.scrollLeft,
      scrollTop: previewPane.current.scrollTop,
    }
    setPanning(true)
  }

  function movePan(event: PointerEvent<HTMLDivElement>) {
    if (!panState.current || !previewPane.current) return
    previewPane.current.scrollLeft = panState.current.scrollLeft - (event.clientX - panState.current.x)
    previewPane.current.scrollTop = panState.current.scrollTop - (event.clientY - panState.current.y)
  }

  function endPan() {
    panState.current = null
    setPanning(false)
  }

  useEffect(() => {
    const pane = previewPane.current
    if (!pane) return
    const wheel = (event: WheelEvent) => {
      if (!event.deltaY) return
      event.preventDefault()
      const picture = pane.querySelector<HTMLElement>('img')
      scrollAnchor.current = captureScrollZoomAnchor(pane, picture, event.clientX, event.clientY)
      setZoom(current => Math.max(25, Math.min(300, current + (event.deltaY < 0 ? 25 : -25))))
    }
    pane.addEventListener('wheel', wheel, { passive: false })
    return () => pane.removeEventListener('wheel', wheel)
  }, [])

  useLayoutEffect(() => {
    if (!scrollAnchor.current || !previewPane.current) return
    const picture = previewPane.current.querySelector<HTMLElement>('img')
    applyScrollZoomAnchor(previewPane.current, picture, scrollAnchor.current)
    scrollAnchor.current = null
  }, [zoom])

  function handleClose() {
    if (modal.current) modal.current.returnValue = ''
    onClose()
  }

  const actionError = attemptedLimit === target ? action.error : ''
  const message = loadError || (action.busy ? '正在压缩图片…' : actionError ||
    (!source ? '正在读取原图…' : !valid ? '请输入大于 0 且小于原文件的体积上限' : ''))

  return <dialog ref={modal} className="canvas-node-edit-dialog canvas-compression nodrag nopan nowheel"
    aria-labelledby={heading} onClose={handleClose} onCancel={event => { if (action.busy) event.preventDefault() }}
    onKeyDown={event => event.stopPropagation()}>
    <header>
      <div><h1 id={heading}>压缩体积</h1><p>实际文件可能小于上限，像素宽高保持不变。</p></div>
      <form method="dialog"><button type="submit" autoFocus aria-label="关闭压缩体积" disabled={action.busy}><IconX size={16} /></button></form>
    </header>
    <div className="canvas-compression-body">
      <section className="canvas-compression-preview" aria-label="原图预览">
        <div ref={previewPane} className="canvas-compression-image" data-pannable={zoom > 100} data-panning={panning}
          onPointerDown={startPan} onPointerMove={movePan} onPointerUp={endPan}
          onPointerCancel={endPan} onLostPointerCapture={endPan}>
          {preview && source && <img src={preview} alt="待压缩原图" draggable={false}
            style={{ '--image-aspect': source.width / source.height, '--image-zoom': zoom / 100 } as CSSProperties} />}
        </div>
        {preview && source && <div className="canvas-compression-zoom" role="group" aria-label="预览缩放">
          <button type="button" aria-label="缩小预览" disabled={zoom <= 25} onClick={() => setZoom(Math.max(25, zoom - 25))}>−</button>
          <span>{zoom}%</span>
          <button type="button" aria-label="放大预览" disabled={zoom >= 300} onClick={() => setZoom(Math.min(300, zoom + 25))}>+</button>
          <button type="button" onClick={() => setZoom(100)}>适应</button>
        </div>}
      </section>
      <form className="canvas-compression-form" aria-label="压缩设置" onSubmit={event => {
        event.preventDefault()
        if (!valid) return
        void action.run(async () => {
          setAttemptedLimit(target)
          const output = await api.compressCanvasImage(path, target)
          if (!modal.current?.open) return
          modal.current.close()
          onSave(output.path)
          pushToast({ title: '已保存压缩图片', body: `${formatCompressionSize(fileSize)} → ${formatCompressionSize(output.bytes)} · ${output.format.toUpperCase()}`, tone: 'success' })
        })
      }}>
        <div className="canvas-compression-settings">
          <dl>
            <div><dt>原文件</dt><dd>{source ? formatCompressionSize(source.bytes) : '—'}</dd></div>
            <div><dt>像素宽高</dt><dd>{source ? `${source.width} × ${source.height}` : '—'}</dd></div>
            <div><dt>当前格式</dt><dd>{source?.format.toUpperCase() ?? '—'}</dd></div>
          </dl>
          <fieldset disabled={!source || action.busy}>
            <div className="canvas-compression-limit">
              <label htmlFor={`${heading}-limit`}>体积上限</label>
              {valid && <span className="canvas-compression-save-badge">按上限约省 {savedPercent}%</span>}
            </div>
            <div className="canvas-compression-input">
              <input id={`${heading}-limit`} type="number" inputMode="decimal" min="0" step="any" value={amount}
                onChange={event => setAmount(event.target.value)} />
              <select aria-label="体积单位" value={unit} onChange={event => {
                const nextUnit = event.target.value as Unit
                if (amount && Number.isFinite(target) && target > 0) setLimit(target, nextUnit)
                else setUnit(nextUnit)
              }}><option value="KB">KB</option><option value="MB">MB</option></select>
            </div>
            <input className="canvas-compression-ratio" type="range" aria-label="目标体积比例" min="1" max="99"
              aria-valuetext={`${sliderRatio}%`} value={sliderRatio}
              style={{ '--control-value': sliderRatio, '--attr-min': 1, '--attr-max': 99 } as CSSProperties}
              onChange={event => setRatio(event.target.valueAsNumber)} />
            <div className="canvas-compression-range-labels"><span>更小体积</span><strong>{valid ? `${ratio}%` : '—'}</strong><span>更高画质</span></div>
            <div className="canvas-compression-presets" role="group" aria-label="按比例压缩">
              <span>按比例压缩</span>
              {ratioPresets.map(percent => {
                const presetBytes = Math.max(1, Math.floor(fileSize * percent / 100))
                const active = valid && target === quantizedBytes(presetBytes, fileSize)
                return <button key={percent} type="button" aria-pressed={active}
                  onClick={() => setRatio(percent)}>{percent}%</button>
              })}
            </div>
            {!!availablePresets.length && <div className="canvas-compression-presets" role="group" aria-label="常用体积上限">
              <span>常用体积上限</span>
              {availablePresets.map(kb => <button key={kb} type="button" aria-pressed={valid && target === kb * bytesPerUnit.KB}
                onClick={() => setLimit(kb * bytesPerUnit.KB)}>{kb >= 1000 ? `${kb / 1000} MB` : `${kb} KB`}</button>)}
            </div>}
          </fieldset>
          {valid && source && <div className="canvas-compression-estimate">
            <div><strong>{formatCompressionSize(fileSize)} → ≤ {formatCompressionSize(target)}</strong><span>按上限约省 {formatCompressionSize(saved)}</span></div>
            <progress value={target} max={fileSize} aria-label="目标体积占原文件的比例" />
            <p>保持 {source.width} × {source.height} 像素，优先优化 PNG，必要时转为 JPG 或保留透明通道的 WebP。</p>
          </div>}
        </div>
        <footer>
          <div className="canvas-compression-status" role="status" data-error={Boolean(loadError || actionError && !action.busy)}>{message}</div>
          <div>
            <button type="button" className="canvas-compression-cancel" disabled={action.busy} onClick={() => modal.current?.close()}>取消</button>
            <button type="submit" className="canvas-compression-submit" disabled={!valid || action.busy}><IconImageTool tool="compress" size={15} />压缩并保存</button>
          </div>
        </footer>
      </form>
    </div>
  </dialog>
}
