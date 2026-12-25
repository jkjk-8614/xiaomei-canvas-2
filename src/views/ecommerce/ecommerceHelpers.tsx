import { useEffect, useRef, useState, type PointerEvent } from 'react'
import type { CanvasMaskStroke, CanvasRegion } from '../../api'
import { useDialogLightDismiss } from '../../components/dialogLightDismiss'
import {
  IconCheck,
  IconFolder,
  IconImage,
  IconImageTool,
  IconPlus,
  IconTrash,
  IconX,
} from '../../components/NavIcons'
import { useWorkbench } from '../../store'
import type { Asset } from '../../types'

export function EcommerceImageSlot({
  label,
  hint,
  paths,
  max,
  onChange,
  onPickLibrary,
}: {
  label: string
  hint: string
  paths: string[]
  max?: number
  onChange: (next: string[]) => void
  onPickLibrary: () => void
}) {
  const { pickImageFiles, ensureCanvasPreview, canvasPreviewCache, imageCache } = useWorkbench()

  useEffect(() => {
    for (const p of paths) {
      void ensureCanvasPreview(p)
    }
  }, [paths, ensureCanvasPreview])

  async function pickLocal() {
    const picked = await pickImageFiles(max !== 1)
    if (!picked.length) return
    const merged = max === 1 ? [picked[0]] : [...new Set([...paths, ...picked])]
    onChange(max ? merged.slice(0, max) : merged)
  }

  return (
    <div className="ec-slot-box">
      <div className="ec-slot-head">
        <div>
          <strong>{label}</strong>
          <small className="muted">{hint}</small>
        </div>
        <div className="ec-slot-actions">
          <span className="ec-count-pill">
            {max ? `${paths.length}/${max} 张` : `${paths.length} 张 · 不限数量`}
          </span>
          <button type="button" className="btn small" onClick={onPickLibrary}>
            <IconFolder size={13} /> 素材库
          </button>
        </div>
      </div>

      <div className="ec-thumb-strip">
        {paths.map((p, idx) => {
          const preview = canvasPreviewCache[p]?.url ?? imageCache[p]
          return (
            <div key={p} className="ec-thumb-item">
              {preview ? <img src={preview} alt="" /> : <IconImage size={20} />}
              <span className="ec-thumb-idx">{idx + 1}</span>
              <button
                type="button"
                className="ec-thumb-del"
                aria-label="移除图片"
                onClick={() => onChange(paths.filter((x) => x !== p))}
              >
                <IconX size={11} />
              </button>
            </div>
          )
        })}
        {(!max || paths.length < max) && (
          <button type="button" className="ec-add-tile" onClick={() => void pickLocal()}>
            <IconPlus size={18} />
            <span>添加图片</span>
            <small>选择本机文件</small>
          </button>
        )}
      </div>
    </div>
  )
}

