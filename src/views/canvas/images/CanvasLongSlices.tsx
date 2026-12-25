import { useEffect, useId, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import { api, type CanvasLongSliceInput } from '../../../api'
import { IconImageTool, IconPlus, IconTrash, IconX } from '../../../components/NavIcons'
import { useWorkbench } from '../../../store'
import { applyScrollZoomAnchor, captureScrollZoomAnchor, type ScrollZoomAnchor } from './canvasImagePreview'
import { useNodeAction } from '../graph/canvasNodeData'
import { fileName } from '../graph/canvasNodePorts'
import './CanvasLongSlices.css'

type Mode = 'manual' | 'equal'
type Slice = CanvasLongSliceInput['slices'][number]
type Draft = { cuts: number[]; undo: number[][] }
type Drag = { index: number; y: number }
type HoverCut = { y: number; valid: boolean; reason?: string; flipBelow: boolean }

const modes: [Mode, string][] = [['manual', '手动自定义'], ['equal', '等分数量']]
const presets = [4, 6, 8, 10, 12]
const minimumSliceHeight = 24
const defaultMaxPreviewWidth = 538
const minPreviewWidth = 260
const edgeScrollZone = 56

const ordinal = (number: number) => String(number).padStart(2, '0')
const clamp = (number: number, min: number, max: number) => Math.min(max, Math.max(min, number))

export function CanvasLongSlices({ path, onClose, onOutput }: {
  path: string
  onClose: () => void
  onOutput: (paths: string[], grouped: boolean) => void
}) {
  const modal = useRef<HTMLDialogElement>(null)
  const scrollArea = useRef<HTMLDivElement>(null)
  const artwork = useRef<HTMLDivElement>(null)
  const scrollAnchor = useRef<ScrollZoomAnchor | null>(null)
  const widthZoomMeta = useRef({ displayWidth: defaultMaxPreviewWidth, maxPreviewWidth: 760 })
  const lastHoverClientY = useRef<number | null>(null)
  const dragPointer = useRef<{ index: number; clientY: number; shiftKey: boolean } | null>(null)
  const dragScrollRaf = useRef<number | null>(null)
  const highlightTimer = useRef<number | null>(null)
  const heading = useId()
  const action = useNodeAction()
  const url = useWorkbench(state => state.imageCache[path])
  const ensureImageUrl = useWorkbench(state => state.ensureImageUrl)
  const [size, setSize] = useState<{ width: number; height: number }>()
  const [loadFailed, setLoadFailed] = useState(false)
  const [mode, setMode] = useState<Mode>('manual')
  const [draft, setDraft] = useState<Draft>({ cuts: [], undo: [] })
  const [drag, setDrag] = useState<Drag>()
  const [hoverCut, setHoverCut] = useState<HoverCut>()
  const [clickToCut, setClickToCut] = useState(true)
  const [previewWidth, setPreviewWidth] = useState<number>()
  const [scrollInnerWidth, setScrollInnerWidth] = useState<number>()
  const [exact, setExact] = useState('')
  const [increment, setIncrement] = useState('1000')
  const [count, setCount] = useState('6')
  const [format, setFormat] = useState<CanvasLongSliceInput['format']>('png')
  const [outputWidth, setOutputWidth] = useState(0)
  const [grouped, setGrouped] = useState(false)
  const [unselected, setUnselected] = useState<number[]>([])
  const [highlight, setHighlight] = useState<number>()
  const [notice, setNotice] = useState('')

  const width = size?.width ?? 0
  const height = size?.height ?? 0
  const maxPreviewWidth = Math.max(760, Math.min(1200, width || 760))
  const fittedDefaultMax = scrollInnerWidth
    ? Math.min(defaultMaxPreviewWidth, Math.max(minPreviewWidth, scrollInnerWidth - 48))
    : defaultMaxPreviewWidth
  const defaultPreviewWidth = width ? clamp(width, minPreviewWidth, fittedDefaultMax) : fittedDefaultMax
  const displayWidth = clamp(previewWidth ?? defaultPreviewWidth, minPreviewWidth, maxPreviewWidth)
  const visibleCuts = drag ? draft.cuts.map((cut, index) => index === drag.index ? drag.y : cut) : draft.cuts
  const slices = height ? [0, ...visibleCuts].map((top, index): Slice => ({ number: index + 1, top, bottom: visibleCuts[index] ?? height })) : []
  const selected = slices.filter(slice => !unselected.includes(slice.number))
  const canExport = !!selected.length && !action.busy && !drag && !loadFailed
  const stem = fileName(path).replace(/\.[^.]+$/, '')
  const exportWidth = outputWidth ? Math.min(width, outputWidth) : width
  const formatLabel = format === 'jpeg' ? 'JPG' : 'PNG'

  useEffect(() => {
    const dialog = modal.current
    if (dialog && !dialog.open) dialog.showModal()
  }, [])

  useEffect(() => {
    const container = scrollArea.current
    if (!container) return
    const measure = () => {
      if (container.clientWidth > 0) setScrollInnerWidth(container.clientWidth)
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(container)
    return () => observer.disconnect()
  }, [])

  useLayoutEffect(() => {
    widthZoomMeta.current = { displayWidth, maxPreviewWidth }
  }, [displayWidth, maxPreviewWidth])

  useEffect(() => {
    const container = scrollArea.current
    if (!container) return
    function wheel(event: WheelEvent) {
      if (!(event.ctrlKey || event.metaKey) || !event.deltaY) return
      event.preventDefault()
      scrollAnchor.current = captureScrollZoomAnchor(container, artwork.current, event.clientX, event.clientY)
      const step = event.deltaY < 0 ? 24 : -24
      const { displayWidth: currentWidth, maxPreviewWidth: maxWidth } = widthZoomMeta.current
      setPreviewWidth(clamp(currentWidth + step, minPreviewWidth, maxWidth))
    }
    container.addEventListener('wheel', wheel, { passive: false })
    return () => container.removeEventListener('wheel', wheel)
  }, [])

  useLayoutEffect(() => {
    if (!scrollAnchor.current) return
    applyScrollZoomAnchor(scrollArea.current, artwork.current, scrollAnchor.current)
    scrollAnchor.current = null
  }, [displayWidth])

  useEffect(() => {
    let mounted = true
    void ensureImageUrl(path).then(() => {
      if (mounted && !useWorkbench.getState().imageCache[path]) setLoadFailed(true)
    })
    return () => { mounted = false }
  }, [ensureImageUrl, path])

  useEffect(() => () => {
    if (dragScrollRaf.current !== null) window.cancelAnimationFrame(dragScrollRaf.current)
    if (highlightTimer.current !== null) window.clearTimeout(highlightTimer.current)
  }, [])

  function validateCut(rawY: number): { ok: true; y: number } | { ok: false; y: number; reason: string } {
    const next = Math.round(rawY)
    if (!height || !Number.isFinite(next)) return { ok: false, y: 0, reason: '' }
    if (height < minimumSliceHeight * 2) {
      return { ok: false, y: next, reason: `图片高度不足 ${minimumSliceHeight * 2}px，无法手动切分` }
    }
    if (next < minimumSliceHeight || next > height - minimumSliceHeight) {
      return { ok: false, y: next, reason: `请输入 ${minimumSliceHeight} ~ ${height - minimumSliceHeight} 之间的像素坐标` }
    }
    if (draft.cuts.some(cut => Math.abs(cut - next) < minimumSliceHeight)) {
      return { ok: false, y: next, reason: `位置 Y ${next}px 与已有分割线距离过近（需 ≥ ${minimumSliceHeight}px）` }
    }
    return { ok: true, y: next }
  }

  function coordinate(clientY: number, snap: boolean) {
    const area = artwork.current?.getBoundingClientRect()
    const y = area?.height ? (clientY - area.top) / area.height * height : 0
    return snap ? Math.round(y / 10) * 10 : Math.round(y)
  }

  function moveCut(index: number, y: number) {
    return clamp(y, (draft.cuts[index - 1] ?? 0) + minimumSliceHeight, (draft.cuts[index + 1] ?? height) - minimumSliceHeight)
  }

  function updateHoverAt(clientY: number, snap: boolean) {
    if (!clickToCut || action.busy || drag || !height) {
      setHoverCut(undefined)
      return
    }
    const area = artwork.current?.getBoundingClientRect()
    if (!area?.height) {
      setHoverCut(undefined)
      return
    }
    const y = clamp(coordinate(clientY, snap), 0, height)
    const check = validateCut(y)
    const flipBelow = clientY - area.top < 36
    setHoverCut({ y: check.y, valid: check.ok, reason: check.ok ? undefined : check.reason, flipBelow })
  }

  function clearHover() {
    lastHoverClientY.current = null
    setHoverCut(undefined)
  }

  function stopAutoScroll() {
    if (dragScrollRaf.current !== null) {
      window.cancelAnimationFrame(dragScrollRaf.current)
      dragScrollRaf.current = null
    }
  }

  function tickAutoScroll() {
    const active = dragPointer.current
    const container = scrollArea.current
    if (!active || !container) {
      dragScrollRaf.current = null
      return
    }
    const rect = container.getBoundingClientRect()
    let delta = 0
    if (active.clientY < rect.top + edgeScrollZone) {
      const ratio = clamp((rect.top + edgeScrollZone - active.clientY) / edgeScrollZone, 0, 1)
      delta = -Math.ceil(4 + ratio * 18)
    } else if (active.clientY > rect.bottom - edgeScrollZone) {
      const ratio = clamp((active.clientY - (rect.bottom - edgeScrollZone)) / edgeScrollZone, 0, 1)
      delta = Math.ceil(4 + ratio * 18)
    }
    if (delta !== 0) {
      const prev = container.scrollTop
      container.scrollTop = prev + delta
      if (container.scrollTop !== prev) {
        const y = moveCut(active.index, coordinate(active.clientY, active.shiftKey))
        setDrag(current => current?.index === active.index ? { index: active.index, y } : current)
      }
      dragScrollRaf.current = window.requestAnimationFrame(tickAutoScroll)
    } else {
      dragScrollRaf.current = null
    }
  }

  function ensureAutoScroll() {
    if (dragScrollRaf.current === null && dragPointer.current) {
      dragScrollRaf.current = window.requestAnimationFrame(tickAutoScroll)
    }
  }

  function commit(cuts: number[], manually = false) {
    if (manually) setMode('manual')
    setDraft(current => cuts.length === current.cuts.length && cuts.every((y, index) => current.cuts[index] === y)
      ? current : { cuts, undo: [...current.undo, current.cuts] })
    setUnselected([])
    setNotice('')
  }

  function undo() {
    setDraft(current => current.undo.length ? { cuts: current.undo.at(-1)!, undo: current.undo.slice(0, -1) } : current)
    setUnselected([])
    setNotice('')
  }

  function addAt(y: number, quiet = false) {
    const check = validateCut(y)
    if (!check.ok) {
      if (!quiet && check.reason) setNotice(check.reason)
      return false
    }
    commit([...draft.cuts, check.y].sort((a, b) => a - b), true)
    setHoverCut(undefined)
    return true
  }

  function equalParts(parts: number) {
    if (!Number.isInteger(parts) || parts < 2 || parts > 40) {
      setNotice('请填写 2–40 之间的整数。')
      return
    }
    const cuts: number[] = []
    for (let index = 1; index < parts; index++) {
      const y = Math.round(index * height / parts)
      if (y >= (cuts.at(-1) ?? 0) + minimumSliceHeight && y <= height - minimumSliceHeight) cuts.push(y)
    }
    setCount(String(parts))
    commit(cuts)
  }

  function switchMode(next: Mode) {
    if (next === mode) return
    setMode(next)
    setNotice('')
    const enableClick = next === 'manual'
    setClickToCut(enableClick)
    if (!enableClick) clearHover()
    if (next === 'equal') equalParts(Number(count) || 6)
  }

  function sliceHeight(slice: Slice) {
    return Math.max(1, Math.round((slice.bottom - slice.top) * exportWidth / width))
  }

  function stopDragging(event: PointerEvent<HTMLButtonElement> | null, save: boolean) {
    stopAutoScroll()
    dragPointer.current = null
    if (!drag) return
    if (save && event) {
      const y = moveCut(drag.index, coordinate(event.clientY, event.shiftKey))
      if (y !== draft.cuts[drag.index]) commit(draft.cuts.map((cut, index) => index === drag.index ? y : cut), true)
    }
    setDrag(undefined)
  }

  function toggleSlice(number: number) {
    setUnselected(current => current.includes(number) ? current.filter(entry => entry !== number) : [...current, number])
  }

  function jumpToSlice(slice: Slice) {
    const container = scrollArea.current
    const art = artwork.current
    if (container && art && height) {
      const artRect = art.getBoundingClientRect()
      const contRect = container.getBoundingClientRect()
      const targetTop = container.scrollTop + (artRect.top - contRect.top) + (slice.top / height) * artRect.height - 20
      container.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' })
    }
    setHighlight(slice.number)
    if (highlightTimer.current !== null) window.clearTimeout(highlightTimer.current)
    highlightTimer.current = window.setTimeout(() => {
      setHighlight(current => current === slice.number ? undefined : current)
      highlightTimer.current = null
    }, 1200)
  }

  function download(parts: Slice[], archive: boolean) {
    void action.run(async () => {
      const bytes = await api.downloadCanvasLongSlices({ source: path, width: outputWidth, format, slices: parts }, archive)
      const kind = archive ? 'application/zip' : `image/${format}`
      const name = archive ? `${stem}_切片(${parts.length}张).zip` : `${stem}_${ordinal(parts[0].number)}.${format === 'jpeg' ? 'jpg' : 'png'}`
      const href = URL.createObjectURL(new Blob([bytes], { type: kind }))
      const link = Object.assign(document.createElement('a'), { href, download: name })
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(href), 60_000)
    })
  }

  function output() {
    void action.run(async () => {
      const paths = await api.splitCanvasLongImage({ source: path, width: outputWidth, format, slices: selected })
      onOutput(paths, grouped)
      modal.current?.close()
    })
  }

  function handleDialogClose() {
    if (modal.current) modal.current.returnValue = ''
    onClose()
  }

  const footerStatus = action.error
    || (action.busy && '正在处理切片…')
    || notice
    || (visibleCuts.length === 0 && mode === 'manual'
      ? '手动自定义模式：单击左侧长图即可落刀加线，或切换到「等分数量」一键均分'
      : slices.length > 0
        ? `共 ${slices.length} 张切片，已勾选 ${selected.length} 张 · ${formatLabel}`
        : '')

  return <dialog ref={modal} aria-labelledby={heading} className="canvas-node-edit-dialog canvas-long-dialog nodrag nopan nowheel"
    onClose={handleDialogClose} onCancel={event => { if (action.busy) event.preventDefault() }}
    onKeyDown={event => {
      event.stopPropagation()
      if (event.key === 'Shift' && lastHoverClientY.current !== null) updateHoverAt(lastHoverClientY.current, true)
    }}
    onKeyUp={event => {
      if (event.key === 'Shift' && lastHoverClientY.current !== null) updateHoverAt(lastHoverClientY.current, false)
    }}>
    <header><h1 id={heading}>详情页长图切片</h1>
      {size && <span>{width} × {height} px · 高宽比 1 : {Number((height / width).toFixed(2))}</span>}
      <form method="dialog"><button type="submit" aria-label="关闭切片" autoFocus disabled={action.busy}><IconX size={18} /></button></form>
    </header>
    <div className="canvas-long-workspace">
      <section className="canvas-long-preview" aria-label="长图切片预览">
        <div className="canvas-long-preview-tools">
          <button type="button" aria-pressed={clickToCut} disabled={action.busy} onClick={() => {
            setClickToCut(value => {
              const next = !value
              if (!next) clearHover()
              return next
            })
          }}><IconPlus size={14} />点击加线</button>
          <button type="button" disabled={!draft.undo.length || action.busy} onClick={undo}><IconImageTool tool="undo" size={14} />撤销</button>
          <button type="button" disabled={!draft.cuts.length || action.busy} onClick={() => commit([], true)}><IconTrash size={14} />清空</button>
          <label>预览宽度 <input type="range" min={minPreviewWidth} max={maxPreviewWidth} step={2} value={displayWidth}
            onChange={event => setPreviewWidth(event.target.valueAsNumber)} /> <span>{displayWidth}px</span></label>
        </div>
        <div ref={scrollArea} className="canvas-long-scroll">
          {url && !loadFailed ? <div ref={artwork} className="canvas-long-artwork" data-click-to-cut={clickToCut} style={{ width: displayWidth }}
            onPointerMove={event => {
              lastHoverClientY.current = event.clientY
              updateHoverAt(event.clientY, event.shiftKey)
            }}
            onPointerLeave={clearHover}
            onClick={event => {
              if (!action.busy && !drag && clickToCut) addAt(coordinate(event.clientY, event.shiftKey), false)
            }}
            onDoubleClick={event => {
              if (!action.busy && !drag && !clickToCut) addAt(coordinate(event.clientY, event.shiftKey), false)
            }}>
            <img src={url} alt="待切片的原图" draggable={false}
              onLoad={event => setSize({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })}
              onError={() => setLoadFailed(true)} />
            {slices.map(slice => <div key={slice.number} className="canvas-long-band" data-highlight={highlight === slice.number}
              data-skipped={unselected.includes(slice.number)}
              style={{ top: `${slice.top / height * 100}%`, height: `${(slice.bottom - slice.top) / height * 100}%` }}>
              <span>#{ordinal(slice.number)} · {exportWidth}×{sliceHeight(slice)}{unselected.includes(slice.number) && ' (已跳过)'}</span>
            </div>)}
            {hoverCut && clickToCut && !drag && !action.busy && <div className="canvas-long-hover-guide"
              data-valid={hoverCut.valid} data-flip={hoverCut.flipBelow}
              style={{ top: `${hoverCut.y / height * 100}%` }} aria-hidden="true">
              <span>{hoverCut.valid ? `+ 添加分割线 Y ${hoverCut.y}px` : `间距不足 · Y ${hoverCut.y}px`}</span>
            </div>}
            {visibleCuts.map((y, index) => <div key={index} className="canvas-long-cut" data-dragging={drag?.index === index}
              style={{ top: `${y / height * 100}%` }}
              onPointerEnter={clearHover}
              onPointerMove={event => event.stopPropagation()}
              onClick={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()}>
              <button type="button" className="canvas-long-drag" aria-label={`移动切线 Y ${y} 像素，可用上下方向键微调`} disabled={action.busy}
                onPointerDown={event => {
                  if (event.button !== 0) return
                  clearHover()
                  event.currentTarget.setPointerCapture(event.pointerId)
                  dragPointer.current = { index, clientY: event.clientY, shiftKey: event.shiftKey }
                  setDrag({ index, y })
                }} onPointerMove={event => {
                  if (drag?.index !== index) return
                  dragPointer.current = { index, clientY: event.clientY, shiftKey: event.shiftKey }
                  setDrag({ index, y: moveCut(index, coordinate(event.clientY, event.shiftKey)) })
                  ensureAutoScroll()
                }} onPointerUp={event => stopDragging(event, true)}
                onPointerCancel={() => stopDragging(null, false)}
                onLostPointerCapture={() => { if (dragPointer.current?.index === index) stopDragging(null, false) }}
                onKeyDown={event => {
                  if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
                  event.preventDefault()
                  const next = moveCut(index, y + (event.key === 'ArrowUp' ? -1 : 1) * (event.shiftKey ? 10 : 1))
                  if (next !== y) commit(draft.cuts.map((cut, at) => at === index ? next : cut), true)
                }}><span>Y {y}px</span></button>
              <button type="button" className="canvas-long-delete" aria-label={`删除切线 Y ${y} 像素`} title="删除分割线" disabled={action.busy}
                onClick={() => commit(draft.cuts.filter((_, at) => at !== index), true)}>×</button>
            </div>)}
          </div> : <p className="canvas-long-empty" role="status">{loadFailed ? '无法读取图片' : '正在读取图片…'}</p>}
        </div>
        <small className="canvas-long-preview-note">提示：直接上下拖拽蓝色分割线微调位置（按住 Shift 以 10px 对齐）；双击长图任意位置可快速新增分割线。</small>
      </section>
      <aside className="canvas-long-options" aria-label="切片设置">
        <div className="canvas-long-modes" role="tablist" aria-label="切片方式" onKeyDown={event => {
          if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
          event.preventDefault()
          const next = event.key === 'Home' ? 'manual' : event.key === 'End' ? 'equal' : mode === 'manual' ? 'equal' : 'manual'
          switchMode(next)
          event.currentTarget.querySelector<HTMLButtonElement>(`[data-mode="${next}"]`)?.focus()
        }}>
          {modes.map(([name, label]) => <button key={name} type="button" role="tab" data-mode={name} id={`${heading}-${name}`}
            aria-selected={mode === name} aria-controls={`${heading}-mode`} tabIndex={mode === name ? 0 : -1}
            onClick={() => switchMode(name)} disabled={action.busy || !height}>{label}</button>)}
        </div>
        <div role="tabpanel" id={`${heading}-mode`} aria-labelledby={`${heading}-${mode}`} className="canvas-long-fields">
          {mode === 'manual' ? <>
            <p className="canvas-long-help">{clickToCut ? '已自动开启点击加线：在左侧长图任意位置单击即可落刀切分，拖拽蓝色分割线微调，点线尾 × 删除。' : '点击加线已关闭。仍可双击左侧长图任意位置或输入像素坐标加线。'}</p>
            <form noValidate onSubmit={event => { event.preventDefault(); if (addAt(Number(exact))) setExact('') }}>
              <label>按精确 Y 坐标加线 (px)<input type="number" min={minimumSliceHeight} step={10} placeholder="例如 1200" value={exact} onChange={event => setExact(event.target.value)} /></label>
              <button type="submit" disabled={action.busy || !height}>添加</button>
            </form>
            <form noValidate onSubmit={event => { event.preventDefault(); addAt((draft.cuts.at(-1) ?? 0) + Number(increment)) }}>
              <label>按单屏高度逐屏追加 (+px)<input type="number" min={minimumSliceHeight} step={50} value={increment} onChange={event => setIncrement(event.target.value)} /></label>
              <button type="submit" disabled={action.busy || !height}>追加一刀</button>
            </form>
            <div className="canvas-long-pair canvas-long-secondary-actions">
              <button type="button" disabled={!draft.cuts.length || action.busy} onClick={() => commit([], true)}>清空重切</button>
              <button type="button" disabled={!draft.undo.length || action.busy} onClick={undo}>撤销上一步</button>
            </div>
          </> : <>
            <form noValidate onSubmit={event => { event.preventDefault(); equalParts(Number(count)) }}>
              <label>切分份数 (2 ~ 40)<input type="number" min={2} max={40} step={1} value={count} onChange={event => setCount(event.target.value)} /></label>
              <button type="submit" disabled={action.busy}>应用</button>
            </form>
            <div className="canvas-long-presets">{presets.map(parts => <button type="button" key={parts}
              aria-pressed={slices.length === parts && draft.cuts.length === parts - 1} disabled={action.busy}
              onClick={() => equalParts(parts)}>{parts} 屏</button>)}</div>
          </>}
        </div>
        <div className="canvas-long-export-settings">
          <div className="canvas-long-pair">
            <label>导出格式<select value={format} disabled={action.busy} onChange={event => setFormat(event.target.value as CanvasLongSliceInput['format'])}>
              <option value="png">PNG (无损)</option><option value="jpeg">JPG (体积小)</option>
            </select></label>
            <label>导出宽度<select value={outputWidth} disabled={action.busy} onChange={event => setOutputWidth(Number(event.target.value))}>
              <option value={0}>保持原图宽度</option><option value={750}>750px (手淘)</option><option value={790}>790px (天猫)</option><option value={800}>800px</option>
            </select></label>
          </div>
          <label>输出到画布方式<select value={grouped ? 'grouped' : 'separate'} disabled={action.busy} onChange={event => setGrouped(event.target.value === 'grouped')}>
            <option value="separate">每张切片单独创建上传节点</option><option value="grouped">合并为单个多图节点</option>
          </select></label>
        </div>
        <div className="canvas-long-list-heading"><span>切片列表 ({selected.length} / {slices.length})</span>
          <button type="button" disabled={action.busy || !slices.length} onClick={() => setUnselected([])}>全选</button>
          <button type="button" disabled={action.busy || !slices.length} onClick={() => setUnselected(selected.map(slice => slice.number))}>反选</button>
        </div>
        <ol className="canvas-long-list">{slices.map(slice => <li key={slice.number}
          data-skipped={unselected.includes(slice.number)} data-highlight={highlight === slice.number}
          onPointerEnter={() => setHighlight(slice.number)}
          onPointerLeave={() => setHighlight(current => current === slice.number ? undefined : current)}>
          <input type="checkbox" aria-label={`选择切片 #${ordinal(slice.number)}`} disabled={action.busy}
            checked={!unselected.includes(slice.number)} onChange={() => toggleSlice(slice.number)} />
          <button type="button" className="canvas-long-slice-jump" title="定位到左侧预览中的此切片"
            onClick={() => jumpToSlice(slice)}>
            <strong>#{ordinal(slice.number)}</strong>
            <span>{exportWidth} × {sliceHeight(slice)} px <small>Y: {slice.top} ~ {slice.bottom} px</small></span>
          </button>
          <button type="button" className="canvas-long-slice-download" title="下载切片" aria-label={`下载切片 #${ordinal(slice.number)}`}
            disabled={action.busy || !!drag || loadFailed}
            onClick={() => download([slice], false)}><IconImageTool tool="download" size={17} /></button>
        </li>)}</ol>
      </aside>
    </div>
    <footer><p role="status">{footerStatus}</p>
      <div><button type="button" disabled={!canExport} onClick={() => download(selected, true)}><IconImageTool tool="download" size={15} />打包下载 ZIP</button>
        <button type="button" className="canvas-long-primary" disabled={!canExport} onClick={output}><IconImageTool tool="grid" size={15} />输出到画布</button></div>
    </footer>
  </dialog>
}
