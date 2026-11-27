import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import type { CanvasExpansion } from '../api'
import { IconImageTool, IconX } from '../components/NavIcons'
import { canvasImageEditProviders } from '../providerCapabilities'
import { useWorkbench } from '../store'
import { CanvasPaintModel } from './CanvasPaintControls'
import { NodeError } from './CanvasNodeTools'
import type { useNodeAction } from './canvasNodeData'
import './CanvasImageExpand.css'

const ratios = ['Auto', '1:1', '1:4', '1:8', '2:3', '3:2', '3:4', '4:1', '4:3', '4:5', '5:4', '8:1', '9:16', '16:9', '21:9'] as const
const resolutions = ['Auto', '1K', '2K', '4K'] as const
const edges = [
  [-1, -1, '左上角'], [0, -1, '上边'], [1, -1, '右上角'], [1, 0, '右边'],
  [1, 1, '右下角'], [0, 1, '下边'], [-1, 1, '左下角'], [-1, 0, '左边'],
] as const
type Ratio = typeof ratios[number]
type Resolution = typeof resolutions[number]
type Edge = typeof edges[number]
type Size = readonly [number, number]
type Frame = { width: number; height: number; x: number; y: number }
type Gesture = { pointer: number; origin: Frame; x: number; y: number; displayScale: number; edge?: Edge }

function aspectRatio(ratio: Ratio) {
  if (ratio === 'Auto') return undefined
  const [width, height] = ratio.split(':').map(Number)
  return width / height
}

function presetFrame([sourceWidth, sourceHeight]: Size, multiple: number, ratio: Ratio): Frame {
  let width = sourceWidth * multiple
  let height = sourceHeight * multiple
  const aspect = aspectRatio(ratio)
  if (aspect) {
    width = Math.max(width, height * aspect)
    height = Math.max(height, width / aspect)
  }
  return { width, height, x: (width - sourceWidth) / 2, y: (height - sourceHeight) / 2 }
}

function expandAxis(length: number, sourceStart: number, sourceLength: number, side: number, delta: number, alt: boolean) {
  if (!side) return { length, sourceStart }
  if (alt) {
    const inset = Math.min(sourceStart, length - sourceStart - sourceLength)
    const extra = Math.max(-inset, side * delta)
    return { length: length + 2 * extra, sourceStart: sourceStart + extra }
  }
  if (side < 0) {
    const movement = Math.min(sourceStart, delta)
    return { length: length - movement, sourceStart: sourceStart - movement }
  }
  return { length: Math.max(sourceStart + sourceLength, length + delta), sourceStart }
}

function minimumLength(length: number, sourceStart: number, sourceLength: number, side: number, symmetric: boolean) {
  if (symmetric || !side) {
    return 2 * Math.max(length / 2 - sourceStart, sourceStart + sourceLength - length / 2)
  }
  return side < 0 ? length - sourceStart : sourceStart + sourceLength
}

function sourceOffset(sourceStart: number, change: number, side: number, symmetric: boolean) {
  if (symmetric || !side) return sourceStart + change / 2
  return side < 0 ? sourceStart + change : sourceStart
}

function changeFrame(frame: Frame, size: Size, dx: number, dy: number, edge?: Edge, alt = false, aspect?: number): Frame {
  if (!edge) return { ...frame, x: Math.max(0, Math.min(frame.width - size[0], frame.x + dx)),
    y: Math.max(0, Math.min(frame.height - size[1], frame.y + dy)) }
  const x = expandAxis(frame.width, frame.x, size[0], edge[0], dx, alt)
  const y = expandAxis(frame.height, frame.y, size[1], edge[1], dy, alt)
  if (aspect) {
    const driveByWidth = edge[0] !== 0 && (!edge[1] || Math.abs(dx) >= Math.abs(dy) * aspect)
    const minWidth = minimumLength(frame.width, frame.x, size[0], edge[0], alt)
    const minHeight = minimumLength(frame.height, frame.y, size[1], edge[1], alt)
    const width = Math.max(minWidth, minHeight * aspect, driveByWidth ? x.length : y.length * aspect)
    const height = width / aspect
    return {
      width, height,
      x: sourceOffset(frame.x, width - frame.width, edge[0], alt),
      y: sourceOffset(frame.y, height - frame.height, edge[1], alt),
    }
  }
  return { width: x.length, height: y.length, x: x.sourceStart, y: y.sourceStart }
}

