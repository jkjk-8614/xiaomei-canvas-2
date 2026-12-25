import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type ReactNode } from 'react'
import { measure } from './layerBounds'
import { applyCanvasColorAdjustments, hasColorAdjustments, measureCanvasAlpha, renderTextLayerCanvas } from './layerRenderUtils'
import type { Asset } from '../../types'
import { api, layerMedia, type LayerPlane } from '../../api'

const paths = {
  undo: 'M9 5 4 10l5 5M4 10h10a6 6 0 0 1 6 6v2',
  redo: 'm15 5 5 5-5 5m5-5H10a6 6 0 0 0-6 6v2',
  add: 'M12 4v16M4 12h16',
  minus: 'M5 12h14',
  plus: 'M12 5v14M5 12h14',
  split: 'M8 8 20 20M8 16 20 4M8 5.5a3 3 0 1 1-6 0 3 3 0 1 1 6 0M8 18.5a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  merge: 'M5 20v-3l7-7v-7m-4 4 4-4 4 4m-4 3 7 7v3',
  reset: 'M3 5v6h6m-6 0a9 9 0 1 1 2 7',
  trash: 'M4 6h16M9 3h6M6 6l1 15h10l1-15M10 10v7m4-7v7',
  grip: 'M9 5h.1M15 5h.1M9 12h.1M15 12h.1M9 19h.1M15 19h.1',
  lock: 'M5 10h14v11H5zM8 10V7a4 4 0 1 1 8 0v3m-4 4v3',
  unlock: 'M5 10h14v11H5zM8 10V7a4 4 0 1 1 8 0m-4 7v3',
  eye: 'M2 12Q12 -3 22 12Q12 27 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  hidden: 'M3 3l18 18M2 12q3-5 5-5m4-2q7 0 11 7l-3 4m-4 2Q7 20 2 12',
  down: 'M12 4v16m-6-6 6 6 6-6',
  up: 'M12 20V4m-6 6 6-6 6 6',
  front: 'M4 4h11v11H4zM10 18v2h10V10h-2',
  back: 'M9 9h11v11H9zM5 15H4V4h11v2',
  centerX: 'M12 2v5m0 3v4m0 3v5M4 7h16v3H4zM7 14h10v3H7z',
  centerY: 'M2 12h5m3 0h4m3 0h5M7 4h3v16H7zM14 7h3v10h-3z',
  upload: 'M4 15v5h16v-5M12 16V3m-5 5 5-5 5 5',
  download: 'M4 16v4h16v-4M12 3v13m-5-5 5 5 5-5',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  spark: 'm4 17 12-12 3 3L7 20zM5 3v6M2 6h6m10 9v6m-3-3h6',
  close: 'm6 6 12 12M6 18 18 6',
  help: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M9 9a3 3 0 1 1 4 3l-1 1v1m0 3v.1',
  more: 'M5 12h.1M12 12h.1M19 12h.1',
  settings: 'M3 6h5m4 0h9M3 18h9m4 0h5M8 3v6m8 6v6M3 12h11m4 0h3m-7-3v6',
  copy: 'M8 8h12v13H8zM4 16V3h11',
  expand: 'M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7',
  shrink: 'M4 14h6v6M20 10h-6V4M14 10l7-7M10 14l-7 7',
  extractCanvas: 'M14 3h7v7M21 3l-9 9M10 5H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5',
  textScan: 'M4 7V5a1 1 0 0 1 1-1h2M20 7V5a1 1 0 0 0-1-1h-2M4 17v2a1 1 0 0 0 1 1h2M20 17v2a1 1 0 0 1-1 1h-2M8 9h8M12 9v7',
  repaint: 'M4 5h16v14H4zM8 10a1.5 1.5 0 1 0 0 .01M20 15l-4.5-4.5L9 17',
  palette: 'M12 3a9 9 0 1 0 0 18h1.5a2.5 2.5 0 0 0 0-5H13a1.5 1.5 0 0 1 0-3h4a4 4 0 0 0 4-4c0-3.3-4-6-9-6Z',
  layers: 'M12 3 3 8l9 5 9-5-9-5ZM3 13l9 5 9-5M3 17.5l9 5 9-5',
  textType: 'M5 6h14M12 6v13M9 19h6',
  wand: 'M4 20 16 8M14 4l1 3 3 1-3 1-1 3-1-3-3-1 3-1 1-3Z',
  chevronDown: 'm6 9 6 6 6-6',
}
export type SymbolName = keyof typeof paths

