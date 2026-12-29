import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type FormEvent } from 'react'
import { api, type CanvasGridLayout } from '../../../api'
import { IconImageTool } from '../../../components/NavIcons'
import { applyScrollZoomAnchor, captureScrollZoomAnchor, type ScrollZoomAnchor } from '../images/canvasImagePreview'
import { NodeDialog, NodeError, NodeImage } from './CanvasNodeTools'
import { useNodeAction } from './canvasNodeData'

const presets = [
  { label: '1×2', rows: 1, columns: 2 },
  { label: '2×1', rows: 2, columns: 1 },
  { label: '2×2', rows: 2, columns: 2 },
  { label: '2×3', rows: 2, columns: 3 },
  { label: '3×2', rows: 3, columns: 2 },
  { label: '3×3', rows: 3, columns: 3 },
] as const
const outputSizes = [1024, 2048, 4096] as const
const outputLabel = (size: number) => `${size / 1024}K`
type Cut = { axis: 'horizontal' | 'vertical'; at: number }

const evenCuts = (count: number) => Array.from({ length: count }, (_, index) => (index + 1) / (count + 1))

type GroupGridProps = {
  paths: string[]
  layout?: CanvasGridLayout
  recent?: string
  onOutput: (path: string, settings: CanvasGridLayout) => void
  onSplit: (paths: string[], columns: number) => void
}

