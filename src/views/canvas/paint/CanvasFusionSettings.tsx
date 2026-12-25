import { useEffect, useState, type FormEvent } from 'react'
import { api, type CanvasFusionAdjustment, type CanvasFusionBlend, type CanvasFusionOverlap, type CanvasFusionPatch,
  type CanvasMaskStroke, type CanvasRegion } from '../../../api'
import { useWorkbench } from '../../../store'
import { CanvasMaskOverlay } from './CanvasGuardMask'
import type { CanvasFusionAlignment, CanvasFusionCrop } from '../graph/canvasNodeData'
import { fileName } from '../graph/canvasNodePorts'
import { NodeDialog, NodeError, NodeImage } from '../graph/CanvasNodeTools'

function FusionPositionForm({ source, region, onSave }: {
  source: string
  region?: CanvasRegion
  onSave: (region?: CanvasRegion) => void
}) {
  const [size, setSize] = useState<{ width: number; height: number }>()
  const [error, setError] = useState('')
  useEffect(() => {
    let current = true
    void api.canvasImageSize(source).then(([width, height]) => {
      if (current) setSize({ width, height })
    }).catch(err => {
      if (current) setError(err instanceof Error ? err.message : String(err))
    })
    return () => { current = false }
  }, [source])

  if (!size) return error ? <NodeError error={error} /> : <p role="status">正在读取图片尺寸…</p>
  const { width, height } = size
  const initial = region
    ? [region.x * width, region.y * height, region.width * width, region.height * height].map(Math.round)
    : [0, 0, Math.min(512, width), Math.min(512, height)]
  const save = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const [x, y, w, h] = ['左', '上', '宽', '高'].map(name => Number(form.get(name)))
    if (x + w > width || y + h > height) {
      setError('位置超出原图，请调整坐标或尺寸。')
      return
    }
    onSave({ x: x / width, y: y / height, width: w / width, height: h / height })
    event.currentTarget.closest('dialog')?.close()
  }
  return <form className="canvas-node-tools canvas-fusion-position" onSubmit={save}>
    <p>坐标以原图左上角为起点，单位为像素。保存后使用手动定位，请检查融合预览。</p>
    <div className="canvas-fusion-position-fields">
      {['左', '上', '宽', '高'].map((label, index) => <label key={label}>{label}
        <input name={label} type="number" required step={1} min={index < 2 ? 0 : 1}
          max={index % 2 === 0 ? width : height} defaultValue={initial[index]} onInput={() => setError('')} />
      </label>)}
    </div>
    <NodeError error={error} />
    <div className="canvas-tool-row">
      <button type="submit">保存位置</button>
      {region && <button type="button" onClick={event => {
        onSave(undefined)
        event.currentTarget.closest('dialog')?.close()
      }}>恢复自动定位</button>}
    </div>
  </form>
}