function ExpansionChoice<T extends string | number>({ label, title, value, options, render, onSelect, disabled }: {
  label: string; title: string; value: T; options: readonly T[]; render: (value: T, menu: boolean) => ReactNode
  onSelect: (value: T) => void; disabled: boolean
}) {
  const details = useRef<HTMLDetailsElement>(null)
  const summary = useRef<HTMLElement>(null)
  return <details ref={details} className={`outpaint-choice${title === '比例' ? ' outpaint-ratios' : ''}`}
    onBlur={event => {
      if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false
    }}
    onKeyDown={event => {
      if (event.key === 'Escape' && event.currentTarget.open) {
        event.preventDefault()
        event.stopPropagation()
        event.currentTarget.open = false
        summary.current?.focus()
      }
    }}>
    <summary ref={summary} aria-label={label} aria-disabled={disabled}
      onClick={event => { if (disabled) event.preventDefault() }}>{render(value, false)}<span className="paint-control-chevron" /></summary>
    <div className="outpaint-choice-menu" role="group" aria-label={title}>
      <span>{title}</span>
      <div>{options.map(option => <button key={option} type="button" aria-pressed={option === value} disabled={disabled}
        onClick={() => {
          onSelect(option)
          if (details.current) details.current.open = false
          summary.current?.focus()
        }}>{render(option, true)}</button>)}</div>
    </div>
  </details>
}

function ratioTile(ratio: Ratio, menu: boolean) {
  if (!menu) return ratio
  const [w, h] = ratio === 'Auto' ? [4, 3] : ratio.split(':').map(Number)
  return <><span className="outpaint-ratio-shape" aria-hidden="true"
    style={{ width: Math.max(6, 24 * w / Math.max(w, h)), height: Math.max(6, 18 * h / Math.max(w, h)) }} />
    {ratio === 'Auto' ? '自适应' : ratio}</>
}

