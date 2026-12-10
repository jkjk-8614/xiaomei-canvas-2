import { useEffect, useId, useRef, useState, type CSSProperties } from 'react'
import { api, type CanvasCompressionInfo } from '../api'
import { IconImageTool, IconX } from '../components/NavIcons'
import { useWorkbench } from '../store'
import { formatAssetSize } from './assetWorkspaceIndex'
import { useNodeAction } from './canvasNodeData'
import './CanvasImageCompression.css'

const bytesPerUnit = { KB: 1024, MB: 1024 * 1024 }
const ratioPresets = [30, 50, 70, 85]
const sizePresets = [10, 50, 100, 200, 500, 1024, 2048, 3072, 5120, 10240]
type Unit = keyof typeof bytesPerUnit

function unitFor(bytes: number): Unit {
  return bytes >= bytesPerUnit.MB ? 'MB' : 'KB'
}

function inputValue(bytes: number, unit: Unit): string {
  const scale = unit === 'MB' ? 10_000_000 : 10_000
  return String(Math.ceil(bytes * scale / bytesPerUnit[unit]) / scale)
}

export function CanvasImageCompression({ path, onClose, onSave }: {
  path: string
  onClose: () => void
  onSave: (path: string) => void
}) {
  const modal = useRef<HTMLDialogElement>(null)
  const heading = useId()
  const action = useNodeAction()
  const [source, setSource] = useState<CanvasCompressionInfo>()
  const [loadError, setLoadError] = useState('')
  const [unit, setUnit] = useState<Unit>('KB')
  const [amount, setAmount] = useState('')
  const [zoom, setZoom] = useState(100)
  const [attemptedLimit, setAttemptedLimit] = useState<number>()
  const fileSize = source?.bytes ?? 0
  const target = Math.floor(Number(amount) * bytesPerUnit[unit])
  const ratio = fileSize ? Math.round(100 * target / fileSize) : 50
  const valid = target > 0 && target < fileSize
  const saved = fileSize - target
  const availablePresets = sizePresets.filter(kib => kib * bytesPerUnit.KB < fileSize).slice(-4)
  const preview = useWorkbench(state => state.imageCache[path] ?? state.canvasPreviewCache[path]?.url)
  const ensureImageUrl = useWorkbench(state => state.ensureImageUrl)
  const pushToast = useWorkbench(state => state.pushToast)

  useEffect(() => {
    if (modal.current && !modal.current.open) modal.current.showModal()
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
      setAmount(inputValue(bytes, nextUnit))
    }).catch(error => {
      if (active) setLoadError(error instanceof Error ? error.message : String(error))
    })
    return () => { active = false }
  }, [ensureImageUrl, path])

  function setLimit(bytes: number, nextUnit = unitFor(bytes)) {
    setUnit(nextUnit)
    setAmount(inputValue(bytes, nextUnit))
  }

  function setRatio(percent: number) {
    setLimit(Math.max(1, Math.floor(fileSize * percent / 100)))
  }

  const actionError = attemptedLimit === target ? action.error : ''
  const message = loadError || (action.busy ? '正在压缩图片…' : actionError ||
    (!source ? '正在读取原图…' : !valid ? '请输入大于 0 且小于原文件的体积上限' : ''))

  return <dialog ref={modal} className="canvas-node-edit-dialog canvas-compression nodrag nopan nowheel"
    aria-labelledby={heading} onClose={onClose} onCancel={event => { if (action.busy) event.preventDefault() }}
    onKeyDown={event => event.stopPropagation()}>
    <header>
      <div><h2 id={heading}>压缩体积</h2><p>实际文件可能小于上限，像素宽高保持不变。</p></div>
      <button type="button" autoFocus aria-label="关闭压缩体积" disabled={action.busy} onClick={() => modal.current?.close()}><IconX size={16} /></button>
    </header>
    <div className="canvas-compression-body">
      <section className="canvas-compression-preview" aria-label="原图预览">
        <div className="canvas-compression-image">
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
          pushToast({ title: '已保存压缩图片', body: `${formatAssetSize(fileSize)} → ${formatAssetSize(output.bytes)} · ${output.format.toUpperCase()}`, tone: 'success' })
        })
      }}>
        <div className="canvas-compression-settings">
          <dl>
            <div><dt>原文件</dt><dd>{source ? formatAssetSize(source.bytes) : '—'}</dd></div>
            <div><dt>像素宽高</dt><dd>{source ? `${source.width} × ${source.height}` : '—'}</dd></div>
            <div><dt>当前格式</dt><dd>{source?.format.toUpperCase() ?? '—'}</dd></div>
          </dl>
          <fieldset disabled={!source || action.busy}>
            <div className="canvas-compression-limit">
              <label htmlFor={`${heading}-limit`}>体积上限</label>
              {valid && <span>按上限约省 {Math.round(100 * saved / fileSize)}%</span>}
            </div>
            <div className="canvas-compression-input">
              <input id={`${heading}-limit`} type="number" inputMode="decimal" min="0" step="any" value={amount}
                onChange={event => setAmount(event.target.value)} />
              <select aria-label="体积单位" value={unit} onChange={event => {
                const nextUnit = event.target.value as Unit
                if (amount && Number.isFinite(target)) setLimit(target, nextUnit)
                else setUnit(nextUnit)
              }}><option value="KB">KB</option><option value="MB">MB</option></select>
            </div>
            <input className="canvas-compression-ratio" type="range" aria-label="目标体积比例" min="1" max="99"
              aria-valuetext={`${Math.max(1, Math.min(99, ratio))}%`} value={Math.max(1, Math.min(99, ratio))}
              onChange={event => setRatio(event.target.valueAsNumber)} />
            <div className="canvas-compression-range-labels"><span>更小体积</span><strong>{valid ? `${ratio}%` : '—'}</strong><span>更高画质</span></div>
            <div className="canvas-compression-presets" role="group" aria-label="按比例压缩">
              <span>按比例压缩</span>
              {ratioPresets.map(percent => <button key={percent} type="button"
                aria-pressed={target === Math.floor(fileSize * percent / 100)} onClick={() => setRatio(percent)}>{percent}%</button>)}
            </div>
            {!!availablePresets.length && <div className="canvas-compression-presets" role="group" aria-label="常用体积上限">
              <span>常用体积上限</span>
              {availablePresets.map(kib => <button key={kib} type="button" aria-pressed={target === kib * bytesPerUnit.KB}
                onClick={() => setLimit(kib * bytesPerUnit.KB)}>{kib >= 1024 ? `${kib / 1024} MB` : `${kib} KB`}</button>)}
            </div>}
          </fieldset>
          {valid && <div className="canvas-compression-estimate">
            <div><strong>{formatAssetSize(fileSize)} → ≤ {formatAssetSize(target)}</strong><span>按上限约省 {formatAssetSize(saved)}</span></div>
            <meter value={target} max={fileSize} aria-label="目标体积占原文件的比例" />
            <p>保留 {source?.width} × {source?.height} 像素。根据上限自动选择 PNG、JPEG 或 WebP。</p>
          </div>}
        </div>
        <footer>
          <div className="canvas-compression-status" role="status" data-error={Boolean(loadError || actionError && !action.busy)}>{message}</div>
          <div>
            <button type="button" disabled={action.busy} onClick={() => modal.current?.close()}>取消</button>
            <button type="submit" className="primary" disabled={!valid || action.busy}><IconImageTool tool="compress" />压缩并保存</button>
          </div>
        </footer>
      </form>
    </div>
  </dialog>
}
