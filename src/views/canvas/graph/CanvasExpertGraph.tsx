import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Background, BackgroundVariant, BaseEdge, Position, ReactFlow, ReactFlowProvider, useReactFlow, useViewport,
  type Edge, type EdgeProps, type Node, type OnConnectEnd, type XYPosition } from '@xyflow/react'
import { IconImageTool } from '../../../components/NavIcons'
import { expertGraphPosition, EXPERT_INPUT, EXPERT_OUTPUT, type Expert, type ExpertLink } from './canvasNodeData'

function createsCycle(links: ExpertLink[], source: string, target: string) {
  const visited = new Set([source])
  const next = new Map(links.map(link => [link.source, link.target]))
  let id: string | undefined = target
  while (id) {
    if (visited.has(id)) return true
    visited.add(id)
    id = next.get(id)
  }
  return false
}

function ExpertEdge({ id, sourceX, sourceY, targetX, targetY }: EdgeProps) {
  const bend = Math.max(70, (targetX - sourceX) * 0.45)
  return <BaseEdge id={id} interactionWidth={18}
    path={`M ${sourceX} ${sourceY} C ${sourceX + bend} ${sourceY}, ${targetX - bend} ${targetY}, ${targetX} ${targetY}`} />
}

const edgeTypes = { expert: ExpertEdge }

type ExpertGraphProps = {
  experts: Expert[]
  links: ExpertLink[]
  positions: Record<string, XYPosition>
  active: string
  busy: boolean
  descriptions: Record<string, string>
  badges: Record<string, string>
  task: string
  output: string
  history: ReactNode
  inspector: ReactNode
  onSelect: (id: string) => void
  onMove: (id: string, position: XYPosition) => void
  onLinks: (links: ExpertLink[]) => void
  onInsert: (source: string, position: XYPosition) => void
}

