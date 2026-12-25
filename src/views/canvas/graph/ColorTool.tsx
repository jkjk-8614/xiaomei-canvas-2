import { useWorkflowRunner } from '../workflow/useWorkflowRunner'
import { useLayoutEffect, useEffect, useRef, useState, type CSSProperties } from 'react'
import { Handle, Position } from '@xyflow/react'
import { api } from '../../../api'
import { IconImageTool } from '../../../components/NavIcons'
import { NodeError, NodeImage, type NodePatch } from './CanvasNodeTools'
import { useNodeAction } from './canvasNodeData'
import { type AdvancedData } from './advancedTypes'

export function ColorTool({ data, patch, onPreview }: {
  data: AdvancedData
  patch: NodePatch
  onPreview?: (preview: { path: string; originalPath?: string }) => void
}) {
  const action = useNodeAction()
  const [failure, setFailure] = useState<{ key: string; message: string }>()
  const colorFailure = useRef(failure)
  useLayoutEffect(()=>{ colorFailure.current = failure },[failure])
  const patchRef = useRef(patch)
  useEffect(() => { patchRef.current = patch }, [patch])
  const source = data.connected.image?.[0] ?? data.slotPaths?.image?.[0]
  const reference = data.connected['image:reference']?.[0] ?? data.slotPaths?.['image:reference']?.[0]
  const strength = data.strength ?? 80
  const preserveLight = data.preserveLight ?? true
  const key = source && reference && !data.colorCycle ? JSON.stringify(['lab-d65', source, reference, strength, preserveLight]) : undefined
  useWorkflowRunner(async job=>{
    if (!key) throw Error('请连接待恢复图和配色参考图')
    await job.wait(()=>{
      if (colorFailure.current?.key === key) throw Error(colorFailure.current.message)
      return job.read().data.colorResultKey === key && !!job.read().data.resultPath
    })
  })
  const result = key && key === data.colorResultKey ? data.resultPath : undefined
  const [retry, setRetry] = useState(0)
  const error = !result && key && failure?.key === key ? failure.message : ''

  useEffect(() => {
    if (result) return
    if (data.resultPath) patchRef.current({ resultPath: undefined, colorResultKey: undefined }, false)
    if (!key || !source || !reference) return
    let cancelled = false
    const timer = window.setTimeout(() => {
      void api.editCanvasImage({ operation: 'color', source, reference, strength: strength / 100, preserve_light: preserveLight })
        .then(resultPath => {
          if (!cancelled) patchRef.current({ resultPath, colorResultKey: key }, false)
        }).catch(reason => {
          if (!cancelled) setFailure({ key, message: reason instanceof Error ? reason.message : String(reason) })
        })
    }, 240)
    return () => { cancelled = true; window.clearTimeout(timer) }
  }, [data.resultPath, key, preserveLight, reference, result, retry, source, strength])

  function pick(slot: 'image' | 'image:reference') {
    if (data.connected[slot]?.length) return
    const apply = (paths: string[]) => patch({ slotPaths: { ...data.slotPaths, [slot]: paths } })
    if (data.pickCanvasImages) data.pickCanvasImages(data.slotPaths?.[slot] ?? [], 1, apply)
    else void action.run(async () => {
      const [path] = await api.pickImageFiles(false)
      if (path) apply([path])
    })
  }

  const status = data.colorCycle ? '断开循环连线后可开始还原' : result ? '已完成，已保存到本地' : key ? '正在还原…'
    : source ? '还需连接参考图片' : reference ? '还需连接待修复图片' : '连接两张图片后开始还原'
  const preview = result || source
  const openPreview = () => {
    if (!preview || !onPreview) return
    onPreview({ path: preview, originalPath: result ? source : undefined })
  }
  return <>
    <div className={`canvas-color-preview${source ? ' has-source' : ''}${result ? ' has-result' : ''}`}>
      {preview ? <>
        <button
          type="button"
          className="canvas-color-preview-button"
          title="双击放大预览"
          aria-label={result ? '放大预览色彩还原结果' : '放大预览待修复图片'}
          aria-haspopup="dialog"
          onClick={event => {
            if (event.detail !== 0) return
            event.stopPropagation()
            openPreview()
          }}
          onDoubleClick={event => {
            event.stopPropagation()
            openPreview()
          }}
        >
          <NodeImage path={preview} label={result ? '调色预览' : '待修复图'} canDrag={data.canDragImage} />
        </button>
        <span className="canvas-color-preview-label">{result ? '输出' : '待修复'}</span>
      </>
        : <div className="canvas-color-empty"><IconImageTool tool="replace" size={23} /><strong>连接待修复图片</strong>
          <small>从左侧第一个输入端口接入</small></div>}
      <Handle type="target" position={Position.Left} id="image" title="输入待修复图"
        className={`xm-handle canvas-color-port${data.connected.image?.length ? ' is-linked' : ''}`} />
      <button type="button" className="canvas-color-port-label" aria-label="选择待修复图" onClick={() => pick('image')}>待修复</button>
    </div>
    <div className="canvas-color-strength">
      <Handle type="target" position={Position.Left} id="image:reference" title="输入配色参考图"
        className={`xm-handle canvas-color-port${data.connected['image:reference']?.length ? ' is-linked' : ''}`} />
      <button type="button" className="canvas-color-port-label" aria-label="选择配色参考图" onClick={() => pick('image:reference')}>参考</button>
      <label><span>还原强度 <strong>{strength}%</strong></span>
        <input type="range" aria-label="还原强度" min={0} max={100} value={strength}
          style={{ '--strength-percent': `${strength}%` } as CSSProperties}
          onChange={event => patch({ strength: event.target.valueAsNumber })} /></label>
    </div>
    <label className="canvas-tool-check"><input type="checkbox" checked={preserveLight}
      onChange={event => patch({ preserveLight: event.target.checked })} />保持原有明暗</label>
    {error ? <div className="canvas-tool-row"><NodeError error={error} />
      <button type="button" onClick={() => { setFailure(undefined); setRetry(value => value + 1) }}>重试</button></div>
      : <small className="canvas-color-status" role="status"><IconImageTool tool="info" size={13} />{status}</small>}
    <NodeError error={action.error} />
  </>
}
