import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from 'react'
import type { CanvasExpansion } from '../../../api'
import { closeDialogOrPopover } from '../../../components/dialogLightDismiss'
import { IconArrowRight, IconImageTool, IconPlus, IconReload, IconSparkle, IconTarget } from '../../../components/NavIcons'
import { canvasImageEditProviders } from '../../../providerCapabilities'
import { useWorkbench } from '../../../store'
import { CanvasPaintModel, PaintPopover } from '../paint/CanvasPaintControls'
import { NodeError } from '../graph/CanvasNodeTools'
import type { useNodeAction } from '../graph/canvasNodeData'
import { pickDefaultImageModel } from '../paint/canvasPaintParams'
import {
  aspectRatio, centerSource, changeFrame, edges, expansionOutput, fitExpansion, presetFrame, ratios,
  resolutions, resizeView, zoomExpansion, type Edge, type ExpansionView, type Frame, type Ratio, type Resolution, type Size,
} from './canvasExpansion'
import './CanvasImageExpand.css'

type Gesture = {
  pointer: number; origin: Frame; x: number; y: number; view: ExpansionView; edge?: Edge; pan: boolean
}

function ExpansionChoice<T extends string | number>({ label, title, value, options, render, onSelect, disabled }: {
  label: string; title: string; value: T; options: readonly T[]; render: (value: T, menu: boolean) => ReactNode
  onSelect: (value: T) => void; disabled: boolean
}) {
  const ratio = title === '比例'
  return <PaintPopover kind="parameters" label={label} title={title} disabled={disabled}
    className="outpaint-choice" panelClassName={`outpaint-menu${ratio ? ' outpaint-ratios' : ''}`}
    button={<>{ratio && <IconImageTool tool="table" size={15} />}{title}<strong>{render(value, false)}</strong></>}>
    <div className="outpaint-options">
      {options.map(option => <button key={option} type="button" aria-pressed={option === value} disabled={disabled}
        onClick={event => {
          onSelect(option)
          closeDialogOrPopover(event.currentTarget)
        }}>{render(option, true)}</button>)}
    </div>
  </PaintPopover>
}

function ratioTile(ratio: Ratio, menu: boolean) {
  if (!menu) return ratio === 'Auto' ? '自适应' : ratio
  const [w, h] = ratio === 'Auto' ? [4, 3] : ratio.split(':').map(Number)
  return <><span className="outpaint-ratio-shape" aria-hidden="true"
    style={{ width: Math.max(6, 24 * w / Math.max(w, h)), height: Math.max(6, 18 * h / Math.max(w, h)) }} />
    {ratio === 'Auto' ? '自适应' : ratio}</>
}

const qualities = { auto: '自动', low: '低', medium: '中', high: '高' }
const zoomStep = 1.12

