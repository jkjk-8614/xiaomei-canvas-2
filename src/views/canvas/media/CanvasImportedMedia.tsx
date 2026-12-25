import { memo, useEffect, useRef } from 'react'
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react'
import { pickCanvasPreviewEdge } from '../../../canvasPreviewLoader'
import { useWorkbench } from '../../../store'
import { areCanvasNodePropsEqual } from '../graph/canvasNodeData'

export type ImportedMedia = {
  name: string
  path?: string
  previewPath?: string
  missing?: boolean
}

export function ArchivedConnectionPorts({ data }: { data: Record<string, unknown> }) {
  return <>
    {data.hasArchivedInput === true && <Handle type="target" position={Position.Left} id="archive"
      className="canvas-archive-handle" isConnectable={false} />}
    {data.hasArchivedOutput === true && <Handle type="source" position={Position.Right} id="archive"
      className="canvas-archive-handle" isConnectable={false} />}
  </>
}

export const CanvasImportedImage = memo(function CanvasImportedImage({ media, className, canDrag }: { media: ImportedMedia; className?: string; canDrag?: boolean }) {
  const container = useRef<HTMLSpanElement>(null)
  const preview = useWorkbench((state) => media.previewPath ? (state.canvasPreviewCache[media.previewPath]?.url ?? state.imageCache[media.previewPath]) : undefined)
  const ensureCanvasPreview = useWorkbench((state) => state.ensureCanvasPreview)
  useEffect(() => {
    if (!container.current || !media.previewPath || preview) return
    const path = media.previewPath
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return
      observer.disconnect()
      const rect = entry.boundingClientRect
      const maxEdge = pickCanvasPreviewEdge({
        displayWidth: rect.width || 240,
        displayHeight: rect.height || 240,
        zoom: 1,
        devicePixelRatio: typeof window !== 'undefined' ? window.devicePixelRatio : 1,
      })
      void ensureCanvasPreview(path, 'image', { maxEdge })
    })
    observer.observe(container.current)
    return () => observer.disconnect()
  }, [ensureCanvasPreview, media.previewPath, preview])

  return (
    <span ref={container} className="canvas-imported-image" title={media.name}>
      {preview ? <img src={preview} alt={media.name} loading="lazy" decoding="async" className={className} draggable={false}
        data-original-image={media.missing ? undefined : media.path}
        data-canvas-image={canDrag && !media.missing ? media.path : undefined} />
        : <span className="muted">{media.missing ? `素材缺失 · ${media.name}` : media.previewPath ? '图片预览' : media.name}</span>}
    </span>
  )
})

export function CanvasImportedGallery({ media, canDrag }: { media: ImportedMedia[]; canDrag?: boolean }) {
  return (
    <div className={`paint-result-grid${media.length > 1 ? ' multiple' : ''}`}>
      {media.map((item, index) => (
        <CanvasImportedImage key={index} media={item} canDrag={canDrag}
          className={`paint-result-img ${canDrag ? 'nodrag nopan' : ''}`} />
      ))}
    </div>
  )
}

type ArchivedNodeData = {
  title: string
  originalType: string
  note?: string
  importedMedia?: ImportedMedia[]
  canDragImage?: boolean
  onDelete?: (id: string) => void
}

export const ArchivedCanvasNode = memo(function ArchivedCanvasNode({ id, data }: NodeProps<Node<ArchivedNodeData>>) {
  return (
    <div className="nx-node specialist-node-card">
      <Handle type="target" position={Position.Left} id="image" style={{ top: '40%' }} className="xm-handle" />
      <Handle type="target" position={Position.Left} id="prompt" style={{ top: '70%' }} className="xm-handle" />
      <div className="nx-node-header">
        <span>{data.title}</span>
        <button type="button" className="node-close nodrag" aria-label="删除节点" onClick={() => data.onDelete?.(id)}>×</button>
      </div>
      <div className="muted" title={data.originalType}>旧版节点 · 仅供查看</div>
      {data.note && <textarea className="nodrag gray-box" aria-label="旧版节点文字" rows={3} value={data.note} readOnly />}
      {!!data.importedMedia?.length && <CanvasImportedGallery media={data.importedMedia} canDrag={data.canDragImage} />}
      <ArchivedConnectionPorts data={data} />
      <Handle type="source" position={Position.Right} id="prompt" style={{ top: '45%' }} className="xm-handle" />
      <Handle type="source" position={Position.Right} id="image" style={{ top: '75%' }} className="xm-handle" />
    </div>
  )
}, areCanvasNodePropsEqual)