export function Glyph({ name, size = 16 }: { name: SymbolName; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      aria-hidden="true"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth={name === 'grip' || name === 'more' ? 2.6 : 1.75}
    >
      <path d={paths[name]} />
    </svg>
  )
}

export function Tool({
  name,
  label,
  size = 15,
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { name: SymbolName; label: string; size?: number }) {
  return (
    <button
      type="button"
      className={className ? `ls-icon ${className}` : 'ls-icon'}
      title={label}
      aria-label={label}
      {...props}
    >
      <Glyph name={name} size={size} />
    </button>
  )
}

export function RangeSlider({
  label,
  value,
  min,
  max,
  step = 1,
  unit = '',
  display,
  layout = 'inline',
  disabled,
  onStart,
  onChange,
}: {
  label: string
  value: number
  min: number
  max: number
  step?: number
  unit?: string
  display?: string
  layout?: 'inline' | 'stacked'
  disabled?: boolean
  onStart?: () => void
  onChange: (value: number, committed: boolean) => void
}) {
  const id = useId()
  const formatted = display ?? `${Math.round(value)}${unit}`
  const sliderStyle = {
    '--attr-min': min,
    '--attr-max': max,
    '--control-value': value,
  } as CSSProperties

  return (
    <div className={`ls-range-field is-${layout}`}>
      <label className="ls-range-label" htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        type="range"
        className="ls-range-input"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        aria-valuetext={formatted}
        style={sliderStyle}
        onPointerDown={onStart}
        onChange={event => onChange(event.target.valueAsNumber, !event.currentTarget.matches(':active'))}
      />
      <output className="ls-range-val" htmlFor={id}>
        {formatted}
      </output>
    </div>
  )
}

export function Help({ children }: { children?: ReactNode }) {
  return (
    <details
      className="ls-help"
      onBlur={e => {
        if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open = false
      }}
    >
      <summary aria-label="使用帮助" title="使用帮助">
        ?
      </summary>
      <div>
        <strong>图层分解操作提示</strong>
        {children ?? (
          <>
            <p>拖动空白区域或鼠标中键旋转 3D 视角，滚轮缩放，按住空格 + 左键平移，双击空白处复位视角。</p>
            <p>左键直接拖动图层移动位置、拖动角点缩放；Alt 暂停智能吸附，方向键微调 1px，Shift + 方向键移动 10px。</p>
            <p>右侧可切换「图层属性」与「智能编辑」，支持文字识别转可编辑层、实时图像调色及一键提取到画布。</p>
          </>
        )}
      </div>
    </details>
  )
}

export function Thumbnail({
  plane,
  image,
  size,
}: {
  plane: LayerPlane
  image?: HTMLImageElement
  size: [number, number]
}) {
  const box = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = box.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')!
    ctx.clearRect(0, 0, 72, 72)

    if (plane.textData) {
      const rendered = renderTextLayerCanvas(plane.textData, 240, Math.round((240 * size[1]) / Math.max(1, size[0])), size)
      const [x, y, w, h] = measureCanvasAlpha(rendered)
      const scale = 60 / Math.max(1, w, h)
      ctx.drawImage(rendered, x, y, w, h, (72 - w * scale) / 2, (72 - h * scale) / 2, w * scale, h * scale)
      if (hasColorAdjustments(plane.adjustments)) {
        applyCanvasColorAdjustments(ctx, 72, 72, plane.adjustments)
      }
      return
    }

    if (!image) return
    const [x, y, w, h] = measure(image)
    const scale = 62 / Math.max(1, w, h)
    ctx.drawImage(image, x, y, w, h, (72 - w * scale) / 2, (72 - h * scale) / 2, w * scale, h * scale)
    if (hasColorAdjustments(plane.adjustments)) {
      applyCanvasColorAdjustments(ctx, 72, 72, plane.adjustments)
    }
  }, [image, plane, size])

  return <canvas ref={box} className="ls-thumb-canvas" width={72} height={72} />
}

