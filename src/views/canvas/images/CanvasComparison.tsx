import { useEffect, useId, useRef, useState, type CSSProperties, type PointerEvent } from 'react'
import { previewAnchor, zoomPreview } from './canvasImagePreview'
import { api } from '../../../api'
import { IconImageTool, IconX } from '../../../components/NavIcons'
import { useWorkbench } from '../../../store'
import { fileName } from '../graph/canvasNodePorts'
import { useNodeAction } from '../graph/canvasNodeData'
import { NodeError } from '../graph/CanvasNodeTools'
import { copyCanvasImage } from './canvasImageClipboard'

export function CanvasImageComparison({ first, second, value, onChange, style, onSecondLoaded, onPan, compareOriginal }: {
  first: string; second: string; value: number; onChange: (value: number) => void; style?: CSSProperties
  onSecondLoaded?: (width: number, height: number) => void
  onPan?: (x: number, y: number) => void
  compareOriginal?: boolean
}) {
  const panStart = useRef<{ x: number; y: number } | null>(null)
  function update(event: PointerEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect()
    onChange(Math.max(0, Math.min(100, Math.round((event.clientX - rect.left) / rect.width * 100))))
  }
  return <div className={`canvas-compare${compareOriginal ? ' canvas-preview-compare' : ''}`} style={style} onPointerDown={event => {
    if (event.button !== 0) return
    // Native selection drags can cancel pointer capture after repeated clicks.
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    const splitting = (event.target as Element).closest('.canvas-compare-line')
    panStart.current = onPan && !splitting ? { x: event.clientX, y: event.clientY } : null
    if (!panStart.current) update(event)
  }} onPointerMove={event => {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
    const start = panStart.current
    if (start && onPan) {
      onPan(event.clientX - start.x, event.clientY - start.y)
      panStart.current = { x: event.clientX, y: event.clientY }
    } else update(event)
  }}>
    <img src={first} alt={compareOriginal ? '编辑前原图' : '对比图 1'} draggable={false} />
    <img src={second} alt={compareOriginal ? '编辑结果' : '对比图 2'} draggable={false} style={{ clipPath: `inset(0 0 0 ${value}%)` }}
      onLoad={onSecondLoaded ? event => onSecondLoaded(event.currentTarget.naturalWidth, event.currentTarget.naturalHeight) : undefined} />
    {!compareOriginal && <><b className="canvas-compare-label is-first">图 1</b><b className="canvas-compare-label is-second">图 2</b></>}
    <span className="canvas-compare-line" style={{ left: `${value}%` }} aria-hidden="true"><i>{!compareOriginal && '↔'}</i></span>
    <input aria-label="图片对比分界" aria-valuetext={compareOriginal ? `原图 ${value}%` : undefined}
      type="range" min={0} max={100} value={value}
      onChange={event => onChange(event.target.valueAsNumber)} />
  </div>
}

type CompareSource = { path: string; url: string }

export function CanvasComparisonPreview({ first, second }: { first: CompareSource; second: CompareSource }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const previewStage = useRef<HTMLDivElement>(null)
  const title = useId()
  const description = useId()
  const action = useNodeAction()
  const [split, setSplit] = useState(50)
  const [open, setOpen] = useState(false)
  const [view, setView] = useState({ zoom: 1, x: 0, y: 0 })
  const { zoom } = view
  const firstUrl = useWorkbench(state => open && state.imageCache[first.path] || first.url)
  const secondUrl = useWorkbench(state => open && state.imageCache[second.path] || second.url)
  useEffect(() => {
    if (!open) return
    const { ensureImageUrl } = useWorkbench.getState()
    void ensureImageUrl(first.path)
    void ensureImageUrl(second.path)
  }, [open, first.path, second.path])
  const [size, setSize] = useState<{ width: number; height: number }>()
  const [copied, setCopied] = useState(false)
  const sources = [first, second]
  const ratio = size ? size.width / size.height : 4 / 3
  const imageStyle = size ? {
    width: `min(${size.width * zoom}px, calc((100cqw - 26px) * ${zoom}), calc((100cqh - 26px) * ${ratio * zoom}))`,
    aspectRatio: ratio,
    translate: `${view.x}px ${view.y}px`,
  } : undefined
  useEffect(() => {
    const stage = previewStage.current
    if (!stage || !open) return
    const wheel = (event: WheelEvent) => {
      if (!event.deltaY) return
      event.preventDefault()
      const picture = stage.querySelector<HTMLElement>('.canvas-compare')
      const anchor = previewAnchor(picture, event.clientX, event.clientY, true)
      const factor = event.deltaY < 0 ? 1.12 : 1 / 1.12
      setView(current => zoomPreview(current, factor, 8, anchor, .1))
    }
    stage.addEventListener('wheel', wheel, { passive: false })
    return () => stage.removeEventListener('wheel', wheel)
  }, [open])

  function resetPosition() {
    setView({ zoom: 1, x: 0, y: 0 })
  }
  return <>
    <button type="button" className="canvas-compare-enlarge" aria-haspopup="dialog" onClick={() => {
      setSplit(50)
      resetPosition()
      setCopied(false)
      setOpen(true)
      dialog.current?.showModal()
    }}><span aria-hidden="true">↗</span>放大查看</button>
    <dialog ref={dialog} aria-labelledby={title} aria-describedby={description} onClose={() => setOpen(false)}
      className="canvas-node-edit-dialog canvas-compare-dialog nodrag nopan nowheel"
      onKeyDown={event => event.stopPropagation()}>
      <header>
        <div><h2 id={title}>对比预览</h2><p id={description}>拖动中间滑块调整对比位置</p></div>
        <button type="button" aria-label="关闭" onClick={() => dialog.current?.close()}><IconX size={16} /></button>
      </header>
      <div ref={previewStage} className="canvas-compare-preview-stage">
        <CanvasImageComparison first={firstUrl} second={secondUrl} value={split} onChange={setSplit}
          style={imageStyle}
          onPan={(x, y) => setView(previous => ({ ...previous, x: previous.x + x, y: previous.y + y }))}
          onSecondLoaded={(width, height) => setSize({ width, height })} />
        <div className="canvas-compare-preview-actions">
          <button type="button" onClick={() => {
            dialog.current?.close()
            useWorkbench.setState({ requestedRetouchImage: second.path })
            useWorkbench.getState().setTab('ps')
          }}>PS 编辑</button>
          <button type="button" disabled={action.busy} aria-label="复制图片" onClick={() => void action.run(async () => {
            await copyCanvasImage(secondUrl)
            setCopied(true)
          })}><IconImageTool tool="copy" size={13} />{copied ? '已复制' : '复制图片'}</button>
          <button type="button" disabled={action.busy} onClick={() => void action.run(async () => {
            await api.saveCanvasFiles([second.path])
          })}><IconImageTool tool="download" size={13} />下载</button>
        </div>
        <div className="canvas-compare-preview-thumbnails">
          {sources.map(({ path, url }, index) => <figure key={index} title={`图 ${index + 1}：${fileName(path)}`}>
            <img src={url} alt="" /><figcaption>图 {index + 1}</figcaption>
          </figure>)}
        </div>
      </div>
      <footer>
        <button type="button" title="双击重置缩放" aria-label={`缩放 ${Math.round(zoom * 100)}%，重置缩放`}
          onClick={event => { if (event.detail === 0) resetPosition() }} onDoubleClick={resetPosition}>{Math.round(zoom * 100)}%</button>
        <NodeError error={action.error} />
        <button type="button" onClick={() => dialog.current?.close()}>取消</button>
      </footer>
    </dialog>
  </>
}