export function CanvasGridEditor({ paths, layout, recent, onOutput, onSplit, action, splitSource, hidden, initialGap, initialGridSize }: GroupGridProps & {
  action: ReturnType<typeof useNodeAction>
  splitSource?: string
  hidden?: boolean
  initialGridSize?: number
  initialGap?: number
}) {
  const viewport = useRef<HTMLDivElement>(null)
  const scrollAnchor = useRef<ScrollZoomAnchor | null>(null)
  const [viewportSize, setViewportSize] = useState<[number, number]>([0, 0])
  const [loaded, setLoaded] = useState<{ key: string; sizes?: [number, number][]; error?: string }>()
  const [preset, setPreset] = useState(() => layout?.automatic ? '自动'
    : presets.find(item => item.rows === layout?.rows && item.columns === layout?.columns)?.label ?? '自动')
  const [longEdge, setLongEdge] = useState(layout?.longEdge ?? 2048)
  const [gap, setGap] = useState(Math.min(240, initialGap ?? layout?.gap ?? 0))
  const [zoom, setZoom] = useState(1)
  const [reload, setReload] = useState(0)
  const [mode, setMode] = useState<'join' | 'split'>(splitSource ? 'split' : 'join')
  const [custom, setCustom] = useState(false)
  const [axis, setAxis] = useState<Cut['axis']>('horizontal')
  const [cuts, setCuts] = useState<Cut[]>([])
  const initialCuts = (initialGridSize ?? 3) - 1
  const [lines, setLines] = useState({ horizontal: initialCuts, vertical: initialCuts })
  const isSplit = mode === 'split'
  const source = splitSource ?? paths[0]
  const pathSet = JSON.stringify(isSplit ? source ? [source] : [] : paths)

  useEffect(() => {
    const element = viewport.current
    if (!element) return
    const observer = new ResizeObserver(([entry]) => {
      setViewportSize([entry.contentRect.width, entry.contentRect.height])
    })
    observer.observe(element)
    const wheel = (event: WheelEvent) => {
      if (!event.deltaY) return
      event.preventDefault()
      const target = element.querySelector<HTMLElement>('.canvas-group-grid-split-sheet, .canvas-group-grid-sheet')
      scrollAnchor.current = captureScrollZoomAnchor(element, target, event.clientX, event.clientY)
      setZoom(current => Math.max(.25, Math.min(4, current * (event.deltaY < 0 ? 1.12 : 1 / 1.12))))
    }
    element.addEventListener('wheel', wheel, { passive: false })
    return () => {
      observer.disconnect()
      element.removeEventListener('wheel', wheel)
    }
  }, [])

  useLayoutEffect(() => {
    if (!scrollAnchor.current || !viewport.current) return
    const target = viewport.current.querySelector<HTMLElement>('.canvas-group-grid-split-sheet, .canvas-group-grid-sheet')
    applyScrollZoomAnchor(viewport.current, target, scrollAnchor.current)
    scrollAnchor.current = null
  }, [zoom, mode])

  useEffect(() => {
    let disposed = false
    const sources = JSON.parse(pathSet) as string[]
    void Promise.all(sources.map(api.canvasImageSize)).then(sizes => {
      if (disposed) return
      setLoaded({ key: pathSet, sizes })
    }, error => {
      if (!disposed) {
        setLoaded({ key: pathSet, error: typeof error === 'string' ? error : '无法读取分组图片' })
      }
    })
    return () => { disposed = true }
  }, [pathSet, reload])

  const sourceSizes = loaded?.key === pathSet ? loaded.sizes : undefined
  const sourceError = loaded?.key === pathSet ? loaded.error : undefined
  const sheetCell = sourceSizes?.length && [Math.max(1, ...sourceSizes.map(([width]) => width)),
    Math.max(1, ...sourceSizes.map(([, height]) => height))]
  const firstSize = sourceSizes?.[0]
  const horizontal = custom ? cuts.filter(cut => cut.axis === 'horizontal').map(cut => cut.at) : evenCuts(lines.horizontal)
  const vertical = custom ? cuts.filter(cut => cut.axis === 'vertical').map(cut => cut.at) : evenCuts(lines.vertical)
  const format = presets.find(item => item.label === preset)
  const columns = format?.columns ?? Math.max(1, Math.min(10, Math.ceil(Math.sqrt(paths.length))))
  const rows = Math.max(format?.rows ?? 1, Math.ceil(paths.length / columns))
  const width = sheetCell ? columns * sheetCell[0] + (columns - 1) * gap : 0
  const height = sheetCell ? rows * sheetCell[1] + (rows - 1) * gap : 0
  const fit = width && height && viewportSize[0] && viewportSize[1]
    ? Math.min(1, viewportSize[0] / width, viewportSize[1] / height) : 1
  const scale = fit * zoom
  const splitScale = firstSize ? Math.min(1120, viewportSize[0] || 1120,
    splitSource ? 750 * firstSize[0] / firstSize[1] : Infinity) / firstSize[0] * zoom : 1
  const outputUnavailable = isSplit ? !firstSize : !sheetCell || paths.length > 100

  function changeMode(next: 'split' | 'join') {
    setMode(next)
    setZoom(1)
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const dialog = event.currentTarget.closest('dialog')
    if (outputUnavailable) return
    void action.run(async () => {
      if (isSplit) {
        const output = await api.splitCanvasGrid(source, horizontal, vertical, gap)
        onSplit(output, vertical.length + 1)
        dialog?.close()
        return
      }
      const settings = { rows, columns, gap, longEdge, automatic: preset === '自动', ...(splitSource ? { whiteCanvas: true } : {}) }
      const path = await api.editCanvasImage({ operation: 'grid', sources: paths, ...settings })
      onOutput(path, settings)
      dialog?.close()
    })
  }

  return <form method="post" hidden={hidden} className="canvas-group-grid-editor" data-mode={mode} onSubmit={submit}
    onKeyDown={event => { if (event.key === 'Enter' && event.target instanceof HTMLInputElement) event.preventDefault() }}>
    <div className="canvas-group-grid-controls">
      <div className="canvas-group-grid-modes" role="group" aria-label="宫格操作">
        <button type="button" aria-pressed={isSplit} disabled={action.busy} onClick={() => changeMode('split')}>宫格切分</button>
        <button type="button" aria-pressed={!isSplit} disabled={paths.length < 2 || action.busy} onClick={() => changeMode('join')}>宫格拼接</button>
      </div>
      {isSplit ? <>
        <button className="canvas-group-grid-custom" type="button" aria-pressed={custom} disabled={action.busy} title="自由放置切割线"
          onClick={() => {
            if (splitSource && !custom) { setCuts([]); setAxis('horizontal') }
            setCustom(!custom)
          }}>自定义</button>
        {custom ? <div className="canvas-group-grid-options canvas-group-grid-cut-actions" role="group" aria-label="自定义切线">
          <button type="button" aria-pressed={axis === 'horizontal'} disabled={action.busy} title="点击图片放置水平线" onClick={() => setAxis('horizontal')}>水平</button>
          <button type="button" aria-pressed={axis === 'vertical'} disabled={action.busy} title="点击图片放置竖直线" onClick={() => setAxis('vertical')}>垂直</button>
          <button type="button" aria-label="撤销切线" title="撤销上一条线" disabled={!cuts.length || action.busy} onClick={() => setCuts(values => values.slice(0, -1))}>
            <IconImageTool tool="undo" size={15} /></button>
          <button type="button" aria-label="清空切线" title="清除所有自定义线" disabled={!cuts.length || action.busy} onClick={() => setCuts([])}>
            <IconImageTool tool="eraser" size={15} /></button>
        </div> : <>
          <div className="canvas-group-grid-options" role="group" aria-label="切分预设"><span>预设</span>
            {presets.map(item => <button type="button" key={item.label} disabled={action.busy}
              onClick={() => setLines({ horizontal: item.rows - 1, vertical: item.columns - 1 })}>{item.label}</button>)}
          </div>
          {(['horizontal', 'vertical'] as const).map(key => <label key={key} className="canvas-group-grid-lines">
            <span>{key === 'horizontal' ? '横向线' : '竖向线'}</span>
            <input type="number" min={0} max={20} value={lines[key]} disabled={action.busy}
              onChange={event => setLines({ ...lines, [key]: Math.max(0, Math.min(20, Math.floor(event.target.valueAsNumber || 0))) })} />
          </label>)}
        </>}
      </> : <>
        <div className="canvas-group-grid-options" role="group" aria-label="拼接布局">
          <span>拼接</span>
          {[...presets.map(item => item.label), '自动' as const].map(label =>
            <button key={label} type="button" aria-pressed={preset === label} disabled={action.busy}
              onClick={() => setPreset(label)}>{label}</button>)}
        </div>
        <div className="canvas-group-grid-options" role="group" aria-label="输出长边">
          <span>尺寸</span>
          {outputSizes.map(size => <button key={size} type="button" aria-pressed={longEdge === size}
            disabled={action.busy} onClick={() => setLongEdge(size)}>{outputLabel(size)}</button>)}
        </div>
      </>}
      <label className="canvas-group-grid-gap">
        <span>{splitSource ? '间隔(px)' : '间距(px)'}</span>
        <input aria-label={splitSource ? '间隔（像素）' : '间距（像素）'} aria-valuetext={`${gap} 像素`}
          type="range" min={0} max={240} value={gap} disabled={action.busy}
          style={splitSource ? { '--grid-gap-percent': `${gap / 2.4}%` } as CSSProperties : undefined}
          onChange={event => setGap(event.target.valueAsNumber)} />
        <output>{gap}</output>
      </label>
      <span className="canvas-group-grid-summary">{isSplit ? `将输出 ${(horizontal.length + 1) * (vertical.length + 1)} 张`
        : `将拼接 ${paths.length} 张图片 · 输出长边 ${outputLabel(longEdge)}`}</span>
    </div>
    <div ref={viewport} className="canvas-group-grid-preview" aria-label={isSplit ? '切分预览' : '拼接预览'}>
      {isSplit && firstSize ? <SplitPreview source={source} dimensions={firstSize}
        scale={splitScale} horizontal={horizontal} vertical={vertical} gap={gap} axis={axis} imageEditor={Boolean(splitSource)}
        onAdd={custom && !action.busy ? at => setCuts(values =>
          values.filter(cut => cut.axis === axis).length >= 20 || values.some(cut => cut.axis === axis && Math.abs(cut.at - at) < .005)
            ? values : [...values, { axis, at }]) : undefined} />
        : sheetCell ? <div className="canvas-group-grid-sheet" style={{
          width: Math.max(width * scale, splitSource ? 180 * fit : 0), minHeight: Math.max(height * scale, 140 * fit), gap: gap * scale,
          gridTemplateColumns: `repeat(${columns}, ${sheetCell[0] * scale}px)`,
          gridTemplateRows: `repeat(${rows}, ${sheetCell[1] * scale}px)`,
        }}>
          {splitSource && <div className="canvas-grid-join-paper" style={{ width: width * scale, height: height * scale }} aria-hidden="true" />}
          {paths.map((path, index) => <NodeImage key={`${index}:${path}`} path={path} label={`拼接图片 ${index + 1}`} />)}
        </div>
        : sourceError ? <div className="canvas-group-grid-error"><NodeError error={sourceError} />
          <button type="button" onClick={() => { setLoaded(undefined); setReload(value => value + 1) }}>重新读取图片</button></div>
          : <span role="status">正在读取图片…</span>}
    </div>
    {!isSplit && paths.length > 100 && <NodeError error="一次最多拼接 100 张图片" />}
    <NodeError error={action.error} />
    <footer className="canvas-group-grid-footer">
      <button type="button" className="canvas-group-grid-zoom" aria-label="恢复预览缩放"
        onClick={() => setZoom(1)}>{Math.round(zoom * 100)}%</button>
      {!isSplit && recent && <button type="button" disabled={action.busy} onClick={() => void action.run(async () => {
        await api.saveCanvasFiles([recent])
      })}>下载上次拼图</button>}
      <button type="button" disabled={action.busy} onClick={event => event.currentTarget.closest('dialog')?.close()}>取消</button>
      <button type="submit" className="primary" disabled={action.busy || outputUnavailable}>
        <IconImageTool tool="grid" size={18} />{action.busy ? (isSplit ? '正在切分…' : '正在拼接…') : (isSplit ? '切分到 Output' : '输出拼接')}
      </button>
    </footer>
  </form>
}

