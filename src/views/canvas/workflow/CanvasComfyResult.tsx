import { useEffect, useState } from 'react'
import { Handle, Position } from '@xyflow/react'
import { IconRefresh, IconTrash, IconX } from '../../../components/NavIcons'
import { NodeError } from '../graph/CanvasNodeTools'
import { COMFY_FAILURE_SIZE, COMFY_RESULT_SIZE, type ComfyOutcome } from '../../comfy/comfyTypes'
import { useComfyPoll } from '../../comfy/useComfyPoll'

export function CanvasComfyResult({ outcome, submitting, onChange, onRetry, onDelete }: {
  outcome: ComfyOutcome
  submitting?: boolean
  onChange: (next: ComfyOutcome) => void
  onRetry?: () => void
  onDelete: () => void
}) {
  const [time, setTime] = useState(Date.now)
  const waiting = outcome.phase === 'waiting'
  const active = waiting || outcome.phase === 'submitting' && submitting
  const failed = outcome.phase === 'failed' || outcome.phase === 'submitting' && !submitting
  const paused = outcome.phase === 'paused'
  useComfyPoll(outcome.phase === 'waiting' ? outcome.run : undefined, result => {
    if (outcome.phase !== 'waiting') return
    const { startedAt, run } = outcome
    if (result.phase === 'paused') onChange({ startedAt, phase: 'paused', run, message: result.message })
    else onChange({ startedAt, ...result })
  })
  useEffect(() => {
    if (!active) return
    const timer = window.setInterval(() => setTime(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [active])
  const seconds = Math.max(0, Math.floor((time - outcome.startedAt) / 1000))
  const message = outcome.phase === 'failed' || outcome.phase === 'paused' ? outcome.message
    : failed ? '未能确认工作流任务已提交，请重新运行。' : undefined
  const status = failed ? '生成失败' : paused ? '已停止等待' : waiting ? '等待生成结果'
    : active ? '正在提交工作流…' : '工作流未输出图片'
  return <div className={`nx-node canvas-render-task-card canvas-comfy-result-card${failed ? ' has-failed' : ''}${active ? ' is-waiting' : ''}`}
    style={{ width: failed ? COMFY_FAILURE_SIZE : COMFY_RESULT_SIZE }} role="group" aria-label="ComfyUI 结果">
    <Handle type="target" position={Position.Left} id="image" className="xm-handle" title="工作流来源" />
    <button type="button" className="node-close nodrag" aria-label="删除 ComfyUI 结果" onClick={onDelete}><IconTrash size={12} /></button>
    {active ? <div className="canvas-comfy-elapsed">
      <progress aria-label={status} />
      <span aria-hidden="true">{seconds}s</span>
    </div> : failed ? <span className="canvas-render-task-icon"><IconX size={18} /></span> : null}
    <strong role="status">{status}</strong>
    <NodeError error={message} />
    {outcome.phase === 'paused' && <button type="button" className="canvas-render-task-retry nodrag" onClick={() => {
      onChange({ startedAt: outcome.startedAt, phase: 'waiting', run: { ...outcome.run, deadline: Date.now() + 180000 } })
    }}>继续查询</button>}
    {(failed || outcome.phase === 'finished') && onRetry && <>
      <small>修改参数后可重新生成，结果会更新到当前节点</small>
      <button type="button" className="canvas-render-task-retry nodrag" onClick={onRetry}><IconRefresh size={16} />重新生成</button>
    </>}
  </div>
}
