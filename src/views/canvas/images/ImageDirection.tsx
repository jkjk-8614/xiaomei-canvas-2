import { AngleCube, CameraTarget } from './AngleCube'
import { CAMERA_INPUTS, DEFAULT_CAMERA, type Camera } from '../graph/canvasNodeData'
import { useLayoutEffect, useRef, useState } from 'react'
import { NodeToolbar, Position } from '@xyflow/react'
import { IconX } from '../../../components/NavIcons'
import { useWorkbench } from '../../../store'
import './ImageDirection.css'
import { RelightPanel } from './RelightPanel'

export type ImageDirectionTool = '重打光' | '角度调整' | '深度提取'
const initial: Camera = { ...DEFAULT_CAMERA, yaw: 0, pitch: 0, target: 'subject' }

export function ImageDirection({ id, path, mode, close, edit, addCamera, extract, lighting, lightingPreset, patch }: {
  id: string; path: string; mode: ImageDirectionTool; close: () => void
  addCamera?: (camera: Camera) => void
  lighting?: import('./relighting').Lighting
  lightingPreset?: string
  patch?: (settings: import('./imageAdjustments').AdjustmentSettings) => void
  edit?: (prompt: string) => void; extract?: () => void
}) {
  const url = useWorkbench(s => s.canvasPreviewCache[path]?.url ?? s.imageCache[path])
  const [angle, setAngle] = useState(initial)
  const panel = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const box = panel.current
    const anchor = box?.parentElement
    const stage = anchor?.closest('.react-flow')
    if (!box || !anchor || !stage) return
    const fit = () => {
      const rect = anchor.getBoundingClientRect()
      const bounds = stage.getBoundingClientRect()
      box.style.maxWidth = Math.max(0, bounds.width - 20) + 'px'
      box.style.maxHeight = Math.max(0, bounds.height - 20) + 'px'
      const x = Math.max(bounds.left + 10, Math.min(rect.left, bounds.right - rect.width - 10))
      const y = Math.max(bounds.top + 10, Math.min(rect.top, bounds.bottom - rect.height - 10))
      box.style.translate = (x - rect.left) + 'px ' + (y - rect.top) + 'px'
    }
    const resize = new ResizeObserver(fit)
    const move = new MutationObserver(fit)
    resize.observe(box)
    resize.observe(stage)
    move.observe(anchor, { attributes: true, attributeFilter: ['style'] })
    fit()
    return () => { resize.disconnect(); move.disconnect() }
  }, [])
  return <NodeToolbar nodeId={id} isVisible position={Position.Bottom} offset={12}
    className="nodrag nopan nowheel" onKeyDown={e => { e.stopPropagation(); if (e.key === 'Escape') close() }}>
    <div className={mode === '重打光' ? 'xm-direction xm-relight' : 'xm-direction'} ref={panel}>
    <header><strong>{mode === '角度调整' ? '拖拽方块调整角度' : mode}</strong>
      <button type="button" onClick={close} aria-label="关闭工具"><IconX /></button></header>
    {mode === '重打光' ? <RelightPanel id={id} path={path} url={url} edit={edit} lighting={lighting} lightingPreset={lightingPreset} patch={patch} /> : <>
    {mode === '角度调整' ? <>
      <CameraTarget camera={angle} change={setAngle} />
      <div className="xm-angle-layout">
        <AngleCube camera={angle} change={setAngle} reset={() => setAngle({ ...initial, target: angle.target })}>
          {url && <img src={url} alt="原图正面" draggable={false} />}
        </AngleCube>
        <div className="xm-direction-fields">
          {CAMERA_INPUTS.map(({ key, label, min, max, step }) => <label key={key}>
            {label}
            <input type="range" aria-label={label} min={min} max={max} step={step} value={angle[key]}
              onChange={e => setAngle({ ...angle, [key]: e.target.valueAsNumber })} />
            <output>{angle[key]}{key !== 'distance' && '°'}</output>
          </label>)}
        </div>
      </div>
    </> : <p>本机生成灰度深度图，近处亮、远处暗。首次使用需下载约 99 MB 的模型。</p>}
    <footer>{mode === '角度调整' ? <>
      <small>保留参考图和参数，连接绘画节点后生成</small>
      <button type="button" onClick={() => addCamera?.(angle)}>添加视角控制</button>
    </> : <button type="button" onClick={extract}>开始提取</button>}</footer></>}
    </div>
  </NodeToolbar>
}
