import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { isCanvasPreviewProtocolUrl } from '../../../canvasPreviewLoader'
import { IconGlobe, IconImageTool } from '../../../components/NavIcons'
import { NodeError } from '../graph/CanvasNodeTools'
import { useNodeAction } from '../graph/canvasNodeData'

const ratios = ['1:1', '2:3', '3:2', '3:4', '4:3', '9:16', '16:9', '21:9', '9:21']
const initialView = { yaw: 0, pitch: 0, field: 75 }
type View = typeof initialView

function clamp(value: number, minimum: number, maximum: number) {
  return Math.max(minimum, Math.min(maximum, value))
}

function renderFrame(canvas: HTMLCanvasElement, texture: ImageData, ratio: number, view: View, edge: number) {
  const width = Math.max(1, Math.round(edge * Math.min(1, ratio)))
  const height = Math.max(1, Math.round(edge / Math.max(1, ratio)))
  if (canvas.width !== width) canvas.width = width
  if (canvas.height !== height) canvas.height = height
  const context = canvas.getContext('2d', { alpha: false })
  if (!context) throw new Error('无法渲染全景')
  const frame = context.createImageData(width, height)
  const source = texture.data
  const target = frame.data
  const scale = Math.tan(view.field * Math.PI / 360) * 2 / height
  const sin = Math.sin(view.pitch)
  const cos = Math.cos(view.pitch)
  const rays = Float64Array.from({ length: width }, (_, column) => (column + .5 - width / 2) * scale)
  let index = 0
  for (let row = 0; row < height; row++) {
    const y = (height / 2 - row - .5) * scale
    const vertical = y * cos + sin
    const forward = cos - y * sin
    for (const x of rays) {
      const longitude = (Math.atan2(x, forward) + view.yaw) / (2 * Math.PI) + .5
      const latitude = .5 - Math.atan2(vertical, Math.hypot(x, forward)) / Math.PI
      const u = (longitude - Math.floor(longitude)) * texture.width - .5
      const v = clamp(latitude * texture.height - .5, 0, texture.height - 1)
      const left = Math.floor(u)
      const top = Math.floor(v)
      const xWeight = u - left
      const yWeight = v - top
      const column = (left + texture.width) % texture.width
      const next = (column + 1) % texture.width
      const a = (top * texture.width + column) * 4
      const b = (top * texture.width + next) * 4
      const stride = top < texture.height - 1 ? texture.width * 4 : 0
      for (let channel = 0; channel < 3; channel++) {
        const upper = source[a + channel] * (1 - xWeight) + source[b + channel] * xWeight
        const lower = source[a + stride + channel] * (1 - xWeight) + source[b + stride + channel] * xWeight
        target[index++] = upper * (1 - yWeight) + lower * yWeight
      }
      target[index++] = 255
    }
  }
  context.putImageData(frame, 0, 0)
}

