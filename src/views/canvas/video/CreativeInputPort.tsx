import { Handle, Position, useNodeId, useUpdateNodeInternals } from '@xyflow/react'
import { useLayoutEffect } from 'react'

import { NodePorts } from '../graph/CanvasNodeTools'
import type { AdvancedData } from '../graph/advancedTypes'
import type { PickCanvasImages } from '../graph/CanvasNodeTools'

export function PlannerPorts({ id, data }: { id: string; data: AdvancedData }) {
  return <>
    <NodePorts inputs={['chat-input']} outputs={['video']} separateOutputShortcut="video"
      onAddImageOutput={data.onAddFromResult && ((x, y) => data.onAddFromResult?.(id, x, y, 'video'))} />
    <Handle id="video:result" type="target" position={Position.Left} className="xm-handle"
      style={{ top: 'calc(100% - 24px)' }} title="合片时间线回传" isConnectable={false} />
  </>
}

export function CanvasMediaButton({ pick, media = 'video', value, apply, disabled }: {
  pick?: PickCanvasImages; media?: 'video' | 'audio'; value?: string
  apply: (path: string) => void; disabled?: boolean
}) {
  return <button type="button" className="vc-chip-btn" disabled={disabled || !pick}
    onClick={() => pick?.(value ? [value] : [], 1, paths => apply(paths[0] ?? ''), media)}>
    {media === 'audio' ? '画布选音频' : '画布选视频'}
  </button>
}

export function CreativeInputPort({ id, label }: { id: string; label: string }) {
  const nodeId = useNodeId()
  const update = useUpdateNodeInternals()
  useLayoutEffect(() => {
    if (nodeId) update(nodeId)
  }, [nodeId, update])
  return <Handle id={id} type="target" position={Position.Left}
    className="xm-handle vc-input-port" title={label} aria-label={label} />
}