function SplitPreview({ source, dimensions, scale, horizontal, vertical, gap, axis, onAdd, imageEditor }: {
  source: string; dimensions: [number, number]; scale: number; horizontal: number[]; vertical: number[]
  gap: number; axis: Cut['axis']; onAdd?: (at: number) => void; imageEditor: boolean
}) {
  const style = { width: dimensions[0] * scale, height: dimensions[1] * scale }
  const weight = Math.max(2, ((gap || 2) * scale))
  const image = <>
    <NodeImage path={source} label="待切分原图" />
    {imageEditor ? <SplitCuts dimensions={dimensions} horizontal={horizontal} vertical={vertical} gap={gap} scale={scale} /> : <>
    {horizontal.map(at => <span key={at} aria-hidden="true" className="canvas-group-grid-cut is-horizontal"
      style={{ top: `${at * 100}%`, height: weight }} />)}
    {vertical.map(at => <span key={at} aria-hidden="true" className="canvas-group-grid-cut is-vertical"
      style={{ left: `${at * 100}%`, width: weight }} />)}</>}
  </>
  return onAdd ? <button type="button" className="canvas-group-grid-split-sheet" style={style}
    aria-label={axis === 'horizontal' ? '放置水平切线' : '放置垂直切线'}
    onClick={event => {
      const rect = event.currentTarget.getBoundingClientRect()
      const at = event.detail === 0 ? .5 : axis === 'horizontal'
        ? (event.clientY - rect.top) / rect.height : (event.clientX - rect.left) / rect.width
      if (at > 0 && at < 1) onAdd(at)
    }}>{image}</button>
    : <div className="canvas-group-grid-split-sheet" style={style}>{image}</div>
}