function FusionMaskForm({ source, region, mask, onSave }: {
  source: string; region: CanvasRegion; mask?: CanvasMaskStroke[]; onSave: (mask: CanvasMaskStroke[]) => void
}) {
  const url = useWorkbench(state => state.imageCache[source])
  const ensureImage = useWorkbench(state => state.ensureImageUrl)
  const [dimensions, setDimensions] = useState<{ width: number; height: number }>()
  const [imageFailed, setImageFailed] = useState(false)
  const [strokes, setStrokes] = useState(mask ?? [])
  const [brush, setBrush] = useState(32)
  const [erase, setErase] = useState(false)
  useEffect(() => {
    let current = true
    void ensureImage(source).then(() => {
      if (current && !useWorkbench.getState().imageCache[source]) setImageFailed(true)
    })
    return () => { current = false }
  }, [ensureImage, source])

  const x = dimensions ? Math.round(region.x * dimensions.width) : 0
  const y = dimensions ? Math.round(region.y * dimensions.height) : 0
  const width = dimensions ? Math.min(dimensions.width, Math.round((region.x + region.width) * dimensions.width)) - x : 0
  const height = dimensions ? Math.min(dimensions.height, Math.round((region.y + region.height) * dimensions.height)) - y : 0
  const drawable = width > 0 && height > 0
  const scale = drawable ? Math.min(1, 1000 / Math.max(width, height)) : 1
  const maskWidth = Math.max(1, Math.round(width * scale))
  const maskHeight = Math.max(1, Math.round(height * scale))
  return <div className="canvas-node-tools canvas-fusion-mask-editor">
    <p>涂抹区域会使用局部修改图，其余保留原图。文字和 Logo 请完整涂入区域。</p>
    <div className="canvas-tool-row canvas-fusion-mask-tools">
      <label>画笔<input type="range" min={2} max={120} value={brush} disabled={!drawable}
        onChange={event => setBrush(event.target.valueAsNumber)} aria-valuetext={`${brush} 像素`} /></label>
      <label className="canvas-tool-check"><input type="checkbox" checked={erase}
        onChange={event => setErase(event.target.checked)} />擦除</label>
      <button type="button" disabled={!drawable} onClick={() => setStrokes([])}>清空</button>
    </div>
    <div className="canvas-fusion-mask-stage">
      {url && <img className="canvas-fusion-mask-probe" src={url} alt="" onError={() => setImageFailed(true)}
        onLoad={event => setDimensions({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })} />}
      {url && dimensions && drawable ? <div className="canvas-fusion-mask-image"
        style={{ aspectRatio: `${width} / ${height}`, width: `min(100%, ${maskWidth}px, ${60 * width / height}dvh)` }}>
        <img src={url} alt="原图中选定的区域" draggable={false}
          style={{ width: `${dimensions.width / width * 100}%`, height: `${dimensions.height / height * 100}%`,
            left: `${-x / width * 100}%`, top: `${-y / height * 100}%` }} />
        <CanvasMaskOverlay width={maskWidth} height={maskHeight}
          label="涂抹需要修改的区域" brushDiameter={brush / Math.min(maskWidth, maskHeight)} erase={erase} color="#fff"
          strokes={strokes} onChange={setStrokes} />
      </div> : imageFailed || dimensions ? <NodeError error={imageFailed ? '无法读取原图。' : '请填写有效的区域坐标。'} />
        : <small role="status">正在读取原图…</small>}
    </div>
    <div className="canvas-tool-row">
      <button type="button" disabled={!drawable} onClick={event => {
        onSave(strokes)
        event.currentTarget.closest('dialog')?.close()
      }}>保存蒙版</button>
    </div>
  </div>
}