export function CanvasImageExpand({ url, dimensions, preferred, action, onExpand }: {
  url: string; dimensions: Size; preferred?: { providerId?: string; model?: string }
  action: ReturnType<typeof useNodeAction>; onExpand: (input: CanvasExpansion) => Promise<void>
}) {
  const allProviders = useWorkbench(state => state.providers)
  const providers = canvasImageEditProviders(allProviders)
  const [selection, select] = useState(preferred)
  const provider = providers.find(item => item.id === selection?.providerId) ?? providers[0]
  const model = provider ? pickDefaultImageModel(provider, provider.id === selection?.providerId ? selection.model : undefined) : ''
  const [ratio, setRatio] = useState<Ratio | '原比例'>('Auto')
  const [dark, setDark] = useState(true)
  const [resolution, setResolution] = useState<Resolution>('4K')
  const [multiple, setMultiple] = useState(1.5)
  const [count, setCount] = useState(1)
  const [quality, setQuality] = useState<CanvasExpansion['quality']>('auto')
  const [prompt, setPrompt] = useState('')
  const [frame, setFrame] = useState(() => presetFrame(dimensions, multiple, 'Auto'))
  const [viewport, setViewport] = useState<Size>([1200, 640])
  const [manualView, setView] = useState<ExpansionView>()
  const [space, setSpace] = useState(false)
  const stage = useRef<HTMLDivElement>(null)
  const gesture = useRef<Gesture | undefined>(undefined)
  const [width, height] = dimensions
  const centered = centerSource(frame, dimensions)
  const view = manualView ?? fitExpansion(frame, viewport)
  const { scale } = view
  const output = expansionOutput(frame, dimensions, resolution)

  function restoreStageFocus(event: MouseEvent) {
    const button = (event.target as Element).closest('button')
    if (!event.detail || !button || button.hasAttribute('popovertarget')) return
    if (button.closest('.paint-popover')?.matches(':is(:popover-open, [open])')) return
    stage.current?.focus({ preventScroll: true })
  }

  useLayoutEffect(() => {
    const element = stage.current!
    element.focus({ preventScroll: true })
    const observer = new ResizeObserver(([{ contentRect }]) => {
      if (contentRect.width && contentRect.height) {
        setViewport([contentRect.width, contentRect.height])
        setView(undefined)
      }
    })
    observer.observe(element)
    function releaseSpace() { setSpace(false) }
    function keyUp(event: globalThis.KeyboardEvent) { if (event.code === 'Space') releaseSpace() }
    window.addEventListener('keyup', keyUp)
    window.addEventListener('blur', releaseSpace)
    return () => {
      observer.disconnect()
      window.removeEventListener('keyup', keyUp)
      window.removeEventListener('blur', releaseSpace)
    }
  }, [])

  useEffect(() => {
    const element = stage.current!
    function wheel(event: WheelEvent) {
      event.preventDefault()
      if (!event.deltaY || gesture.current || action.busy) return
      const rect = element.getBoundingClientRect()
      const x = (event.clientX - rect.left - rect.width / 2) * viewport[0] / rect.width
      const y = (event.clientY - rect.top - rect.height / 2) * viewport[1] / rect.height
      setView(current => zoomExpansion(current ?? fitExpansion(frame, viewport), event.deltaY < 0 ? zoomStep : 1 / zoomStep, x, y))
    }
    element.addEventListener('wheel', wheel, { passive: false })
    return () => element.removeEventListener('wheel', wheel)
  }, [frame, viewport, action.busy])

  function adjust(origin: Frame, startView: ExpansionView, dx: number, dy: number, edge: Edge | undefined, alt: boolean) {
    const next = changeFrame(origin, dimensions, dx, dy, edge, alt, ratio === '原比例' ? width / height : aspectRatio(ratio))
    setFrame(next)
    if (edge) setView(resizeView(startView, origin, next))
  }

  function begin(event: PointerEvent<HTMLDivElement>) {
    if (!event.isPrimary || event.button !== 0 || gesture.current || action.busy) return
    const target = (event.target as Element).closest('button')
    const edge = edges.find(item => item[2] === target?.dataset.edge)
    event.preventDefault()
    event.currentTarget.focus({ preventScroll: true })
    if (!space && !edge && !target?.classList.contains('outpaint-source')) return
    event.currentTarget.setPointerCapture(event.pointerId)
    gesture.current = { pointer: event.pointerId, origin: frame, x: event.clientX, y: event.clientY, view, edge, pan: space }
  }

  function move(event: PointerEvent<HTMLDivElement>) {
    const active = gesture.current
    if (!active || active.pointer !== event.pointerId) return
    const dx = event.clientX - active.x
    const dy = event.clientY - active.y
    if (active.pan) {
      setView({ ...active.view, x: active.view.x + dx, y: active.view.y + dy })
    } else {
      adjust(active.origin, active.view, dx / active.view.scale, dy / active.view.scale, active.edge, event.altKey)
    }
  }

  function stageKey(event: KeyboardEvent<HTMLDivElement>) {
    if (action.busy || event.nativeEvent.isComposing) return
    if (event.code === 'Space') {
      event.preventDefault()
      setSpace(true)
      return
    }
    if (event.key === 'Enter') return enter(event)
    const direction = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key]
    if (!direction) return
    event.preventDefault()
    const step = event.shiftKey ? 8 : 1
    const edge = edges.find(item => item[2] === (event.target as HTMLElement).dataset.edge)
    adjust(frame, view, direction[0] * step, direction[1] * step, edge, event.altKey)
  }

  function reset(nextMultiple = multiple, nextRatio = ratio) {
    setMultiple(nextMultiple)
    setRatio(nextRatio)
    setFrame(presetFrame(dimensions, nextMultiple, nextRatio === '原比例' ? 'Auto' : nextRatio))
    setView(undefined)
  }

  function enter(event: KeyboardEvent) {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || event.repeat) return
    event.preventDefault()
    submit()
  }

  function submit() {
    if (action.busy || output.error || gesture.current) return
    void action.run(async () => {
      if (!provider || !model) throw new Error('请先在 API 设置添加支持图片编辑的生图模型并填写密钥')
      const { margins, resolution, size } = output
      await onExpand({ providerId: provider.id, model, margins, resolution, count, quality, prompt, size })
    })
  }

  return <>
    <div className="outpaint-range" role="group" aria-label="扩图范围" onClick={restoreStageFocus}>
      <ExpansionChoice label="选择扩图比例" title="比例" value={ratio} options={['原比例', ...ratios] as const}
        render={(value, menu) => value === '原比例' ? '原比例' : ratioTile(value, menu)}
        onSelect={value => reset(multiple, value)} disabled={action.busy} />
      <div className="outpaint-multiples" role="group" aria-label="扩图倍数">
        <span>倍数</span>
        {[1.5, 2, 3].map(value => <button key={value} type="button" aria-pressed={value === multiple} disabled={action.busy}
          onClick={() => reset(value)}>{value}×</button>)}
      </div>
      <button type="button" disabled={action.busy || (centered.x === frame.x && centered.y === frame.y)}
        onClick={() => setFrame(centered)}><IconTarget size={15} />居中原图</button>
      <button type="button" disabled={action.busy} title="按当前比例与倍数重置范围，并居中原图"
        onClick={() => reset()}><IconReload size={14} />重置范围</button>
      <div className="outpaint-size">
        原图 {width}×{height}<IconArrowRight size={13} /><strong>输出 {output.size.replace('x', '×')}</strong>
        <span>{ratio === 'Auto' ? output.ratio : ratio}</span>
      </div>
    </div>
    <div className="outpaint-workspace">
      <div ref={stage} className="outpaint-stage" role="region" aria-label="扩图工作区" tabIndex={0} data-pan={space || undefined}
        onPointerDown={begin} onPointerMove={move} onPointerUp={move}
        onLostPointerCapture={() => { gesture.current = undefined }} onKeyDown={stageKey}>
        <div className="outpaint-frame" data-dark={dark} style={{
          width: frame.width * scale, height: frame.height * scale,
          transform: `translate(calc(-50% + ${view.x}px), calc(-50% + ${view.y}px))`,
        }}>
          <button type="button" className="outpaint-source" aria-label="移动原图，可用方向键移动" disabled={action.busy}
            style={{ left: frame.x * scale, top: frame.y * scale, width: width * scale, height: height * scale }}>
            <img src={url} alt="原图" draggable={false} />
          </button>
          {edges.map(edge => <button key={edge[2]} type="button" className="outpaint-edge"
            data-edge={edge[2]} data-h={edge[0]} data-v={edge[1]} aria-label={`调整扩图${edge[2]}，可用方向键调整`}
            style={{ left: `${(edge[0] + 1) * 50}%`, top: `${(edge[1] + 1) * 50}%` }}
            disabled={action.busy} />)}
        </div>
      </div>
      <div className="outpaint-zoom" role="group" aria-label="扩图视图" onClick={restoreStageFocus}>
        <button type="button" title="缩小" aria-label="缩小" onClick={() => setView(zoomExpansion(view, 1 / zoomStep))}>−</button>
        <span>{(scale * 100).toFixed(scale < .1 ? 1 : 0)}%</span>
        <button type="button" title="放大" aria-label="放大" onClick={() => setView(zoomExpansion(view, zoomStep))}><IconPlus size={14} /></button>
        <button type="button" title="适应窗口" onClick={() => setView(undefined)}>适应</button>
      </div>
    </div>
    <footer className="outpaint-footer" aria-label="扩图参数">
      <NodeError error={output.error || action.error} />
      <div className="xm-expand-quick" role="group" aria-label="快捷画幅" onClick={restoreStageFocus}>
        {(['原比例', '21:9', '16:9', '4:3', '1:1', '3:4', '9:16', 'Auto'] as const).map(value =>
          <button type="button" key={value} aria-pressed={ratio === value} disabled={action.busy}
            onClick={() => reset(multiple, value)}>
            <i style={{ aspectRatio: value === '原比例' ? width / height : aspectRatio(value) ?? 1 }} />
            {value === 'Auto' ? '自适应' : value}
          </button>)}
        <button type="button" title="切换扩图区域的预览底色，不影响生成" onClick={() => setDark(!dark)}>
          {dark ? '棋盘格预览' : '深色预览'}
        </button>
      </div>
      <div className="outpaint-description">
        <label><IconSparkle size={16} />
          <input aria-label="扩图描述" placeholder="补充扩展画面描述（可选），如：自然延伸桌布材质与柔和自然光" value={prompt}
            disabled={action.busy} onKeyDown={enter} onChange={event => setPrompt(event.target.value)} />
        </label>
        <button type="button" className="outpaint-run" disabled={action.busy || !!output.error} onClick={submit}>
          <IconImageTool tool="expand" size={16} />{action.busy ? '正在提交…' : '开始扩图'}
        </button>
      </div>
      <div className="outpaint-controls" onClick={restoreStageFocus}>
        <CanvasPaintModel providers={providers} activeProvider={provider} model={model}
          buttonLabel="选择扩图模型" disabled={action.busy} onSelect={(providerId, model) => select({ providerId, model })} />
        <ExpansionChoice label="选择扩图分辨率" title="分辨率" value={resolution} options={resolutions}
          render={value => value === 'Auto' ? '自动' : value} onSelect={setResolution} disabled={action.busy} />
        <ExpansionChoice label="选择扩图生成张数" title="数量" value={count} options={[1, 2, 3, 4, 5, 6, 7, 8]}
          render={value => `${value} 张`} onSelect={setCount} disabled={action.busy} />
        <ExpansionChoice label="扩图画质" title="画质" value={quality} options={['auto', 'low', 'medium', 'high'] as const}
          render={value => qualities[value]} onSelect={setQuality} disabled={action.busy} />
        <div className="outpaint-shortcuts"><kbd>Alt</kbd> 中心缩放 · <kbd>空格</kbd> 拖动画布 · <kbd>Enter</kbd> 开始扩图</div>
      </div>
    </footer>
  </>
}