export function AssetPickerModal({
  open,
  max,
  initialSelected,
  onConfirm,
  onClose,
}: {
  open: boolean
  max?: number
  initialSelected: string[]
  onConfirm: (paths: string[]) => void
  onClose: () => void
}) {
  const assets = useWorkbench((s) => s.assets)
  const ensureCanvasPreview = useWorkbench((s) => s.ensureCanvasPreview)
  const canvasPreviewCache = useWorkbench((s) => s.canvasPreviewCache)
  const imageCache = useWorkbench((s) => s.imageCache)

  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<string[]>(initialSelected)
  const dialogRef = useRef<HTMLDialogElement>(null)
  const lightDismiss = useDialogLightDismiss()

  useEffect(() => {
    const el = dialogRef.current
    if (!el) return
    if (open && !el.open) el.showModal()
    if (!open && el.open) el.close()
  }, [open])

  const activeAssets = assets.filter((item: Asset) => {
    if (item.deletedAt !== null) return false
    const q = query.trim().toLowerCase()
    if (!q) return true
    return item.name.toLowerCase().includes(q) || item.folder.toLowerCase().includes(q)
  })

  useEffect(() => {
    if (!open) return
    for (const item of activeAssets.slice(0, 32)) {
      void ensureCanvasPreview(item.path)
    }
  }, [open, activeAssets, ensureCanvasPreview])

  function togglePath(path: string) {
    setSelected((curr) => {
      if (curr.includes(path)) return curr.filter((x) => x !== path)
      if (max === 1) return [path]
      if (max && curr.length >= max) return curr
      return [...curr, path]
    })
  }

  return (
    <dialog
      ref={dialogRef}
      className="ec-picker-dialog"
      aria-labelledby="ec-picker-title"
      {...({ closedby: 'any' } as Record<string, string>)}
      onClose={onClose}
      onPointerDown={lightDismiss.onPointerDown}
      onPointerUp={lightDismiss.onPointerUp}
    >
      <header className="ec-picker-head">
        <h2 id="ec-picker-title">从素材库选择图片</h2>
        <button type="button" className="btn small" aria-label="关闭选择" onClick={onClose}>
          <IconX size={15} />
        </button>
      </header>
      <div className="ec-picker-bar">
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="搜索素材名称或文件夹…"
        />
        <span className="muted">
          已选 {selected.length}
          {max ? ` / ${max}` : ''}
        </span>
      </div>
      <div className="ec-picker-grid">
        {activeAssets.length === 0 ? (
          <div className="ec-picker-empty">素材库中暂无可选图片</div>
        ) : (
          activeAssets.slice(0, 48).map((item) => {
            const picked = selected.includes(item.path)
            const thumb = canvasPreviewCache[item.path]?.url ?? imageCache[item.path]
            return (
              <button
                key={item.id}
                type="button"
                className={`ec-picker-card ${picked ? 'selected' : ''}`}
                onClick={() => togglePath(item.path)}
              >
                <span className="ec-picker-thumb">
                  {thumb ? <img src={thumb} alt={item.name} loading="lazy" /> : <IconImage size={22} />}
                  {picked && (
                    <span className="ec-picker-check">
                      <IconCheck size={12} />
                    </span>
                  )}
                </span>
                <strong title={item.name}>{item.name}</strong>
              </button>
            )
          })
        )}
      </div>
      <footer className="ec-picker-foot">
        <button type="button" className="btn" onClick={onClose}>
          取消
        </button>
        <button
          type="button"
          className="btn primary"
          onClick={() => {
            onConfirm(selected)
            onClose()
          }}
        >
          确认选择 ({selected.length})
        </button>
      </footer>
    </dialog>
  )
}

export function CropRegionEditor({
  imagePath,
  region,
  onChange,
}: {
  imagePath?: string
  region: CanvasRegion
  onChange: (next: CanvasRegion) => void
}) {
  const { canvasPreviewCache, imageCache, ensureCanvasPreview } = useWorkbench()
  const dragStart = useRef<{ x: number; y: number } | null>(null)

  useEffect(() => {
    if (imagePath) void ensureCanvasPreview(imagePath)
  }, [imagePath, ensureCanvasPreview])

  const url = imagePath ? (canvasPreviewCache[imagePath]?.url ?? imageCache[imagePath]) : ''

  function pointOf(event: PointerEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect()
    return {
      x: Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)),
      y: Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height)),
    }
  }

  function updateDrag(event: PointerEvent<HTMLDivElement>) {
    if (!dragStart.current) return
    const p = pointOf(event)
    const x = Math.min(dragStart.current.x, p.x)
    const y = Math.min(dragStart.current.y, p.y)
    const width = Math.max(0.05, Math.abs(p.x - dragStart.current.x))
    const height = Math.max(0.05, Math.abs(p.y - dragStart.current.y))
    onChange({
      x: Math.round(x * 1000) / 1000,
      y: Math.round(y * 1000) / 1000,
      width: Math.min(1 - x, Math.round(width * 1000) / 1000),
      height: Math.min(1 - y, Math.round(height * 1000) / 1000),
    })
  }

  if (!imagePath) {
    return <div className="ec-canvas-placeholder">请先在上方添加场景图，随后可直接在图中拖拽框选裁切区域。</div>
  }

  return (
    <div className="ec-interactive-box">
      <div
        className="ec-crop-stage"
        onPointerDown={(event) => {
          if (event.button !== 0) return
          dragStart.current = pointOf(event)
          event.currentTarget.setPointerCapture(event.pointerId)
        }}
        onPointerMove={updateDrag}
        onPointerUp={(event) => {
          updateDrag(event)
          dragStart.current = null
        }}
        onPointerCancel={() => {
          dragStart.current = null
        }}
      >
        {url ? <img src={url} alt="场景图" draggable={false} /> : <IconImage size={28} />}
        <div
          className="ec-crop-rect"
          style={{
            left: `${region.x * 100}%`,
            top: `${region.y * 100}%`,
            width: `${region.width * 100}%`,
            height: `${region.height * 100}%`,
          }}
        />
      </div>
      <div className="ec-crop-coords">
        <span>左 {Math.round(region.x * 100)}%</span>
        <span>上 {Math.round(region.y * 100)}%</span>
        <span>宽 {Math.round(region.width * 100)}%</span>
        <span>高 {Math.round(region.height * 100)}%</span>
        <button
          type="button"
          className="btn small"
          onClick={() => onChange({ x: 0.15, y: 0.15, width: 0.7, height: 0.7 })}
        >
          重置选区
        </button>
      </div>
    </div>
  )
}