export function CanvasFusionSettings({
  source, selection, sources, patches, cropChoices, disabledPaths, feather, legacyFeather, overlap, blendMode,
  onSource, onRegion, onAlignment, onCrop, onToggle, onFeather, onAdjustment, onMask, onOverlap, onBlendMode,
}: {
  source: string
  selection?: string
  sources: string[]
  patches: (CanvasFusionPatch & { manualRegion?: CanvasRegion; mode: CanvasFusionAlignment; cropSelection: string })[]
  cropChoices: CanvasFusionCrop[]
  disabledPaths: string[]
  feather: number
  legacyFeather: boolean
  overlap: CanvasFusionOverlap
  blendMode: CanvasFusionBlend
  onSource: (path: string) => void
  onRegion: (path: string, region?: CanvasRegion) => void
  onAlignment: (path: string, mode: CanvasFusionAlignment) => void
  onCrop: (path: string, crop: string) => void
  onToggle: (path: string, enabled: boolean) => void
  onFeather: (pixels: number) => void
  onAdjustment: (path: string, adjustment: CanvasFusionAdjustment) => void
  onMask: (path: string, mask?: CanvasMaskStroke[]) => void
  onOverlap: (overlap: CanvasFusionOverlap) => void
  onBlendMode: (mode: CanvasFusionBlend) => void
}) {
  const [openPosition, setOpenPosition] = useState<string>()
  const [openMask, setOpenMask] = useState<string>()
  const [openRegions, setOpenRegions] = useState<string[]>([])
  const enabled = patches.filter(patch => !disabledPaths.includes(patch.path))
  const auto = enabled.filter(patch => !patch.region)
  return <div className="canvas-node-tools canvas-fusion-settings">
    <label className="canvas-fusion-source">原图来源
      <select value={selection ?? ''} onChange={event => onSource(event.target.value)}>
        <option value="">自动 · {fileName(sources[0] ?? source)}</option>
        {sources.map(path => <option key={path} value={path}>{fileName(path)}</option>)}
      </select>
    </label>
    {!!patches.length && <section className="canvas-node-tools canvas-fusion-regions" aria-label="融合区域">
      <div className="canvas-tool-row"><strong>融合区域</strong><small className="muted">已启用 {enabled.length}/{patches.length}</small></div>
      {patches.map(({ path, region, manualRegion, mode, cropSelection, adjustment, mask }, index) => {
        const expanded = openRegions.includes(path)
        return <div className="canvas-fusion-region" key={path}>
          <div className="canvas-fusion-region-row">
            <label className="canvas-tool-check"><input type="checkbox" aria-label={`启用区域 ${index + 1}`}
              checked={!disabledPaths.includes(path)} onChange={event => onToggle(path, event.target.checked)} />区域 {index + 1}</label>
            <NodeImage path={path} label="" />
            <span title={fileName(path)}>{index + 1}. {fileName(path)}</span>
            <button type="button" aria-label={`区域 ${index + 1} 的位置与蒙版`} title="位置与蒙版" aria-expanded={expanded}
              onClick={() => setOpenRegions(current => expanded ? current.filter(value => value !== path) : [...current, path])}>⌄</button>
          </div>
          {expanded && <div className="canvas-node-tools canvas-fusion-region-options">
            <div className="canvas-tool-row"><strong>位置与蒙版</strong><small>{region ? '已定位' : '未定位'}</small></div>
            <label className="canvas-fusion-option">对齐方式
              <select value={mode} onChange={event => {
                if (event.target.value === 'manual' && !manualRegion) {
                  event.currentTarget.closest('.canvas-fusion-region-options')?.querySelector<HTMLButtonElement>('.canvas-fusion-coordinates')?.click()
                } else {
                  onAlignment(path, event.target.value as CanvasFusionAlignment)
                }
              }}>
                <option value="auto">自动对齐</option><option value="crop">只用裁剪坐标</option><option value="manual">手动坐标</option>
              </select>
            </label>
            <label className="canvas-fusion-option">对应裁剪区域
              <select value={cropSelection} onChange={event => onCrop(path, event.target.value)}>
                <option value="">随修改图自动关联</option>
                {cropChoices.map((crop, index) => <option key={crop.preview} value={crop.preview}>
                  裁片 {index + 1} · {fileName(crop.preview)}
                </option>)}
                {cropSelection && !cropChoices.some(crop => crop.preview === cropSelection) &&
                  <option value={cropSelection} disabled>裁片不可用</option>}
              </select>
            </label>
            <div className="canvas-fusion-adjustments">
              {([
                ['offsetX', '水平偏移', 0, 1, -16000, 16000],
                ['offsetY', '垂直偏移', 0, 1, -16000, 16000],
                ['scale', '缩放', 1, 0.01, 0.05, 8],
                ['rotation', '旋转角度', 0, 1, -360, 360],
              ] as const).map(([key, label, fallback, step, min, max]) => <label key={key}>{label}
                <input type="number" key={adjustment?.[key] ?? fallback} min={min} max={max} step={step}
                  defaultValue={adjustment?.[key] ?? fallback} onBlur={event => {
                    const value = event.currentTarget.valueAsNumber
                    if (Number.isFinite(value) && event.currentTarget.validity.valid) {
                      if (value !== (adjustment?.[key] ?? fallback)) onAdjustment(path, { ...adjustment, [key]: value })
                    } else event.currentTarget.value = String(adjustment?.[key] ?? fallback)
                  }} onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur() }} />
              </label>)}
            </div>
            <label className="canvas-tool-check"><input type="checkbox" checked={adjustment?.stretch ?? false}
              onChange={event => onAdjustment(path, { ...adjustment, stretch: event.target.checked })} />允许拉伸宽高比（可能变形）</label>
            <label className="canvas-fusion-option">生效范围
              <select value={adjustment?.changedOnly ? 'changed' : 'whole'}
                onChange={event => onAdjustment(path, { ...adjustment, changedOnly: event.target.value === 'changed' })}>
                <option value="whole">整个裁剪区域</option><option value="changed">只改有变化的部分</option>
              </select>
            </label>
            <div className="canvas-tool-row canvas-fusion-region-actions">
              <NodeDialog button="填写坐标" title="局部图在原图中的位置" className="canvas-fusion-dialog" triggerClassName="canvas-fusion-coordinates" closeIcon
                onOpenChange={open => setOpenPosition(open ? path : undefined)}>
                {openPosition === path && <FusionPositionForm key={source} source={source} region={manualRegion ?? region}
                  onSave={region => onRegion(path, region)} />}
              </NodeDialog>
              <NodeDialog button="涂抹蒙版" title="绘制需要修改的区域" className="canvas-fusion-dialog canvas-fusion-mask-dialog" disabled={!region} closeIcon
                onOpenChange={open => setOpenMask(open ? path : undefined)}>
                {openMask === path && region && <FusionMaskForm key={source} source={source} region={region} mask={mask}
                  onSave={mask => onMask(path, mask)} />}
              </NodeDialog>
              {mask && <button type="button" onClick={() => onMask(path)}>移除蒙版</button>}
            </div>
          </div>}
        </div>
      })}
      {auto.some(patch => patch.mode === 'crop') &&
        <small className="muted">部分区域缺少裁剪坐标，请指定裁片或填写位置。</small>}
      {auto.some(patch => patch.mode === 'auto') && <small className="muted">
        {auto.filter(patch => patch.mode === 'auto').length} 个区域没有裁剪坐标，将按画面特征自动定位
      </small>}
    </section>}
    <details className="canvas-fusion-feather">
      <summary>融合设置<small>{feather}{legacyFeather ? '%' : ' px'} · {blendMode === 'poisson' ? '泊松' : '羽化'}</small></summary>
      <div className="canvas-node-tools canvas-fusion-global">
        <label className="canvas-tool-check"><input type="checkbox" checked={feather > 0}
          onChange={event => onFeather(event.target.checked ? 12 : 0)} />边缘羽化</label>
        <label className="canvas-fusion-option">羽化宽度（{legacyFeather ? '%' : '像素'}）
          <input type="number" key={feather} defaultValue={feather} min={0} max={legacyFeather ? 100 : 128}
            onBlur={event => {
              const { valueAsNumber, validity } = event.currentTarget
              if (Number.isFinite(valueAsNumber) && validity.valid) {
                if (valueAsNumber !== feather) onFeather(valueAsNumber)
              } else event.currentTarget.value = String(feather)
            }} onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur() }} />
        </label>
        <label className="canvas-fusion-option">融合方式
          <select value={blendMode} onChange={event => onBlendMode(event.target.value === 'poisson' ? 'poisson' : 'feather')}>
            <option value="feather">羽化 · 保留细节</option>
            <option value="poisson">泊松 · 融合背景纹理</option>
          </select>
        </label>
        <label className="canvas-fusion-option">区域重叠
          <select value={overlap} onChange={event => onOverlap(event.target.value === 'reject' ? 'reject' : 'ordered')}>
            <option value="reject">停止并提示</option><option value="ordered">按列表顺序叠加</option>
          </select>
        </label>
      </div>
    </details>
  </div>
}