export function ExportPreview({
  layers,
  images,
  size,
}: {
  layers: LayerPlane[]
  images: Map<string, HTMLImageElement>
  size: [number, number]
}) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')!
    const ratio = 240 / Math.max(1, ...size)
    const w = (canvas.width = Math.max(1, Math.round(size[0] * ratio)))
    const h = (canvas.height = Math.max(1, Math.round(size[1] * ratio)))
    ctx.clearRect(0, 0, w, h)
    for (const p of layers) {
      if (p.hidden) continue
      const source: CanvasImageSource | undefined = p.textData
        ? renderTextLayerCanvas(p.textData, w, h, size)
        : images.get(layerMedia(p))
      if (!source) continue
      const temp = document.createElement('canvas')
      temp.width = w
      temp.height = h
      const tctx = temp.getContext('2d', { willReadFrequently: true })!
      tctx.save()
      tctx.translate(w / 2 + p.x * ratio, h / 2 + p.y * ratio)
      tctx.rotate((p.rotation * Math.PI) / 180)
      tctx.scale(p.scale, p.scale)
      tctx.drawImage(source, -w / 2, -h / 2, w, h)
      tctx.restore()
      if (hasColorAdjustments(p.adjustments)) {
        applyCanvasColorAdjustments(tctx, w, h, p.adjustments)
      }
      ctx.save()
      ctx.globalAlpha = p.opacity
      ctx.drawImage(temp, 0, 0)
      ctx.restore()
    }
  }, [images, layers, size])

  return (
    <div className="ls-proof">
      <canvas ref={ref} aria-label="导出预览" />
    </div>
  )
}

function AssetChoice({ asset, pick }: { asset: Asset; pick: () => void }) {
  const [url, setUrl] = useState('')
  useEffect(() => {
    let alive = true
    void api
      .readAssetPreview(asset.id, true)
      .then(p => {
        if (alive) setUrl(p.dataUrl)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [asset.id])
  return (
    <button type="button" title={asset.name} onClick={pick}>
      {url && <img src={url} alt="" />}
      <span>{asset.name}</span>
    </button>
  )
}

export function AssetPicker({ onPick }: { onPick: (path?: string) => void }) {
  const [assets, setAssets] = useState<Asset[]>()
  const [search, setSearch] = useState('')
  const [error, setError] = useState('')
  const [count, setCount] = useState(18)
  useEffect(() => {
    void api
      .listAssets(false)
      .then(setAssets)
      .catch(e => setError(String(e)))
  }, [])
  const results = assets?.filter(a => a.name.toLowerCase().includes(search.toLowerCase()))
  return (
    <div className="ls-flyout ls-add">
      <div className="ls-row">
        <strong>素材库</strong>
        <Tool name="close" label="关闭素材库" onClick={() => onPick()} />
      </div>
      <input type="search" placeholder="搜索图片" value={search} onChange={e => setSearch(e.target.value)} />
      <div className="ls-assets">
        {results?.slice(0, count).map(a => (
          <AssetChoice key={a.id} asset={a} pick={() => onPick(a.path)} />
        ))}
      </div>
      {error ||
        (!results ? (
          <span className="ls-muted-note">正在加载…</span>
        ) : !results.length ? (
          <span className="ls-muted-note">未找到图片</span>
        ) : results.length > count ? (
          <button type="button" className="ls-subtle-btn" onClick={() => setCount(count + 18)}>
            显示更多
          </button>
        ) : null)}
    </div>
  )
}