export function CanvasImageExpand({ url, dimensions, preferred, action, onExpand, close }: {
  url: string; dimensions: Size; preferred?: { providerId?: string; model?: string }
  action: ReturnType<typeof useNodeAction>; onExpand: (input: CanvasExpansion) => Promise<void>; close: () => void
}) {
  const allProviders = useWorkbench(state => state.providers)
  const providers = canvasImageEditProviders(allProviders)
  const [selection, select] = useState(preferred)
  const provider = providers.find(item => item.id === selection?.providerId)
    ?? providers.find(item => item.models.some(model => item.modelKinds?.[model] === 'image')) ?? providers[0]
  const model = provider?.models.find(model => model === selection?.model)
    ?? provider?.models.find(model => provider.modelKinds?.[model] === 'image') ?? provider?.models[0] ?? ''
  const [ratio, setRatio] = useState<Ratio>('Auto')
  const frameAspect = aspectRatio(ratio)
  const [resolution, setResolution] = useState<Resolution>('4K')
  const [multiple, setMultiple] = useState(1.5)
  const [count, setCount] = useState(1)
  const [quality, setQuality] = useState<CanvasExpansion['quality']>('auto')
  const [prompt, setPrompt] = useState('')
  const [frame, setFrame] = useState(() => presetFrame(dimensions, multiple, ratio))
  const [viewport, setViewport] = useState<Size>([1250, 664])
  const [zoom, setZoom] = useState(1)
  const stage = useRef<HTMLDivElement>(null)
  const gesture = useRef<Gesture | undefined>(undefined)
  const [width, height] = dimensions
  const aspect = width / height
  const displayScale = Math.min(1120, viewport[0] - 38, Math.min(750, viewport[1] + 88) * aspect) / width * zoom
  const hasExpansion = frame.width - width >= 1 || frame.height - height >= 1

  useEffect(() => {
    const element = stage.current
    if (!element) return
    const observer = new ResizeObserver(([entry]) => setViewport([Math.max(39, entry.contentRect.width + 38), entry.contentRect.height + 38]))
    observer.observe(element)
    function wheel(event: WheelEvent) {
      if (!event.deltaY || event.shiftKey) return
      event.preventDefault()
      setZoom(value => Math.max(.18, Math.min(4, value * (event.deltaY < 0 ? 1.12 : 1 / 1.12))))
    }
    element.addEventListener('wheel', wheel, { passive: false })
    return () => {
      observer.disconnect()
      element.removeEventListener('wheel', wheel)
    }
  }, [])

  function move(event: PointerEvent<HTMLElement>, finish = false) {
    const active = gesture.current
    if (!active || active.pointer !== event.pointerId) return
    if (finish) gesture.current = undefined
    setFrame(changeFrame(active.origin, dimensions, (event.clientX - active.x) / active.displayScale,
      (event.clientY - active.y) / active.displayScale, active.edge, event.altKey, frameAspect))
  }

  function handleEvents(edge?: Edge) {
    return {
      onPointerDown(event: PointerEvent<HTMLElement>) {
        if (!event.isPrimary || event.button !== 0 || action.busy) return
        event.currentTarget.setPointerCapture(event.pointerId)
        gesture.current = { pointer: event.pointerId, origin: frame, x: event.clientX, y: event.clientY, displayScale, edge }
      },
      onPointerMove: (event: PointerEvent<HTMLElement>) => move(event),
      onPointerUp: (event: PointerEvent<HTMLElement>) => move(event, true),
      onLostPointerCapture() { gesture.current = undefined },
      onKeyDown(event: KeyboardEvent<HTMLElement>) {
        const direction = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key]
        if (!direction || action.busy) return
        event.preventDefault()
        const step = event.shiftKey ? 8 : 1
        setFrame(current => changeFrame(current, dimensions, direction[0] * step, direction[1] * step, edge, event.altKey, frameAspect))
      },
    }
  }

  function reset(nextMultiple = multiple, nextRatio = ratio) {
    setFrame(presetFrame(dimensions, nextMultiple, nextRatio))
    if (stage.current) stage.current.scrollTo(0, 0)
  }

  function submit() {
    void action.run(async () => {
      if (!provider || !model) throw new Error('请先在 API 设置添加支持图片编辑的生图模型并填写密钥')
      const margins = {
        left: Math.round(frame.x), right: Math.round(frame.width - frame.x - width),
        top: Math.round(frame.y), bottom: Math.round(frame.height - frame.y - height),
      }
      const choices = { Auto: undefined, '1K': 1024, '2K': 2048, '4K': 3840 } as const
      const pixelsWide = width + margins.left + margins.right
      const pixelsHigh = height + margins.top + margins.bottom
      const resolutionEdge = choices[resolution]
      const factor = resolutionEdge ? resolutionEdge / Math.max(pixelsWide, pixelsHigh) : 1
      const size = `${Math.max(1, Math.round(pixelsWide * factor))}x${Math.max(1, Math.round(pixelsHigh * factor))}`
      await onExpand({ providerId: provider.id, model, margins, resolution: resolutionEdge, count, quality, prompt, size })
    })
  }

  return <>
    <div ref={stage} className="outpaint-stage" role="region" aria-label="扩图工作区" tabIndex={0}>
      <div className="outpaint-frame" style={{ width: frame.width * displayScale, height: frame.height * displayScale }}>
        <button type="button" className="outpaint-source" aria-label="移动原图，可用方向键移动" disabled={action.busy}
          style={{ left: frame.x * displayScale, top: frame.y * displayScale, width: width * displayScale, height: height * displayScale }}
          {...handleEvents()}>
          <img src={url} alt="原图" draggable={false} />
        </button>
        {edges.map(edge => <button key={edge[2]} type="button" className="outpaint-edge"
          data-h={edge[0]} data-v={edge[1]} aria-label={`调整扩图${edge[2]}，可用方向键调整`}
          style={{ left: `${(edge[0] + 1) * 50}%`, top: `${(edge[1] + 1) * 50}%` }}
          disabled={action.busy} {...handleEvents(edge)} />)}
      </div>
    </div>
    <footer className="outpaint-footer" aria-label="扩图参数">
      <div className="outpaint-footer-note">
        <span>拖动原图调整位置 · 拖动边框扩展范围 · Alt 拖动边框从中心调整</span>
        <NodeError error={action.error} />
      </div>
      <div className="outpaint-controls">
        <button type="button" className="outpaint-close" aria-label="关闭扩图" disabled={action.busy} onClick={close}><IconX size={15} /></button>
        <CanvasPaintModel providers={providers} activeProvider={provider} model={model}
          buttonLabel="选择扩图模型" disabled={action.busy} onSelect={(providerId, model) => select({ providerId, model })} />
        <ExpansionChoice label="选择扩图比例" title="比例" value={ratio} options={ratios} render={ratioTile}
          onSelect={value => { setRatio(value); reset(multiple, value) }} disabled={action.busy} />
        <ExpansionChoice label="选择扩图分辨率" title="分辨率" value={resolution} options={resolutions} render={value => value}
          onSelect={setResolution} disabled={action.busy} />
        <ExpansionChoice label="选择扩图生成张数" title="生成张数" value={count} options={[1, 2, 3, 4, 5, 6, 7, 8]}
          render={value => `${value} 张`} onSelect={setCount} disabled={action.busy} />
        <div className="outpaint-multiples" role="group" aria-label="扩图倍数">
          {[1.5, 2, 3].map(value => <button key={value} type="button" aria-pressed={value === multiple} disabled={action.busy}
            onClick={() => { setMultiple(value); reset(value) }}>{value}x</button>)}
        </div>
        <button type="button" disabled={action.busy} title="按当前比例与倍数重置范围，并居中原图" onClick={() => reset()}>重置范围</button>
        <select aria-label="扩图质量" value={quality} disabled={action.busy}
          onChange={event => setQuality(event.target.value as CanvasExpansion['quality'])}>
          <option value="auto">自动质量</option><option value="low">低</option><option value="medium">中</option><option value="high">高</option>
        </select>
        <input className="outpaint-prompt" aria-label="扩图描述" placeholder="扩图描述（可选）" value={prompt}
          disabled={action.busy} onChange={event => setPrompt(event.target.value)} />
        <button type="button" className="outpaint-run" aria-label={action.busy ? '正在扩图' : '开始扩图'}
          title={action.busy ? '正在扩图' : '开始扩图'} disabled={action.busy || !hasExpansion} onClick={submit}>
          <IconImageTool tool={action.busy ? 'generate' : 'play'} size={22} />
        </button>
      </div>
    </footer>
  </>
}
