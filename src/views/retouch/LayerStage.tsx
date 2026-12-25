import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { layerMedia as media, type LayerPlane } from '../../api'
import { zoomAroundOrigin } from '../canvas/images/canvasImagePreview'
import { measure } from './layerBounds'
import { Glyph, RangeSlider } from './LayerControls'
import {
  applyCanvasColorAdjustments,
  hasColorAdjustments,
  measureCanvasAlpha,
  renderTextLayerCanvas,
} from './layerRenderUtils'

type Tile = {
  bitmap: HTMLCanvasElement
  transform: DOMMatrix
  layer: LayerPlane
  contentRect: [number, number, number, number]
  sourceSize: [number, number]
}

const initialView = { yaw: (34 * Math.PI) / 180, pitch: (2 * Math.PI) / 180, zoom: 1, x: 0, y: 0 }
const limit = (x: number, min: number, max: number) => Math.max(min, Math.min(max, x))

function project(view: typeof initialView, exploded: boolean, z: number, w: number, h: number, scale: number) {
  const a = exploded ? view.yaw : 0
  const b = exploded ? view.pitch : 0
  const perspective = exploded ? 1 / 1180 : 0
  const cx = Math.cos(a)
  const sx = Math.sin(a)
  const cy = Math.cos(b)
  const sy = Math.sin(b)
  const k = scale * view.zoom
  if (!exploded) return new DOMMatrix().translate(w / 2 + view.x, h / 2 + view.y).scale(k)
  return new DOMMatrix().translate(w / 2, h / 2).multiply(
    new DOMMatrix([
      k * cx,
      k * sx * sy,
      0,
      sx * cy * perspective,
      0,
      k * cy,
      0,
      -sy * perspective,
      0,
      0,
      1,
      0,
      k * z * sx + view.x,
      -k * z * cx * sy + view.y,
      0,
      1 - z * cx * cy * perspective,
    ]),
  )
}

function point(m: DOMMatrix, x: number, y: number) {
  const q = m.transformPoint({ x, y })
  return { x: q.x / q.w, y: q.y / q.w }
}

type FrameWire = {
  uid: string
  corners: { x: number; y: number }[]
  selected: boolean
  locked: boolean
}

export type StageMode = 'original' | '2d' | '3d'

function renderer(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext('webgl', { alpha: true, antialias: true })
  if (!gl) throw Error('WebGL 不可用')
  const program = gl.createProgram()!
  for (const [kind, code] of [
    [
      gl.VERTEX_SHADER,
      'attribute vec2 xy; uniform mat3 plane; varying vec2 uv; void main(){uv=xy; vec3 p=plane*vec3(xy,1.);gl_Position=vec4(p.xy,0.,p.z);}',
    ],
    [
      gl.FRAGMENT_SHADER,
      'precision mediump float; varying vec2 uv; uniform sampler2D tex; void main(){gl_FragColor=texture2D(tex,uv);}',
    ],
  ] as const) {
    const shader = gl.createShader(kind)!
    gl.shaderSource(shader, code)
    gl.compileShader(shader)
    gl.attachShader(program, shader)
    gl.deleteShader(shader)
  }
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error('无法初始化 3D 预览')
  gl.useProgram(program)
  const buffer = gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW)
  const xy = gl.getAttribLocation(program, 'xy')
  gl.enableVertexAttribArray(xy)
  gl.vertexAttribPointer(xy, 2, gl.FLOAT, false, 0, 0)
  gl.enable(gl.BLEND)
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
  const uniform = gl.getUniformLocation(program, 'plane')
  const textures = new Map<HTMLCanvasElement, WebGLTexture>()
  return {
    draw(tiles: Tile[], w: number, h: number) {
      gl.viewport(0, 0, canvas.width, canvas.height)
      gl.clear(gl.COLOR_BUFFER_BIT)
      for (const [bitmap, tex] of textures) {
        if (!tiles.some(t => t.bitmap === bitmap)) {
          gl.deleteTexture(tex)
          textures.delete(bitmap)
        }
      }
      for (const { bitmap, transform } of tiles) {
        const previous = textures.get(bitmap)
        const texture = previous ?? gl.createTexture()!
        gl.bindTexture(gl.TEXTURE_2D, texture)
        if (!previous) {
          for (const axis of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) {
            gl.texParameteri(gl.TEXTURE_2D, axis, gl.CLAMP_TO_EDGE)
          }
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bitmap)
          textures.set(bitmap, texture)
        }
        const m = new DOMMatrix()
          .translate(-1, 1)
          .scale(2 / w, -2 / h)
          .multiply(transform)
          .scale(bitmap.width, bitmap.height)
        gl.uniformMatrix3fv(uniform, false, [m.a, m.b, m.m14, m.c, m.d, m.m24, m.e, m.f, m.m44])
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
      }
      if (gl.getError() !== gl.NO_ERROR) throw Error('3D 预览不可用')
    },
    release() {
      textures.forEach(t => gl.deleteTexture(t))
      gl.deleteProgram(program)
      gl.deleteBuffer(buffer)
    },
  }
}