export function CanvasImagePanorama({ url, dimensions, tools, onClose }: {
  url: string
  dimensions: readonly [number, number]
  tools: ReactNode
  onClose: () => void
}) {
  const [ratio, setRatio] = useState('16:9')
  const [custom, setCustom] = useState(['16', '9'])
  const [view, setView] = useState(initialView)
  const [interacting, setInteracting] = useState(false)
  const [texture, setTexture] = useState<ImageData>()
  const [problem, setProblem] = useState('')
  const preview = useRef<HTMLCanvasElement>(null)
  const start = useRef<{ pointer: number; x: number; y: number; view: View } | undefined>(undefined)
  const settle = useRef<number>(0)
  const download = useNodeAction()
  const [width, height] = ratio === '自定义' ? custom.map(Number) : ratio.split(':').map(Number)
  const validRatio = [width, height].every(value => Number.isInteger(value) && value >= 1 && value <= 999)
  const [lastRatio, setLastRatio] = useState(16 / 9)
  const aspect = validRatio ? width / height : lastRatio

  useEffect(() => {
    const image = new Image()
    let cancelled = false
    image.onload = () => {
      if (cancelled) return
      try {
        const source = document.createElement('canvas')
        const scale = Math.min(1, 4096 / Math.max(image.naturalWidth, image.naturalHeight))
        source.width = Math.max(1, Math.round(image.naturalWidth * scale))
        source.height = Math.max(1, Math.round(image.naturalHeight * scale))
        const context = source.getContext('2d', { alpha: false })
        if (!context) throw new Error('无法读取全景图像')
        context.drawImage(image, 0, 0, source.width, source.height)
        setTexture(context.getImageData(0, 0, source.width, source.height))
      } catch {
        setProblem('无法读取全景图像')
      }
    }
    image.onerror = () => { if (!cancelled) setProblem('无法读取全景图像') }
    if (isCanvasPreviewProtocolUrl(url)) image.crossOrigin = 'anonymous'
    image.src = url
    return () => { cancelled = true; image.onload = null; image.onerror = null }
  }, [url])

  useEffect(() => {
    const canvas = preview.current
    if (!canvas || !texture) return
    const frame = requestAnimationFrame(() => {
      try {
        renderFrame(canvas, texture, aspect, view, interacting ? 720 : 1536)
      } catch {
        setProblem('无法渲染全景')
      }
    })
    return () => cancelAnimationFrame(frame)
  }, [aspect, interacting, texture, view])

  useEffect(() => {
    const canvas = preview.current
    if (!canvas) return
    function wheel(event: WheelEvent) {
      if (!event.deltaY) return
      event.preventDefault()
      setInteracting(true)
      setView(current => ({ ...current, field: clamp(current.field * (event.deltaY > 0 ? 1.12 : 1 / 1.12), 20, 110) }))
      window.clearTimeout(settle.current)
      settle.current = window.setTimeout(() => { if (!start.current) setInteracting(false) }, 120)
    }
    canvas.addEventListener('wheel', wheel, { passive: false })
    return () => { canvas.removeEventListener('wheel', wheel); window.clearTimeout(settle.current) }
  }, [])

  function chooseRatio(value: string) {
    setLastRatio(aspect)
    setRatio(value)
  }

  async function exportFrame() {
    if (!texture) return
    const canvas = document.createElement('canvas')
    renderFrame(canvas, texture, aspect, view, 1536)
    const file = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('无法导出全景画面')), 'image/png')
    })
    const address = URL.createObjectURL(file)
    const link = document.createElement('a')
    link.href = address
    link.download = '360全景.png'
    document.body.append(link)
    link.click()
    link.remove()
    window.setTimeout(() => URL.revokeObjectURL(address), 10_000)
  }

  return <div className="canvas-panorama-layout">
    <div className="canvas-panorama-controls">
      <p>分辨率 {dimensions[0]} × {dimensions[1]} · 360全景：拖动转动，滚轮缩放，可调整视窗比例</p>
      <div role="group" aria-label="视窗比例">
        <span>视窗比例</span>
        {[...ratios, '自定义'].map(value => <button type="button" key={value} aria-pressed={ratio === value}
          onClick={() => chooseRatio(value)}>{value}</button>)}
        {ratio === '自定义' && <div className="canvas-panorama-custom">
          {custom.map((value, index) => <label key={index}>
            {index === 1 && <span aria-hidden="true">:</span>}
            <input type="number" min={1} max={999} step={1} aria-label={index === 0 ? '比例宽度' : '比例高度'}
              value={value} aria-invalid={!validRatio} onChange={event => {
                setLastRatio(aspect)
                setCustom(custom.map((part, i) => i === index ? event.target.value : part))
              }} />
          </label>)}
        </div>}
      </div>
    </div>
    <div className="canvas-image-crop-stage canvas-panorama-stage">
      <div className="canvas-panorama-frame" style={{ '--panorama-ratio': aspect } as CSSProperties}>
        <canvas ref={preview} tabIndex={0} aria-label="360全景，用方向键转动，加减号缩放" onPointerDown={event => {
          if (!event.isPrimary || event.button !== 0 || !texture || problem) return
          const { pointerId, clientX, clientY } = event
          start.current = { pointer: pointerId, x: clientX, y: clientY, view }
          event.currentTarget.setPointerCapture(pointerId)
          setInteracting(true)
        }} onPointerMove={event => {
          const drag = start.current
          if (drag?.pointer !== event.pointerId) return
          const scale = view.field * Math.PI / 180 / Math.max(1, event.currentTarget.clientHeight)
          setView({ ...drag.view, yaw: drag.view.yaw - (event.clientX - drag.x) * scale,
            pitch: clamp(drag.view.pitch + (event.clientY - drag.y) * scale, -Math.PI / 2, Math.PI / 2) })
        }} onLostPointerCapture={() => { start.current = undefined; setInteracting(false) }}
          onDoubleClick={() => setView(initialView)} onKeyDown={event => {
            const step = Math.PI / (event.shiftKey ? 12 : 36)
            const movement = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[event.key]
            if (movement) setView(current => ({ ...current, yaw: current.yaw + movement[0],
              pitch: clamp(current.pitch + movement[1], -Math.PI / 2, Math.PI / 2) }))
            else if (['+', '=', '-'].includes(event.key)) setView(current => ({ ...current,
              field: clamp(current.field * (event.key === '-' ? 1.12 : 1 / 1.12), 20, 110) }))
            else if (event.key === 'Home') setView(initialView)
            else return
            event.preventDefault()
          }} />
        {(problem || !texture) && <span role="status">{problem || '加载中…'}</span>}
      </div>
      {tools}
      <div className="canvas-image-preview-actions canvas-panorama-actions" role="group" aria-label="全景操作">
        <button autoFocus type="button" aria-pressed="true" onClick={onClose}><IconGlobe size={14} />360全景</button>
        <button type="button" disabled={!texture || !!problem || !validRatio || download.busy}
          onClick={() => void download.run(exportFrame)}><IconImageTool tool="download" size={14} />导出画面</button>
      </div>
      <NodeError error={download.error} />
    </div>
  </div>
}
