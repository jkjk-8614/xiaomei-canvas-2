import { type ReactNode } from 'react'
import { Handle, Position } from '@xyflow/react'
import { IconImageTool, IconRefresh, IconTrash, IconX } from '../../../components/NavIcons'
import { type Task } from '../../../types'
import { CanvasMagneticAddButton } from '../CanvasMagneticAddButton'
import { PaintProgressPanel } from './CanvasPaintProgress'
import { usePaintProgress } from './paintProgressState'
import { imageTaskFailureReason } from '../../../imageTaskFailure'
import { parsePaintSize } from './canvasPaintParams'
import { NodeError } from '../graph/CanvasNodeTools'
import { type PaintNodeData } from '../graph/nodeTypes'
import { paintSubmissionError, paintFailureStatus } from './paintErrors'
import { STATUS_LABEL } from '../graph/canvasDefaults'

export function RenderTaskCard({ id, data, task, selected, width, resizeControl, grouped }: {
  id: string; data: PaintNodeData; task?: Task; selected?: boolean; width: number; resizeControl?: ReactNode; grouped?: boolean
}) {
  const retouch = Boolean(data.retouchRunId)
  const expansion = Boolean(data.canvasExpansion)
  const smart = data.smartEdit
  const painting = !data.renderResult
  const resubmitting = (retouch || expansion || smart) && data.running
  const submissionError = paintSubmissionError(data)
  const error = submissionError || task?.error
  const failed = !resubmitting && (task?.status === 'failed' || Boolean(submissionError))
  const cancelled = !failed && !resubmitting && task?.status === 'cancelled'
  const paintCancelled = painting && cancelled
  const showError = failed || paintCancelled
  const [imageWidth, imageHeight] = parsePaintSize(submissionError ? data.size : task?.params.size ?? data.size)
  const paintHeight = imageWidth && imageHeight ? Math.min(640, width * imageHeight / imageWidth) : width
  const retryable = !resubmitting && (failed || cancelled || retouch && task?.status === 'succeeded')
  const status = failed ? '生成失败' : resubmitting ? smart ? '正在提交改图…' : expansion ? '正在提交扩图…' : '正在提交精修…'
    : !task ? '正在读取任务…' : task.status === 'succeeded' ? '任务未返回图片'
      : task.status === 'running' ? '正在生成…' : STATUS_LABEL[task.status]
  const elapsed = task?.startedAt ? Math.max(0, task.updatedAt - task.startedAt) : 0
  const compact = expansion || Boolean(smart && failed)
  const elapsedMinutes = !retouch && !compact || elapsed >= 60 ? `${Math.floor(elapsed / 60)}分` : ''
  const waiting = !failed && !cancelled && (resubmitting || !task || task.status === 'queued' || task.status === 'running')
  const renderProgress = usePaintProgress({
    busy: waiting,
    task,
    upstreamWaitingLabel: data.upstreamWaitingLabel,
  })
  const title = data.title ?? (painting ? '绘画' : '渲染结果')
  const model = showError && !submissionError ? task?.model || data.model : data.model
  const failureStatus = painting ? paintFailureStatus(submissionError ? undefined : task)
    : `运行失败${elapsed > 0 || retouch || compact ? ` · ${elapsedMinutes}${elapsed % 60}秒` : ''}`
  return <div className={`nx-node canvas-render-task-card${showError ? ' has-failed' : ''}${retouch ? ' is-retouch-result' : ''}${compact ? ' is-expansion-task' : ''}${painting ? ' is-paint-failure' : ''}${grouped ? ' is-grouped' : ''}${waiting ? ' is-waiting-preview' : ''}${waiting && smart ? ' is-smart-edit-waiting' : ''}`}
    style={{ width, minHeight: painting && !grouped ? Math.max(300, paintHeight) : waiting && smart ? Math.max(168, Math.min(540, width / smart.aspectRatio)) : undefined }} role="group" aria-label={title}>
    {waiting && <span className="canvas-activity-border" aria-hidden="true" />}
    <Handle type="target" position={Position.Left} id="paint-input" className="xm-handle"
      title={retouch ? '精修来源' : '输入图片或提示词'} />
    <button type="button" className="node-close nodrag" aria-label={`删除${title}节点`} onClick={() => data.onDelete?.(id)}>
      <IconTrash size={12} />
    </button>
    {showError && <span className="canvas-render-task-state">
      {(painting || retouch || compact) && <IconImageTool tool="info" size={12} />}
      {failureStatus}
    </span>}
    {waiting ? (
      <PaintProgressPanel progress={renderProgress} />
    ) : (
      <>
        <span className="canvas-render-task-icon">{showError ? <IconX size={18} /> : <IconImageTool tool="generate" size={18} />}</span>
        <strong role={showError ? undefined : 'status'}>{paintCancelled ? '已取消' : status}</strong>
        {model && <span className="canvas-render-task-model">{model}</span>}
        <NodeError error={paintCancelled ? '已取消生图。如果请求已到达平台，平台仍可能继续执行或计费'
          : failed ? imageTaskFailureReason(error) : resubmitting ? undefined : error || undefined} />
        {retryable && <>
          <small>{painting ? '可修改参数后重新生成' : '可修改参数后重新生成，结果会更新到当前节点'}</small>
          <button type="button" className="canvas-render-task-retry nodrag" disabled={data.running}
            onClick={() => data.onRun?.(id)}><IconRefresh size={16} />重新生成</button>
        </>}
      </>
    )}
    {(expansion || smart || painting) && <Handle type="source" position={Position.Right} id="image" title="输出图片"
      className={painting ? 'xm-handle canvas-comfy-unfilled-output' : selected ? 'xm-handle canvas-output-shortcut' : 'xm-handle'}>
      {selected && !painting && <CanvasMagneticAddButton ariaLabel="从图片添加下游节点"
        onClick={event => {
          event.stopPropagation()
          const point = event.currentTarget.getBoundingClientRect()
          data.onAddFromResult?.(id, point.right + 24, point.top + point.height / 2)
        }} />}
    </Handle>}
    {resizeControl}
  </div>
}