function paintLayer(
  source: HTMLImageElement | HTMLCanvasElement,
  layer: LayerPlane,
  w: number,
  h: number,
  ratio: number,
) {
  const bitmap = document.createElement('canvas')
  bitmap.width = w
  bitmap.height = h
  const ctx = bitmap.getContext('2d', { willReadFrequently: true })!
  ctx.save()
  ctx.translate(w / 2 + layer.x * ratio, h / 2 + layer.y * ratio)
  ctx.rotate((layer.rotation * Math.PI) / 180)
  ctx.scale(layer.scale, layer.scale)
  ctx.drawImage(source, -w / 2, -h / 2, w, h)
  ctx.restore()
  if (hasColorAdjustments(layer.adjustments)) {
    applyCanvasColorAdjustments(ctx, w, h, layer.adjustments)
  }
  if (layer.feather) {
    ctx.globalCompositeOperation = 'destination-in'
    ctx.filter = `blur(${layer.feather * ratio}px)`
    ctx.drawImage(bitmap, 0, 0)
  }
  if (layer.opacity < 1) {
    ctx.filter = 'none'
    ctx.globalCompositeOperation = 'destination-in'
    ctx.globalAlpha = layer.opacity
    ctx.fillRect(0, 0, w, h)
  }
  return bitmap
}