function SplitCuts({ dimensions: [width, height], horizontal, vertical, gap, scale }: {
  dimensions: [number, number]; horizontal: number[]; vertical: number[]; gap: number; scale: number
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const reduction = Math.min(1, 2048 / Math.max(width, height))
  const rasterWidth = Math.max(1, Math.round(width * reduction))
  const rasterHeight = Math.max(1, Math.round(height * reduction))
  useEffect(() => {
    const context = canvas.current?.getContext('2d')
    if (!context) return
    context.setTransform(1, 0, 0, 1, 0, 0)
    context.clearRect(0, 0, rasterWidth, rasterHeight)
    context.scale(rasterWidth / width, rasterHeight / height)
    const stroke = Math.max(2, 1.5 / scale)
    const drawLine = (at: number, horizontal: boolean) => {
      const pos = at * (horizontal ? height : width)
      const strip = (offset: number, thickness: number) => horizontal
        ? context.fillRect(0, pos + offset - thickness / 2, width, thickness)
        : context.fillRect(pos + offset - thickness / 2, 0, thickness, height)
      context.fillStyle = 'rgb(3 13 29 / 72%)'
      strip(0, gap + stroke * 2.5)
      context.fillStyle = 'rgb(255 255 255 / 92%)'
      strip(-gap / 2, stroke)
      if (gap) strip(gap / 2, stroke)
    }
    horizontal.forEach(at => drawLine(at, true))
    vertical.forEach(at => drawLine(at, false))
  }, [rasterWidth, rasterHeight, width, height, horizontal, vertical, gap, scale])
  return <canvas ref={canvas} width={rasterWidth} height={rasterHeight} className="canvas-grid-split-cuts" aria-hidden="true" />
}

export function CanvasGroupGrid(props: GroupGridProps) {
  const [open, setOpen] = useState(false)
  const action = useNodeAction()
  return <NodeDialog title="宫格拼接" button="宫格拼接" className="canvas-group-grid-dialog" onOpenChange={setOpen}
    disabled={props.paths.length < 2 || action.busy} icon={<IconImageTool tool="grid" size={13} />} closeIcon
    heading={<span>调整布局、尺寸和图片间距</span>}>
    {open && <CanvasGridEditor {...props} action={action} />}
  </NodeDialog>
}
