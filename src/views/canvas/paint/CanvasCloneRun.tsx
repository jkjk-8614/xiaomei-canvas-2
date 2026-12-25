import { useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { Handle, Position, useUpdateNodeInternals } from '@xyflow/react'
import { IconCheck, IconImageTool, IconRefresh, IconTrash } from '../../../components/NavIcons'
import { CanvasImageInfo } from '../images/CanvasImageInfo'
import { NodeImage, NodePorts } from '../graph/CanvasNodeTools'
import { cloneResultSize, type CloneRunState } from '../graph/canvasNodeData'
import { fileName } from '../graph/canvasNodePorts'

const JOB_STATUS = {
  submitting: '正在提交',
  queued: '排队中',
  running: '生成中',
  failed: '失败',
  cancelled: '已取消',
  succeeded: '已完成',
}

function CloneElapsed({ run }: { run: CloneRunState }) {
  const [now, setNow] = useState(() => Date.now() / 1000)
  useEffect(() => {
    if (!run.pending) return
    const tick = () => setNow(Date.now() / 1000)
    tick()
    const timer = window.setInterval(tick, 1000)
    return () => window.clearInterval(timer)
  }, [run.pending, run.startedAt])
  return <span>{Math.max(0, Math.floor((run.pending ? now : run.finishedAt) - run.startedAt))}s</span>
}

export function CloneRunBadge({ run }: { run: CloneRunState }) {
  const label = run.state === 'failed' ? '生成失败' : JOB_STATUS[run.state]
  return <span className="canvas-clone-run-badge" data-status={run.state}>
    {run.state === 'running' ? <span className="canvas-clone-run-mark" aria-hidden="true" />
      : run.state === 'succeeded' ? <IconCheck size={12} /> : <IconImageTool tool="info" size={12} />}
    <span role="status">{label} · {run.completed}/{run.rows.length}</span> · <CloneElapsed run={run} />
  </span>
}

export function CloneRunDetails({ id, run, disabled, onRetry }: {
  id: string; run: CloneRunState; disabled: boolean; onRetry: (index: number) => void
}) {
  return <div id={id} className="canvas-clone-run-details nowheel" role="group" aria-label="复刻任务">
    {run.rows.map((row, index) => row.status !== 'succeeded' && <div className="canvas-clone-job-row" key={index}>
      <div>
        <strong title={row.label}>{row.label}</strong>
        <small>{JOB_STATUS[row.status]}{row.error && row.status === 'failed' ? ` · ${row.error}` : ''}</small>
      </div>
      {(row.status === 'failed' || row.status === 'cancelled') && <button type="button" title="重试此项"
        aria-label={`重试此项 · ${fileName(row.path ?? '模板')}`} disabled={disabled} onClick={() => onRetry(index)}>
        <IconRefresh size={15} />
      </button>}
    </div>)}
  </div>
}

function CloneResultImage({ path, index, picked, canDrag, onSelect, onPreview, imageStyle }: {
  path: string; index: number; picked: boolean; canDrag?: boolean; onSelect: () => void; onPreview: () => void
  imageStyle?: (path: string, aspect: number) => CSSProperties | undefined
}) {
  const [size, setSize] = useState<[number, number]>()
  return <button type="button" className="canvas-clone-partial-image nodrag nopan" aria-pressed={picked}
    data-preview-path={path}
    aria-label={`选择第 ${index + 1} 张 · ${fileName(path)}`} title={fileName(path)}
    onClick={onSelect} onDoubleClick={onPreview} onKeyDown={event => {
      if (event.key !== 'Enter') return
      event.preventDefault()
      event.stopPropagation()
      onPreview()
    }}>
    <NodeImage path={path} label={fileName(path)} canDrag={canDrag}
      onLoad={(width, height) => setSize([width, height])} style={imageStyle?.(path, size ? size[0] / size[1] : 1)} />
    {size && <CanvasImageInfo path={path} width={size[0]} height={size[1]} />}
  </button>
}

export function CanvasClonePendingResult({ id, run, canDrag, onDelete, onSelect, onPreview, onAddOutput, picked, cardSized, imageStyle, children }: {
  id: string; run: CloneRunState; canDrag?: boolean; onDelete?: () => void; onSelect?: (path: string) => void
  onPreview: (path: string) => void; picked?: string; cardSized?: boolean
  onAddOutput?: (x: number, y: number) => void
  imageStyle?: (path: string, aspect: number) => CSSProperties | undefined
  children?: ReactNode
}) {
  const updateNodeInternals = useUpdateNodeInternals()
  const size = cloneResultSize(run.rows.length)
  useEffect(() => { updateNodeInternals(id) }, [id, size.width, size.height, updateNodeInternals])
  return <div className="canvas-clone-result canvas-clone-pending-result" data-status={run.state}
    style={cardSized ? undefined : size} role="group" aria-label="复刻结果">
    {!run.pending && <CloneRunBadge run={run} />}
    <Handle id="image" type="target" position={Position.Left} title="复刻来源" className="xm-handle" />
    <NodePorts inputs={[]} outputs={['image']} onAddImageOutput={onAddOutput} />
    <button type="button" className="node-close nodrag" aria-label="删除复刻结果" onClick={onDelete}><IconTrash size={12} /></button>
    <div className={`canvas-clone-results-grid nowheel${run.rows.length === 1 ? ' is-single' : ''}`}>
      {run.rows.map((row, index) => <div key={index} className={`canvas-clone-result-slot${row.paths.length ? ' has-images' : ''}`}>
        {row.paths.length ? row.paths.map(path => <CloneResultImage key={path} path={path} index={index} picked={picked === path}
          canDrag={canDrag} onSelect={() => onSelect?.(path)} onPreview={() => onPreview(path)} imageStyle={imageStyle} />) : <>
          <small className="canvas-clone-result-number">第 {index + 1} 张</small>
          <div className="canvas-clone-result-state">
            {row.status === 'submitting' || row.status === 'queued' || row.status === 'running' ? <>
              <div className="canvas-comfy-elapsed"><progress aria-label={JOB_STATUS[row.status]} /><CloneElapsed run={run} /></div>
              <span>{JOB_STATUS[row.status]}</span>
            </> : <>
              <strong>{JOB_STATUS[row.status]}</strong>
              {row.status === 'failed' && row.error && <small>{row.error}</small>}
              <small>已用 <CloneElapsed run={run} /></small>
            </>}
          </div>
        </>}
      </div>)}
    </div>
    <div className="canvas-clone-result-footer">已完成 {run.completed}/{run.rows.length} · 已用 <CloneElapsed run={run} /></div>
    {children}
  </div>
}