function ExpertGraphSurface({ experts, links, positions, active, busy, descriptions, badges, task, output, history,
  inspector, onSelect, onMove, onLinks, onInsert }: ExpertGraphProps) {
  const root = useRef<HTMLDivElement>(null)
  const [dragging, setDragging] = useState<{ id: string; position: XYPosition }>()
  const { zoom } = useViewport()
  const { zoomTo, setViewport, fitView, screenToFlowPosition, viewportInitialized } = useReactFlow()
  useEffect(() => {
    const surface = root.current
    if (viewportInitialized && surface && surface.clientWidth < 640) void fitView({ padding: 0.16, maxZoom: 1 })
  }, [fitView, viewportInitialized])

  const graphItems: { id: string; name: string; detail: string; role?: string }[] = [
    { id: EXPERT_INPUT, name: '输入', detail: task || '填写任务或连接上游' },
    ...experts.map(expert => ({
      id: expert.id, name: expert.name, detail: descriptions[expert.id], role: expert.role || '未填写职责',
    })),
    { id: EXPERT_OUTPUT, name: '输出', detail: output || '最终结果交给下游节点' },
  ]
  const names = Object.fromEntries(graphItems.map(item => [item.id, item.name]))
  const nodes: Node[] = graphItems.map(({ id, name, detail, role }, index) => {
    const type = id === EXPERT_INPUT ? 'input' : id === EXPERT_OUTPUT ? 'output' : 'default'
    return {
      id, type, sourcePosition: Position.Right, targetPosition: Position.Left,
      position: dragging?.id === id ? dragging.position : positions[id]
        ?? expertGraphPosition(id, type === 'output' ? experts.length : index - 1),
      selected: active === id,
      className: `expert-graph-node${badges[id] === '已完成' ? ' is-complete' : ''}`,
      ariaLabel: name,
      data: { label: <>
        <div className="expert-graph-label"><span className="expert-icon"><IconImageTool
          tool={type === 'input' ? 'arrowRight' : type === 'output' ? 'flag' : 'robot'} size={16} /></span><strong>{name}</strong></div>
        <small>{detail}{badges[id] && <> · <span>{badges[id]}</span></>}</small>
        {role && <div className="expert-graph-role"><small>职责</small><p>{role}</p></div>}
      </> },
    }
  })
  const edges: Edge[] = links.map(({ source, target }) => ({
    id: `${source}:${target}`, type: 'expert', source, target,
    ariaLabel: `${names[source]} 到 ${names[target]}的连线`,
    domAttributes: { onKeyDownCapture: event => {
      if (!busy && (event.key === 'Delete' || event.key === 'Backspace')) {
        event.preventDefault()
        onLinks(links.filter(link => link.source !== source || link.target !== target))
      }
    } },
  }))

  const finishConnection: OnConnectEnd = (event, connection) => {
    if (busy || connection.isValid || connection.toHandle || connection.fromHandle?.type !== 'source') return
    const source = connection.fromNode?.id
    const pointer = 'changedTouches' in event ? event.changedTouches[0] : event
    if (!source || !pointer || !root.current) return
    const { clientX, clientY } = pointer
    const pane = document.elementFromPoint(clientX, clientY)?.closest('.react-flow__pane')
    if (!pane || !root.current.contains(pane)) return
    const point = screenToFlowPosition({ x: clientX, y: clientY })
    onInsert(source, { x: Math.round(point.x - 120), y: Math.round(point.y - 71) })
  }

  return <>
    <div className="expert-graph-toolbar">
      <span>拖动卡片排版 · 从右侧端点拖线连接，松开空白处添加专家 · 拖动空白处平移</span>
      <div className="expert-graph-controls">
        <button type="button" aria-label="缩小" disabled={zoom <= 0.25}
          onClick={() => void zoomTo(Math.max(0.25, zoom - 0.15))}>−</button>
        <output aria-label="当前缩放">{Math.round(zoom * 100)}%</output>
        <button type="button" aria-label="放大" disabled={zoom >= 2}
          onClick={() => void zoomTo(Math.min(2, zoom + 0.15))}>+</button>
        <button type="button" aria-label="恢复 100%" onClick={() => void setViewport({ x: 0, y: 0, zoom: 1 })}>100%</button>
        {history}
      </div>
    </div>
    <div className="expert-workspace">
      <div className="expert-graph" ref={root} aria-label="专家工作流">
        <ReactFlow nodes={nodes} edges={edges} edgeTypes={edgeTypes}
          minZoom={0.25} maxZoom={2} nodesDraggable={!busy} nodesConnectable={!busy} edgesReconnectable={false}
          deleteKeyCode={null} selectionKeyCode={null} multiSelectionKeyCode={null}
          noPanClassName="expert-nopan" noWheelClassName="expert-nowheel"
          zoomOnDoubleClick={false}
          onNodeClick={(_, node) => onSelect(node.id)}
          onNodesChange={changes => {
            for (const change of changes) {
              if (change.type === 'select' && change.selected) onSelect(change.id)
              if (busy || change.type !== 'position' || !change.position) continue
              if (change.dragging) setDragging({ id: change.id, position: change.position })
              else {
                onMove(change.id, change.position)
                setDragging(undefined)
              }
            }
          }}
          onEdgeClick={(_, edge) => { if (!busy) onLinks(links.filter(link => link.source !== edge.source || link.target !== edge.target)) }}
          isValidConnection={({ source, target }) => source !== EXPERT_OUTPUT && target !== EXPERT_INPUT && !createsCycle(links, source, target)}
          onConnect={({ source, target }) => onLinks([...links.filter(link => link.source !== source && link.target !== target), { source, target }])}
          onConnectEnd={finishConnection}
          proOptions={{ hideAttribution: true }}>
          <Background variant={BackgroundVariant.Lines} gap={28} color="var(--expert-grid-line)" />
        </ReactFlow>
      </div>
      {inspector}
    </div>
  </>
}

export function CanvasExpertGraph(props: ExpertGraphProps) {
  return <ReactFlowProvider><ExpertGraphSurface {...props} /></ReactFlowProvider>
}
