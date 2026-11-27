import { useEffect, useId, useRef, useState, type PointerEvent } from 'react'
import { api, type CanvasLongSliceInput } from '../api'
import { IconImageTool, IconTrash, IconX } from '../components/NavIcons'
import { useWorkbench } from '../store'
import { useNodeAction } from './canvasNodeData'
import { fileName } from './canvasNodePorts'
import './CanvasLongSlices.css'

type Mode = 'manual' | 'equal'
type Slice = CanvasLongSliceInput['slices'][number]
type Draft = { cuts: number[]; undo: number[][] }
type Drag = { index: number; y: number }
const modes: [Mode, string][] = [['manual', '手动自定义'], ['equal', '等分数量']]
const presets = [4, 6, 8, 10, 12]
const minimumSliceHeight = 24
const ordinal = (number: number) => String(number).padStart(2, '0')
const clamp = (number: number, min: number, max: number) => Math.min(max, Math.max(min, number))

export function CanvasLongSlices({ path, onClose, onOutput }: {
  path: string
  onClose: () => void
  onOutput: (paths: string[], grouped: boolean) => void
}) {
  const modal = useRef<HTMLDialogElement>(null)
  const artwork = useRef<HTMLDivElement>(null)
  const heading = useId()
  const action = useNodeAction()
  const url = useWorkbench(state => state.imageCache[path])
  const ensureImageUrl = useWorkbench(state => state.ensureImageUrl)
  const [size, setSize] = useState<{ width: number; height: number }>()
  const [loadFailed, setLoadFailed] = useState(false)
  const [mode, setMode] = useState<Mode>('manual')
  const [draft, setDraft] = useState<Draft>({ cuts: [], undo: [] })
  const [drag, setDrag] = useState<Drag>()
  const [clickToCut, setClickToCut] = useState(true)
  const [previewWidth, setPreviewWidth] = useState<number>()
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
  const displayWidth = previewWidth ?? clamp(width, 300, 538)
  const visibleCuts = drag ? draft.cuts.map((cut, index) => index === drag.index ? drag.y : cut) : draft.cuts
  const slices = height ? [0, ...visibleCuts].map((top, index): Slice => ({ number: index + 1, top, bottom: visibleCuts[index] ?? height })) : []
  const selected = slices.filter(slice => !unselected.includes(slice.number))
  const canExport = !!selected.length && !action.busy && !drag && !loadFailed
  const stem = fileName(path).replace(/\.[^.]+$/, '')
  const exportWidth = outputWidth ? Math.min(width, outputWidth) : width

  useEffect(() => {
    if (modal.current && !modal.current.open) modal.current.showModal()
  }, [])

  useEffect(() => {
    let mounted = true
    void ensureImageUrl(path).then(() => {
      if (mounted && !useWorkbench.getState().imageCache[path]) setLoadFailed(true)
    })
    return () => { mounted = false }
  }, [ensureImageUrl, path])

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
    const next = Math.round(y)
    if (!Number.isFinite(next) || next < minimumSliceHeight || next > height - minimumSliceHeight) {
      if (!quiet) setNotice(height < minimumSliceHeight * 2
        ? `图片高度不足 ${minimumSliceHeight * 2}px，无法手动切分`
        : `请输入 ${minimumSliceHeight} ~ ${height - minimumSliceHeight} 之间的像素坐标`)
      return false
    }
    if (draft.cuts.some(cut => Math.abs(cut - next) < minimumSliceHeight)) {
      if (!quiet) setNotice(`位置 Y ${next}px 与已有分割线距离过近（需 ≥ ${minimumSliceHeight}px）`)
      return false
    }
    commit([...draft.cuts, next].sort((a, b) => a - b), true)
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
    setClickToCut(next === 'manual')
    if (next === 'equal') equalParts(Number(count) || 6)
  }

  function sliceHeight(slice: Slice) {
    return Math.max(1, Math.round((slice.bottom - slice.top) * exportWidth / width))
  }

  function coordinate(clientY: number, snap: boolean) {
    const area = artwork.current?.getBoundingClientRect()
    const y = area?.height ? (clientY - area.top) / area.height * height : 0
    return snap ? Math.round(y / 10) * 10 : Math.round(y)
  }

  function moveCut(index: number, y: number) {
    return clamp(y, (draft.cuts[index - 1] ?? 0) + minimumSliceHeight, (draft.cuts[index + 1] ?? height) - minimumSliceHeight)
  }

  function stopDragging(event: PointerEvent<HTMLButtonElement>, save: boolean) {
    if (!drag) return
    if (save) {
      const y = moveCut(drag.index, coordinate(event.clientY, event.shiftKey))
      if (y !== draft.cuts[drag.index]) commit(draft.cuts.map((cut, index) => index === drag.index ? y : cut), true)
    }
    setDrag(undefined)
  }

  function toggleSlice(number: number) {
    setUnselected(current => current.includes(number) ? current.filter(entry => entry !== number) : [...current, number])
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

  return <dialog ref={modal} aria-labelledby={heading} className="canvas-node-edit-dialog canvas-long-dialog nodrag nopan nowheel"
    onClose={onClose} onCancel={event => { if (action.busy) event.preventDefault() }} onKeyDown={event => event.stopPropagation()}>
    <header><h1 id={heading}>详情页长图切片</h1>
      {size && <span>{width} × {height} px · 高宽比 1 : {Number((height / width).toFixed(2))}</span>}
      <form method="dialog"><button type="submit" aria-label="关闭切片" autoFocus disabled={action.busy}><IconX size={18} /></button></form>
    </header>
    <div className="canvas-long-workspace">
      <section className="canvas-long-preview" aria-label="长图切片预览">
        <div className="canvas-long-preview-tools">
          <button type="button" aria-pressed={clickToCut} disabled={action.busy} onClick={() => setClickToCut(value => !value)}>＋ 点击加线</button>
          <button type="button" disabled={!draft.undo.length || action.busy} onClick={undo}>↶ 撤销</button>
          <button type="button" disabled={!draft.cuts.length || action.busy} onClick={() => commit([], true)}><IconTrash size={13} />清空</button>
          <label>预览宽度 <input type="range" min={260} max={760} step={20} value={displayWidth} onChange={event => setPreviewWidth(event.target.valueAsNumber)} /> <span>{displayWidth}px</span></label>
        </div>
        <div className="canvas-long-scroll">
          {url && !loadFailed ? <div ref={artwork} className="canvas-long-artwork" data-click-to-cut={clickToCut} style={{ width: displayWidth }}
            onClick={event => { if (!action.busy && !drag && clickToCut) addAt(coordinate(event.clientY, event.shiftKey), true) }}
            onDoubleClick={event => { if (!action.busy && !drag) addAt(coordinate(event.clientY, event.shiftKey), true) }}>
            <img src={url} alt="待切片的原图" draggable={false}
              onLoad={event => setSize({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })}
              onError={() => setLoadFailed(true)} />
            {slices.map(slice => <div key={slice.number} className="canvas-long-band" data-highlight={highlight === slice.number}
              data-skipped={unselected.includes(slice.number)}
              style={{ top: `${slice.top / height * 100}%`, height: `${(slice.bottom - slice.top) / height * 100}%` }}>
              <span>#{ordinal(slice.number)} · {exportWidth}×{sliceHeight(slice)}{unselected.includes(slice.number) && ' (已跳过)'}</span>
            </div>)}
            {visibleCuts.map((y, index) => <div key={index} className="canvas-long-cut" style={{ top: `${y / height * 100}%` }}
              onClick={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()}>
              <button type="button" className="canvas-long-drag" aria-label={`移动切线 Y ${y} 像素`} disabled={action.busy}
                onPointerDown={event => {
                  if (event.button !== 0) return
                  event.currentTarget.setPointerCapture(event.pointerId)
                  setDrag({ index, y })
                }} onPointerMove={event => {
                  if (drag?.index === index) setDrag({ index, y: moveCut(index, coordinate(event.clientY, event.shiftKey)) })
                }} onPointerUp={event => stopDragging(event, true)} onPointerCancel={() => setDrag(undefined)}
                onKeyDown={event => {
                  if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
                  event.preventDefault()
                  const next = moveCut(index, y + (event.key === 'ArrowUp' ? -1 : 1) * (event.shiftKey ? 10 : 1))
                  if (next !== y) commit(draft.cuts.map((cut, at) => at === index ? next : cut), true)
                }}><span>Y {y}px</span></button>
              <button type="button" className="canvas-long-delete" aria-label={`删除切线 Y ${y} 像素`} disabled={action.busy}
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
            <p className="canvas-long-help">{clickToCut ? '已自动开启点击加线：在左侧长图任意位置单击即可落刀切分，拖拽蓝色分割线微调，点线尾 × 删除。' : '点击加线已关闭。仍可双击图片或输入位置。'}</p>
            <form noValidate onSubmit={event => { event.preventDefault(); if (addAt(Number(exact))) setExact('') }}>
              <label>按精确 Y 坐标加线 (px)<input type="number" min={minimumSliceHeight} step={10} placeholder="例如 1200" value={exact} onChange={event => setExact(event.target.value)} /></label>
              <button type="submit" disabled={action.busy || !height}>添加</button>
            </form>
            <form noValidate onSubmit={event => { event.preventDefault(); addAt((draft.cuts.at(-1) ?? 0) + Number(increment)) }}>
              <label>按单屏高度逐屏追加 (+px)<input type="number" min={minimumSliceHeight} step={50} value={increment} onChange={event => setIncrement(event.target.value)} /></label>
              <button type="submit" disabled={action.busy || !height}>追加一刀</button>
            </form>
            <div className="canvas-long-pair"><button type="button" disabled={!draft.cuts.length || action.busy} onClick={() => commit([], true)}>清空重切</button>
              <button type="button" disabled={!draft.undo.length || action.busy} onClick={undo}>撤销上一步</button></div>
          </> : <>
            <form noValidate onSubmit={event => { event.preventDefault(); equalParts(Number(count)) }}>
              <label>切分份数 (2 ~ 40)<input type="number" min={2} max={40} step={1} value={count} onChange={event => setCount(event.target.value)} /></label>
              <button type="submit" disabled={action.busy}>应用</button>
            </form>
            <div className="canvas-long-presets">{presets.map(parts => <button type="button" key={parts} disabled={action.busy}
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
            <option value="separate">拆分为独立图片节点（方便逐屏编辑）</option><option value="grouped">合并为单个多图节点</option>
          </select></label>
        </div>
        <div className="canvas-long-list-heading"><span>切片列表 ({selected.length} / {slices.length})</span>
          <button type="button" disabled={action.busy} onClick={() => setUnselected([])}>全选</button>
          <button type="button" disabled={action.busy} onClick={() => setUnselected(selected.map(slice => slice.number))}>反选</button>
        </div>
        <ol className="canvas-long-list">{slices.map(slice => <li key={slice.number} data-skipped={unselected.includes(slice.number)}
          onPointerEnter={() => setHighlight(slice.number)} onPointerLeave={() => setHighlight(undefined)}>
          <label><input type="checkbox" aria-label={`选择切片 #${ordinal(slice.number)}`} disabled={action.busy}
            checked={!unselected.includes(slice.number)} onChange={() => toggleSlice(slice.number)} />
            <strong>#{ordinal(slice.number)}</strong><span>{exportWidth} × {sliceHeight(slice)} px <small>Y: {slice.top} ~ {slice.bottom} px</small></span>
          </label>
          <button type="button" title="下载切片" aria-label={`下载切片 #${ordinal(slice.number)}`} disabled={action.busy || !!drag || loadFailed}
            onClick={() => download([slice], false)}><IconImageTool tool="download" size={19} /></button>
        </li>)}</ol>
      </aside>
    </div>
    <footer><p role="status">{action.error || (action.busy && '正在处理切片…') || notice || (draft.cuts.length || mode === 'equal'
      ? `共 ${slices.length} 张切片，已勾选 ${selected.length} 张 · ${format.toUpperCase()}`
      : '手动自定义模式：单击左侧长图即可落刀加线，或切换到「等分数量」一键均分')}</p>
      <div><button type="button" disabled={!canExport} onClick={() => download(selected, true)}><IconImageTool tool="download" />打包下载 ZIP</button>
        <button type="button" className="canvas-long-primary" disabled={!canExport} onClick={output}><IconImageTool tool="grid" />输出到画布</button></div>
    </footer>
  </dialog>
}