export function LayerStage({
  layers,
  size,
  select,
  change,
  begin,
  exploded,
  fallback,
  images,
  selected,
  mode,
  setMode,
  background,
  busy,
  compact,
  onTextDoubleClick,
  topLeftSlot,
}: {
  selected: string[]
  mode: StageMode
  setMode: (mode: StageMode) => void
  background: string
  busy: boolean
  compact?: boolean
  layers: LayerPlane[]
  size: [number, number]
  select: (id: string, toggle?: boolean) => void
  change: (id: string, changes: Partial<LayerPlane>) => void
  begin: () => void
  exploded: boolean
  fallback: () => void
  images: Map<string, HTMLImageElement>
  onTextDoubleClick?: (uid: string) => void
  topLeftSlot?: React.ReactNode
}) {
  const [view, setView] = useState(initialView)
  const [depth, setDepth] = useState(21)
  const [spacePressed, setSpacePressed] = useState(false)
  const space = useRef(false)
  const release = useRef<(() => void) | null>(null)
  const [guides, setGuides] = useState<{ x: number; y: number }[][]>([])
  const [wires, setWires] = useState<FrameWire[]>([])
  const [bounds, setBounds] = useState([1, 1])
  const frame = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const gpu = useRef<ReturnType<typeof renderer> | null>(null)
  const cached = useRef(
    new Map<LayerPlane, { bitmap: HTMLCanvasElement; contentRect: [number, number, number, number]; sourceSize: [number, number] }>(),
  )
  const hit = useRef<Tile[]>([])
  const drag = useRef<((x: number, y: number) => void) | null>(null)

  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return
      }
      if (e.code === 'Space') {
        const down = e.type === 'keydown'
        space.current = down
        setSpacePressed(down)
      }
      if (e.key === '0' && e.type === 'keydown') setView(initialView)
    }
    function reset() {
      space.current = false
      setSpacePressed(false)
    }
    window.addEventListener('keydown', key, true)
    window.addEventListener('keyup', key, true)
    window.addEventListener('blur', reset)
    return () => {
      window.removeEventListener('keydown', key, true)
      window.removeEventListener('keyup', key, true)
      window.removeEventListener('blur', reset)
    }
  }, [])

  const [w, h] = bounds
  const ratio = Math.min(1, (compact ? 960 : 1200) / Math.max(1, ...size))
  const bw = Math.max(1, Math.round(size[0] * ratio))
  const bh = Math.max(1, Math.round(size[1] * ratio))
  const bottomReserve = compact ? 104 : 118
  const topReserve = compact ? 44 : 52
  const availHeight = Math.max(1, h - bottomReserve - topReserve)
  const fit = Math.min(Math.max(1, w - 48) / bw, availHeight / bh)
  const planeCount = layers.filter(p => !p.hidden).length
  const spread = exploded
    ? Math.min(Math.sqrt(Math.max(0, 1900 ** 2 - bw ** 2 - bh ** 2)), depth * Math.max(0, planeCount - 1) * 2.4)
    : 0

  let scale = fit
  let offsetX = 0
  let offsetY = (topReserve - bottomReserve) / 2
  if (exploded) {
    const points = [-spread / 2, spread / 2].flatMap(z => {
      const m = project({ ...view, x: 0, y: 0, zoom: 1 }, true, z, 0, 0, 1)
      return [-bw / 2, bw / 2].flatMap(x => [-bh / 2, bh / 2].map(y => point(m, x, y)))
    })
    const xs = points.map(p => p.x)
    const ys = points.map(p => p.y)
    scale =
      0.86 *
      Math.min(
        Math.max(1, w - 56) / Math.max(1, Math.max(...xs) - Math.min(...xs)),
        availHeight / Math.max(1, Math.max(...ys) - Math.min(...ys)),
      )
    offsetX = (-(Math.max(...xs) + Math.min(...xs)) * scale) / 2
    offsetY -= ((Math.max(...ys) + Math.min(...ys)) * scale) / 2
  }

  const wheelMeta = useRef({ w, h, scale, offsetX, offsetY, exploded })
  useLayoutEffect(() => {
    wheelMeta.current = { w, h, scale, offsetX, offsetY, exploded }
  }, [w, h, scale, offsetX, offsetY, exploded])

  useEffect(() => {
    const element = frame.current
    if (!element) return
    const handleWheel = (e: WheelEvent) => {
      if (!e.deltaY) return
      e.preventDefault()
      e.stopPropagation()
      const rect = element.getBoundingClientRect()
      const px = e.clientX - rect.left
      const py = e.clientY - rect.top
      const { w: cw, h: ch, scale: baseScale, offsetX: ox, offsetY: oy, exploded: is3d } = wheelMeta.current
      setView(v => {
        const nextZoom = limit(v.zoom * Math.exp(-e.deltaY * 0.0012), 0.2, 3)
        if (nextZoom === v.zoom) return v
        let anchorX = px - cw / 2 - ox
        let anchorY = py - ch / 2 - oy
        if (is3d) {
          const m0 = project({ ...v, x: v.x + ox, y: v.y + oy }, true, 0, cw, ch, baseScale)
          if (m0.is2D || Math.abs(m0.m44) > 1e-6) {
            try {
              const world = point(m0.inverse(), px, py)
              const clipW = m0.transformPoint({ x: world.x, y: world.y }).w
              if (Number.isFinite(clipW) && clipW > 0.05) {
                anchorX = clipW * (px - cw / 2) - ox
                anchorY = clipW * (py - ch / 2) - oy
              }
            } catch {
              // Fall back to 2D center offset if matrix inversion fails.
            }
          }
        }
        const zoomed = zoomAroundOrigin(v, nextZoom, anchorX, anchorY)
        return { ...v, zoom: zoomed.zoom, x: zoomed.x, y: zoomed.y }
      })
    }
    element.addEventListener('wheel', handleWheel, { passive: false })
    return () => element.removeEventListener('wheel', handleWheel)
  }, [])

  useEffect(() => {
    const observer = new ResizeObserver(([e]) => setBounds([e.contentRect.width, e.contentRect.height]))
    observer.observe(frame.current!)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (!exploded) return
    const node = canvas.current!
    try {
      gpu.current = renderer(node)
    } catch {
      fallback()
      return
    }
    node.addEventListener('webglcontextlost', fallback)
    return () => {
      node.removeEventListener('webglcontextlost', fallback)
      gpu.current?.release()
      gpu.current = null
    }
  }, [exploded, fallback])

  useEffect(() => {
    const id = requestAnimationFrame(() => {
      const node = canvas.current
      if (!node) return
      const visible = layers.filter(p => !p.hidden && (Boolean(p.textData) || images.has(media(p))))
      const nextCache = new Map<
        LayerPlane,
        { bitmap: HTMLCanvasElement; contentRect: [number, number, number, number]; sourceSize: [number, number] }
      >()

      const tiles: Tile[] = visible.map((layer, i) => {
        let entry = cached.current.get(layer)
        if (!entry) {
          if (layer.textData) {
            const textCanvas = renderTextLayerCanvas(layer.textData, bw, bh, size)
            const contentRect = measureCanvasAlpha(textCanvas)
            const bitmap = paintLayer(textCanvas, layer, bw, bh, ratio)
            entry = { bitmap, contentRect, sourceSize: [bw, bh] }
          } else {
            const img = images.get(media(layer))!
            const rawRect = measure(img)
            const contentRect: [number, number, number, number] = [rawRect[0], rawRect[1], rawRect[2], rawRect[3]]
            const bitmap = paintLayer(img, layer, bw, bh, ratio)
            entry = { bitmap, contentRect, sourceSize: [img.naturalWidth, img.naturalHeight] }
          }
        }
        nextCache.set(layer, entry)
        const z = spread * (i / Math.max(1, visible.length - 1) - (visible.length > 1 ? 0.5 : 0))
        const transform = project(
          { ...view, x: view.x + offsetX, y: view.y + offsetY },
          exploded,
          z,
          w,
          h,
          scale,
        ).translate(-bw / 2, -bh / 2)
        return {
          layer,
          bitmap: entry.bitmap,
          contentRect: entry.contentRect,
          sourceSize: entry.sourceSize,
          transform,
        }
      })

      cached.current = nextCache
      hit.current = tiles

      const nextWires: FrameWire[] = []
      tiles.forEach(({ transform, layer, contentRect, sourceSize }, tileIndex) => {
        const isSelected = selected.includes(layer.uid)
        const showAmbientWire = exploded && mode !== 'original' && tileIndex > 0
        if (!isSelected && !showAmbientWire) return
        const [x, y, cw, ch] = contentRect
        const [sw, sh] = sourceSize
        const matrix = transform
          .translate(bw / 2 + layer.x * ratio, bh / 2 + layer.y * ratio)
          .rotate(layer.rotation)
          .scale(layer.scale)
          .translate(-bw / 2, -bh / 2)
          .scale(bw / Math.max(1, sw), bh / Math.max(1, sh))
        const corners = [
          [x, y],
          [x + cw, y],
          [x + cw, y + ch],
          [x, y + ch],
        ].map(([a, b]) => point(matrix, a, b))
        nextWires.push({ uid: layer.uid, corners, selected: isSelected, locked: layer.locked })
      })
      setWires(nextWires)

      if (exploded) {
        try {
          gpu.current?.draw(tiles, w, h)
        } catch {
          fallback()
        }
        return
      }
      const ctx = node.getContext('2d')!
      ctx.resetTransform()
      ctx.clearRect(0, 0, w, h)
      for (const t of tiles) {
        ctx.setTransform(t.transform)
        ctx.drawImage(t.bitmap, 0, 0)
      }
    })
    return () => cancelAnimationFrame(id)
  }, [images, layers, view, selected, size, offsetX, offsetY, spread, bw, bh, ratio, w, h, scale, exploded, fallback, mode])

  const selectedWires = wires.filter(wire => wire.selected)
  const bright =
    parseInt(background.slice(1, 3), 16) * 0.3 +
      parseInt(background.slice(3, 5), 16) * 0.59 +
      parseInt(background.slice(5, 7), 16) * 0.11 >
    146

  const adjustZoom = (factor: number) =>
    setView(v => ({ ...v, zoom: limit(v.zoom * factor, 0.2, 3) }))

  return (
    <section
      className={`ls-stage nodrag nopan nowheel${compact ? ' is-compact' : ''}`}
      inert={busy}
      style={{ backgroundColor: background }}
      data-light={bright}
      data-panning={spacePressed}
    >
      {topLeftSlot && <div className="ls-stage-top-left">{topLeftSlot}</div>}

      <div className="ls-zoom-pill" role="toolbar" aria-label="舞台缩放与视角控制">
        <button
          type="button"
          className="ls-zoom-btn"
          aria-label="缩小"
          title="缩小"
          onClick={() => adjustZoom(0.85)}
        >
          <Glyph name="minus" size={13} />
        </button>
        <button
          type="button"
          className="ls-zoom-readout"
          title="重置缩放到 100%"
          onClick={() => setView(v => ({ ...v, zoom: 1 }))}
        >
          {Math.round(view.zoom * 100)}%
        </button>
        <button
          type="button"
          className="ls-zoom-btn"
          aria-label="放大"
          title="放大"
          onClick={() => adjustZoom(1.18)}
        >
          <Glyph name="plus" size={13} />
        </button>
        <span className="ls-zoom-sep" role="separator" aria-orientation="vertical" />
        <button
          type="button"
          className="ls-zoom-reset"
          title="恢复默认视角 (快捷键 0)"
          onClick={() => setView(initialView)}
        >
          视角复位
        </button>
      </div>

      <div
        ref={frame}
        className="ls-frame"
      >
        <canvas
          key={String(exploded)}
          ref={canvas}
          width={Math.round(w)}
          height={Math.round(h)}
          aria-label={exploded ? '三维爆炸分层预览' : '二维合成预览'}
          role="img"
          onDoubleClick={e => {
            const { offsetX: x, offsetY: y } = e.nativeEvent
            const hitTile = [...hit.current].reverse().find(t => {
              const p = point(t.transform.inverse(), x, y)
              if (p.x < 0 || p.y < 0 || p.x >= bw || p.y >= bh) return false
              if (t.layer.textData) {
                const [cx, cy, cw, ch] = t.contentRect
                return p.x >= cx - 8 && p.x <= cx + cw + 8 && p.y >= cy - 8 && p.y <= cy + ch + 8
              }
              return t.bitmap.getContext('2d')!.getImageData(p.x, p.y, 1, 1).data[3] > 12
            })
            if (hitTile?.layer.textData && onTextDoubleClick) {
              onTextDoubleClick(hitTile.layer.uid)
              return
            }
            setView(initialView)
          }}
          onPointerDown={e => {
            if (e.button > 1) return
            e.stopPropagation()
            e.currentTarget.setPointerCapture(e.pointerId)
            const { offsetX: x, offsetY: y } = e.nativeEvent
            const middleRotate = e.button === 1
            const pan = e.ctrlKey || mode === 'original' || (space.current && e.button === 0)
            const handle = selectedWires.find(
              m => !m.locked && m.corners.some(c => Math.hypot(c.x - x, c.y - y) < 10),
            )
            const tile =
              !middleRotate &&
              !pan &&
              [...hit.current].reverse().find(t => {
                if (handle) return t.layer.uid === handle.uid
                const p = point(t.transform.inverse(), x, y)
                if (p.x < 0 || p.y < 0 || p.x >= bw || p.y >= bh) return false
                if (t.layer.textData) {
                  const [cx, cy, cw, ch] = t.contentRect
                  const pad = 10
                  if (p.x >= cx - pad && p.x <= cx + cw + pad && p.y >= cy - pad && p.y <= cy + ch + pad) {
                    return true
                  }
                }
                return t.bitmap.getContext('2d')!.getImageData(p.x, p.y, 1, 1).data[3] > 12
              })

            if (tile && e.shiftKey) {
              select(tile.layer.uid, true)
              return
            }
            if (tile && !selected.includes(tile.layer.uid)) select(tile.layer.uid)
            let started = false
            release.current = () => {
              if (!started && !pan && !middleRotate) {
                if (!tile) select('')
                else if (selected.includes(tile.layer.uid) && selected.length > 1) select(tile.layer.uid)
              }
              setGuides([])
            }
            drag.current = (mx, my) => {
              const dx = mx - x
              const dy = my - y
              if (!started && Math.hypot(dx, dy) < 3) return
              if (pan) {
                setView({ ...view, x: view.x + dx, y: view.y + dy })
              } else if (middleRotate || (!tile && !e.shiftKey)) {
                if (!exploded) setMode('3d')
                setView({
                  ...view,
                  yaw: limit((exploded ? view.yaw : 0) + dx * 0.0046, -1.257, 1.257),
                  pitch: limit((exploded ? view.pitch : 0) - dy * 0.0042, -0.908, 0.908),
                })
              } else if (!tile) {
                setView({ ...view, x: view.x + dx, y: view.y + dy })
              } else if (!tile.layer.locked) {
                if (!started) begin()
                const p = tile.layer
                const inverse = tile.transform.inverse()
                const from = point(inverse, x, y)
                const to = point(inverse, mx, my)
                let u = (to.x - from.x) / ratio
                let v = (to.y - from.y) / ratio
                if (handle) {
                  const i = handle.corners.findIndex(c => Math.hypot(c.x - x, c.y - y) < 10)
                  const opposite = handle.corners[(i + 2) % 4]
                  const anchor = point(inverse, opposite.x, opposite.y)
                  const factor = limit(
                    (p.scale * Math.hypot(to.x - anchor.x, to.y - anchor.y)) /
                      Math.max(1, Math.hypot(from.x - anchor.x, from.y - anchor.y)),
                    0.05,
                    5,
                  )
                  u = ((anchor.x - bw / 2 - p.x * ratio) * (1 - factor / p.scale)) / ratio
                  v = ((anchor.y - bh / 2 - p.y * ratio) * (1 - factor / p.scale)) / ratio
                  change(p.uid, { x: Math.round(p.x + u), y: Math.round(p.y + v), scale: factor })
                } else {
                  const lines: { x: number; y: number }[][] = []
                  if (!e.altKey && !p.rotation) {
                    const [l, t, iw, ih] = tile.contentRect
                    const [sx, sy] = tile.sourceSize
                    const tol = 8 / Math.max(0.01, ratio * scale * view.zoom)
                    for (const frac of [0.5, 0, 1]) {
                      const offset = size[0] * (frac - 0.5 - ((l + frac * iw) / Math.max(1, sx) - 0.5) * p.scale) - p.x
                      if (Math.abs(offset - u) < tol) {
                        u = offset
                        lines.push([point(tile.transform, frac * bw, 0), point(tile.transform, frac * bw, bh)])
                        break
                      }
                    }
                    for (const frac of [0.5, 0, 1]) {
                      const offset = size[1] * (frac - 0.5 - ((t + frac * ih) / Math.max(1, sy) - 0.5) * p.scale) - p.y
                      if (Math.abs(offset - v) < tol) {
                        v = offset
                        lines.push([point(tile.transform, 0, frac * bh), point(tile.transform, bw, frac * bh)])
                        break
                      }
                    }
                  }
                  setGuides(lines)
                  change(p.uid, { x: Math.round(p.x + u), y: Math.round(p.y + v) })
                }
              }
              started = true
            }
          }}
          onPointerMove={e => drag.current?.(e.nativeEvent.offsetX, e.nativeEvent.offsetY)}
          onLostPointerCapture={() => {
            drag.current = null
            release.current?.()
            release.current = null
          }}
        />
        <svg className="ls-marks" aria-hidden="true">
          {guides.map(([a, b], i) => (
            <line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="#a78bfa" strokeWidth={1.25} />
          ))}
          {wires.map(m => (
            <g key={m.uid} className={m.selected ? 'is-selected-wire' : 'is-ambient-wire'}>
              <polygon
                points={m.corners.map(c => `${c.x},${c.y}`).join(' ')}
                fill="none"
                stroke={m.selected ? '#ffffff' : 'rgba(148, 197, 255, 0.28)'}
                strokeWidth={m.selected ? 1.25 : 0.9}
                strokeDasharray={m.selected && m.locked ? '4 3' : undefined}
              />
              {m.selected &&
                !m.locked &&
                m.corners.map((c, i) => (
                  <rect
                    key={i}
                    x={c.x - 3}
                    y={c.y - 3}
                    width={6}
                    height={6}
                    rx={1}
                    fill="#ffffff"
                    stroke="#111114"
                    strokeWidth={0.8}
                  />
                ))}
            </g>
          ))}
        </svg>
      </div>

      <div className="ls-stage-bottom">
        <p className="ls-stage-hint" aria-hidden="true">
          拖拽空白区域或中键旋转 · 左键拖拽图层 · 滚轮缩放 · 空格 + 左键平移
        </p>
        <div className="ls-controls" data-depth={exploded}>
          {exploded && (
            <RangeSlider
              label="深度"
              value={depth}
              min={0}
              max={100}
              unit="px"
              layout="stacked"
              onChange={val => setDepth(Math.round(val))}
            />
          )}
          <div className="ls-tabs" role="group" aria-label="视图模式">
            <button
              type="button"
              aria-pressed={mode === '3d'}
              onClick={() => {
                setView(initialView)
                setMode('3d')
              }}
            >
              爆炸视图
            </button>
            <button
              type="button"
              aria-pressed={mode === '2d'}
              onClick={() => {
                setView(initialView)
                setMode('2d')
              }}
            >
              2D视图
            </button>
          </div>
        </div>
      </div>
    </section>
  )
}