export function MaskPaintEditor({
  imagePath,
  strokes,
  onChange,
}: {
  imagePath?: string
  strokes: CanvasMaskStroke[]
  onChange: (next: CanvasMaskStroke[]) => void
}) {
  const { canvasPreviewCache, imageCache, ensureCanvasPreview } = useWorkbench()
  const [brushSize, setBrushSize] = useState(40)
  const [eraseMode, setEraseMode] = useState(false)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const drawingRef = useRef<CanvasMaskStroke | null>(null)

  useEffect(() => {
    if (imagePath) void ensureCanvasPreview(imagePath)
  }, [imagePath, ensureCanvasPreview])

  const url = imagePath ? (canvasPreviewCache[imagePath]?.url ?? imageCache[imagePath]) : ''

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    for (const stroke of strokes) {
      if (stroke.points.length === 0) continue
      ctx.save()
      ctx.globalCompositeOperation = stroke.erase ? 'destination-out' : 'source-over'
      ctx.strokeStyle = 'rgba(14, 116, 144, 0.55)'
      ctx.lineWidth = Math.max(4, (stroke.size / 1000) * canvas.width)
      ctx.beginPath()
      stroke.points.forEach((pt, idx) => {
        const px = pt.x * canvas.width
        const py = pt.y * canvas.height
        if (idx === 0) ctx.moveTo(px, py)
        else ctx.lineTo(px, py)
      })
      if (stroke.points.length === 1) {
        const pt = stroke.points[0]
        ctx.lineTo(pt.x * canvas.width + 0.5, pt.y * canvas.height + 0.5)
      }
      ctx.stroke()
      ctx.restore()
    }
  }, [strokes])

  function ptFromEvent(event: PointerEvent<HTMLCanvasElement>) {
    const rect = event.currentTarget.getBoundingClientRect()
    return {
      x: Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)),
      y: Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height)),
    }
  }

  if (!imagePath) {
    return <div className="ec-canvas-placeholder">请先在上方添加待编辑图片，随后可在图中涂抹需要重绘的区域。</div>
  }

  return (
    <div className="ec-interactive-box">
      <div className="ec-mask-tools">
        <button
          type="button"
          className={`btn small ${!eraseMode ? 'primary' : ''}`}
          onClick={() => setEraseMode(false)}
        >
          <IconImageTool tool="brush" size={14} /> 涂抹
        </button>
        <button
          type="button"
          className={`btn small ${eraseMode ? 'primary' : ''}`}
          onClick={() => setEraseMode(true)}
        >
          <IconImageTool tool="eraser" size={14} /> 橡皮
        </button>
        <label className="ec-brush-range">
          <span>笔刷 {brushSize}</span>
          <input
            type="range"
            min={8}
            max={120}
            value={brushSize}
            onChange={(e) => setBrushSize(Number(e.target.value))}
          />
        </label>
        <button
          type="button"
          className="btn small"
          disabled={strokes.length === 0}
          onClick={() => onChange(strokes.slice(0, -1))}
        >
          <IconImageTool tool="undo" size={14} /> 撤销
        </button>
        <button
          type="button"
          className="btn small"
          disabled={strokes.length === 0}
          onClick={() => onChange([])}
        >
          <IconTrash size={13} /> 清空
        </button>
      </div>

      <div className="ec-mask-stage">
        {url ? <img src={url} alt="待重绘图片" draggable={false} /> : <IconImage size={28} />}
        <canvas
          ref={canvasRef}
          width={640}
          height={480}
          className="ec-mask-canvas"
          onPointerDown={(event) => {
            if (event.button !== 0) return
            const nextStroke: CanvasMaskStroke = {
              erase: eraseMode,
              size: brushSize,
              points: [ptFromEvent(event)],
            }
            drawingRef.current = nextStroke
            onChange([...strokes, nextStroke])
            event.currentTarget.setPointerCapture(event.pointerId)
          }}
          onPointerMove={(event) => {
            if (!drawingRef.current) return
            const pt = ptFromEvent(event)
            drawingRef.current = {
              ...drawingRef.current,
              points: [...drawingRef.current.points, pt],
            }
            onChange([...strokes.slice(0, -1), drawingRef.current])
          }}
          onPointerUp={() => {
            drawingRef.current = null
          }}
          onPointerCancel={() => {
            drawingRef.current = null
          }}
        />
      </div>
    </div>
  )
}
