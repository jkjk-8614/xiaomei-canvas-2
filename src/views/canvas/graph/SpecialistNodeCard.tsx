import { memo, useEffect } from 'react'
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react'
import { IconImage, IconImageTool, IconTrash } from '../../../components/NavIcons'
import { useWorkbench } from '../../../store'
import { CanvasSketchBoard } from '../images/CanvasSketchBoard'
import { CanvasComfyNode } from '../workflow/CanvasComfyNode'
import { CanvasComparisonPreview, CanvasImageComparison } from '../images/CanvasComparison'
import { AdvancedNodeCard } from './CanvasAdvancedNodes'
import { CanvasNodeResize } from './CanvasNodeResize'
import { NodeImage } from './CanvasNodeTools'
import { areCanvasNodePropsEqual } from './canvasNodeData'
import { fileName } from './canvasNodePorts'
import { ArchivedConnectionPorts, CanvasImportedGallery } from '../media/CanvasImportedMedia'
import { canvasNodeMinimumSize } from './canvasGraph'
import { type SpecialistNodeData } from './nodeTypes'

export const SpecialistNodeCard = memo(function SpecialistNodeCard({ id, data, selected, dragging }: NodeProps<Node<SpecialistNodeData>>) {
  const linked = data.linkedImagePaths ?? []
  const compare = data.compareValue ?? 50
  const sketchBoard = data.kind === 'sketch_board'
  const comparison = data.kind === 'compare_slider'
  const comfy = data.kind === 'comfy_flow'
  const minimum = canvasNodeMinimumSize(data.kind)
  const first = comparison ? linked[0] : undefined
  const second = comparison ? linked[1] : undefined
  const firstPreview = useWorkbench(state => first ? (state.canvasPreviewCache[first]?.url ?? state.imageCache[first]) : undefined)
  const secondPreview = useWorkbench(state => second ? (state.canvasPreviewCache[second]?.url ?? state.imageCache[second]) : undefined)
  const ensureCanvasPreview = useWorkbench(state => state.ensureCanvasPreview)
  const compareCount = Math.min(linked.length, 2)
  const compareLoaded = !!(first && second && firstPreview && secondPreview)
  const compareHint = compareLoaded ? '拖动中间滑块对比' : '连接两张图片后开始对比'
  useEffect(() => {
    if (first) void ensureCanvasPreview(first)
    if (second) void ensureCanvasPreview(second)
  }, [ensureCanvasPreview, first, second])

  if (!sketchBoard && !comparison && !comfy) {
    return <AdvancedNodeCard id={id} data={data as unknown as Parameters<typeof AdvancedNodeCard>[0]['data']}
      selected={selected} dragging={dragging} />
  }

  return (
    <div className={`nx-node specialist-node-card canvas-kind-${data.kind} ${sketchBoard ? 'sketch-node-card' : ''}`}>
      <ArchivedConnectionPorts data={data} />
      {!sketchBoard && <Handle
        type="target"
        position={Position.Left}
        id="image"
        style={{ top: '50%' }}
        className="xm-handle"
      />}

      {!comfy && <div className="nx-node-header">
        {comparison ? <div className="canvas-compare-meta">
          <span><IconImageTool tool="compare" size={13} />已连接 {compareCount}/2 张图片</span><span>{compareHint}</span>
        </div> : <span>{!sketchBoard && data.icon} {data.title}</span>}
        <button
          type="button"
          className="node-close nodrag"
          aria-label={comparison || sketchBoard ? `删除${data.title}节点` : undefined}
          onClick={() => data.onDelete?.(id)}
        >
          {comparison || sketchBoard ? <IconTrash size={11} /> : '×'}
        </button>
      </div>}

      {sketchBoard ? (
        <CanvasSketchBoard sketch={data.sketch} outputPath={data.path} onChange={(patch) => data.onChange?.(id, patch)} />
      ) : comfy ? (
        <CanvasComfyNode data={data} images={linked} canDragImage={data.canDragImage} onDelete={() => data.onDelete?.(id)}
          latestComfyResult={data.latestComfyResult} onBeginComfyResult={data.onBeginComfyResult}
          onUpdateComfyResult={data.onUpdateComfyResult} registerComfyRetry={data.registerComfyRetry}
          onChange={(patch) => data.onChange?.(id, { ...patch }, 'workflowId' in patch)} />
      ) : comparison ? (
        <div className="nodrag nopan canvas-node-tools">
          {compareLoaded && first && second && firstPreview && secondPreview
            ? <CanvasImageComparison first={firstPreview} second={secondPreview} value={compare}
              onChange={compareValue => data.onChange?.(id, { compareValue })} />
            : data.importedMedia?.length ? <CanvasImportedGallery media={data.importedMedia} canDrag={data.canDragImage} />
              : <div className="canvas-compare-empty muted">
                <span className="canvas-compare-symbol"><IconImageTool tool="compare" size={21} /></span>
                <strong>{second ? '正在读取两张图片…' : compareHint}</strong>
                {compareCount < 2 && <span>还需 {2 - compareCount} 张图片</span>}
                <div className="canvas-compare-empty-sources">{[first, second].map((path, index) =>
                  <div key={index}>{path ? <NodeImage path={path} label={`第 ${index + 1} 张图片`} /> : <IconImage size={19} />}
                    <small>第 {index + 1} 张图片</small></div>)}</div>
              </div>}
          {compareLoaded && <div className="canvas-compare-sources">{[first, second].map((path, index) => <div key={index}>
            {path ? <NodeImage path={path} label={`图 ${index + 1}`} /> : <IconImage size={20} />}
            <span><strong>图 {index + 1}</strong><small title={path}>{path ? fileName(path) : '待接入图片'}</small></span>
          </div>)}</div>}
          <div className="canvas-compare-footer">
            <span className="muted">已连接 {compareCount}/2 张图片</span>
            {compareLoaded && first && second && firstPreview && secondPreview ?
              <CanvasComparisonPreview first={{ path: first, url: firstPreview }} second={{ path: second, url: secondPreview }} />
              : <span>{compareHint}</span>}
          </div>
        </div>
      ) : null}
      {selected && minimum && data.onFirstResize && data.onSizeChange &&
        <CanvasNodeResize id={id} minimum={minimum} horizontal={sketchBoard}
          onFirstChange={data.onFirstResize} onSizeChange={data.onSizeChange} />}
      {!comparison && <Handle
        type="source"
        position={Position.Right}
        id="image"
        style={{ top: '50%' }}
        className={`xm-handle ${(comfy && !data.hasComfyOutput) || (sketchBoard && !data.path) ? 'canvas-comfy-unfilled-output' : ''}`}
      />}
    </div>
  )
}, areCanvasNodePropsEqual)
