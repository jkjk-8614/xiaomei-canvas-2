import { memo } from 'react'
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react'
import { api } from '../../../api'
import { IconDownload, IconImageTool, IconLayers, IconPlus, IconTrash } from '../../../components/NavIcons'
import { useWorkbench } from '../../../store'
import { NodeError } from '../graph/CanvasNodeTools'
import { areCanvasNodePropsEqual, useNodeAction } from '../graph/canvasNodeData'
import { ArchivedConnectionPorts } from '../media/CanvasImportedMedia'
import { useCanvasThumbnail } from '../images/useCanvasThumbnail'
import { type StoryboardNodeData, type StoryboardScreenItem } from '../graph/nodeTypes'
import { STATUS_LABEL } from '../graph/canvasDefaults'

const StoryboardScreenPreviewImage = memo(function StoryboardScreenPreviewImage({ path, headline, subline, canDrag }: {
  path?: string; headline: string; subline: string; canDrag?: boolean
}) {
  const url = useCanvasThumbnail(path)
  if (path && url) {
    return <img src={url} alt={headline} draggable={false} decoding="async" data-original-image={path} data-canvas-image={canDrag ? path : undefined} />
  }
  return (
    <div className="sb-placeholder">
      <strong>{headline}</strong>
      <small>{subline}</small>
    </div>
  )
})

export const StoryboardGroupCard = memo(function StoryboardGroupCard({
  id,
  data,
}: NodeProps<Node<StoryboardNodeData>>) {
  const tasksById = useWorkbench(state => state.tasksById)
  const screens = data.screens ?? []
  const action = useNodeAction()
  const results = screens.flatMap(screen => (screen.taskId ? tasksById[screen.taskId]?.resultPaths : undefined) ?? [])

  function addScreen() {
    const nextIdx = screens.length + 1
    const code = String(nextIdx).padStart(2, '0')
    const next: StoryboardScreenItem = {
      code,
      headline: `第${nextIdx}屏 · 场景展示`,
      subline: '突出核心材质细节与真实使用场景',
      prompt: '电商详情页高清场景图，柔和自然光，商品主体突出',
      ratio: '1:1',
    }
    data.onChange?.(id, { screens: [...screens, next] })
  }

  return (
    <div className="nx-node storyboard-card">
      <ArchivedConnectionPorts data={{ hasArchivedOutput: true }} />
      <Handle
        type="target"
        position={Position.Left}
        id="image"
        style={{ top: '30%' }}
        className="xm-handle"
      />

      {/* 第一张截图左上角同款工具栏：复制整组 / + 添加屏 / 下载 / 拼接 / 删除 */}
      <div className="storyboard-topbar nodrag">
        <button
          type="button"
          className="sb-tool-btn"
          onClick={() => data.onDuplicateGroup?.(id)}
        >
          <IconImageTool tool="copy" size={13} /> 复制整组
        </button>
        <button type="button" className="sb-tool-btn" onClick={addScreen}>
          <IconPlus size={13} /> 添加屏
        </button>
        <button
          type="button"
          className="sb-tool-btn"
          disabled={!results.length || action.busy}
          onClick={() => void action.run(async () => { await api.saveCanvasFiles(results) })}
        >
          <IconDownload size={13} /> 下载
        </button>
        <button
          type="button"
          className="sb-tool-btn"
          disabled={!results.length || action.busy}
          onClick={() => void action.run(async () => {
            const path = await api.editCanvasImage({ operation: 'grid', sources: results, columns: 1 })
            await api.saveCanvasFiles([path])
          })}
        >
          <IconLayers size={13} /> 拼接
        </button>
        <button
          type="button"
          className="sb-tool-btn danger"
          onClick={() => data.onDelete?.(id)}
        >
          <IconTrash size={13} /> 删除
        </button>
      </div>
      <NodeError error={action.error} />

      <div className="storyboard-grid nodrag">
        {screens.map((sc, idx) => {
          const linked = sc.taskId ? tasksById[sc.taskId] : undefined
          const firstImg = linked?.resultPaths[0]
          const statusText = linked
            ? STATUS_LABEL[linked.status]
            : '待生成'

          return (
            <div key={sc.code + idx} className="sb-screen-card">
              <div className="sb-screen-preview">
                <span className="sb-code-badge">{sc.code}</span>
                <span className="sb-state-badge">{statusText}</span>
                <StoryboardScreenPreviewImage path={firstImg} headline={sc.headline} subline={sc.subline} canDrag={data.canDragImage} />
              </div>

              <div className="sb-screen-meta">
                <strong>
                  {sc.headline}：{sc.subline}
                </strong>
                <span className="sb-done-dot">{statusText}</span>
                <span className="muted">比例 {sc.ratio}</span>
                <span className="muted">▸ 提示词</span>
              </div>

              <div className="sb-screen-actions">
                <button
                  type="button"
                  className="btn small"
                  onClick={() => data.onSpawnPaintFromScreen?.(id, idx)}
                >
                  在画布中编辑
                </button>
                <button
                  type="button"
                  className="btn small"
                  onClick={() => data.onRunScreen?.(id, idx)}
                >
                  ↻ 重生成
                </button>
              </div>
            </div>
          )
        })}
      </div>

      <div className="nx-node-foot row between">
        <span>分屏策划组 · 共 {screens.length} 屏</span>
        <span>长图拼接：先把每屏宽度统一为 790px</span>
      </div>

      <Handle
        type="source"
        position={Position.Right}
        id="image"
        style={{ top: '50%' }}
        className="xm-handle"
      />
    </div>
  )
}, areCanvasNodePropsEqual)
