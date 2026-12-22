import { addEdge, type Node, type XYPosition } from '@xyflow/react'
import type { Provider } from '../types'
import { canvasChatOptions, canvasImageOptions } from '../providerCapabilities'
import { newCanvasPaintDefaults } from './canvasPaintParams'
import { canConnectCanvasNodes, type CanvasGraph } from './canvasGraph'
import { canvasPortMatches, canvasPorts } from './canvasNodePorts'

export interface CanvasRequest {
  requestId: string
  expires: number
  name: string
  args: { canvasId: string; selectedOnly?: boolean; kind?: string; text?: string; x?: number; y?: number;
    source?: string; target?: string; nodeId?: string }
}
interface Context {
  id: string
  title: string
  graph: CanvasGraph
  providers: Provider[]
  status: (task: string) => string | undefined
  place: () => XYPosition
  commit: (graph: CanvasGraph) => void
  confirm: (node: Node) => void
}

function field(node: Node) {
  switch (node.type) {
    case 'promptNode': return 'text'
    case 'chatNode': return 'userPrompt'
    case 'paintNode': case 'generatorNode': return node.data.comfyOutcome ? undefined : 'extraPrompt'
  }
}

export function handleCanvasRequest({ name, args, expires }: CanvasRequest, ctx: Context) {
  if (args.canvasId !== ctx.id || expires < Date.now()) throw Error('画布不匹配或请求已过期')
  const { nodes, edges } = ctx.graph
  const lookup = (id?: string) => {
    const node = nodes.find(n => n.id === id)
    if (!node) throw Error('找不到节点')
    return node
  }
  const describe = (node: Node) => {
    const key = field(node)
    const { title, label, lastTaskId, running, outputText } = node.data
    return { id: node.id, type: node.type, title: String(title ?? label ?? '').slice(0,200),
      position: node.position, parentId: node.parentId, selected: !!node.selected,
      text: key ? String(node.data[key] ?? '').slice(0,16000) : undefined,
      output: typeof outputText === 'string' ? outputText.slice(0,8000) : undefined,
      status: running ? 'running' : typeof lastTaskId === 'string' ? ctx.status(lastTaskId) : undefined,
      ...canvasPorts(node) }
  }
  if (name === 'get_canvas') {
    const list = nodes.filter(n => !args.selectedOnly || n.selected)
    const ids = new Set(list.map(n => n.id))
    return { canvasId: ctx.id, title: ctx.title, nodes: list.map(describe),
      edges: edges.filter(e => ids.has(e.source) || ids.has(e.target))
        .map(({ source, target, sourceHandle, targetHandle }) => ({ source, target, sourceHandle, targetHandle })) }
  }
  if (name === 'connect_nodes') {
    const source = lookup(args.source), target = lookup(args.target)
    for (const sourceHandle of canvasPorts(source).outputs) {
      for (const targetHandle of canvasPorts(target).inputs) {
        const link = { source: source.id, target: target.id, sourceHandle, targetHandle }
        if (!canvasPortMatches(sourceHandle, targetHandle) || !canConnectCanvasNodes(link, edges)) continue
        const next = addEdge({ ...link, type: 'removable' }, edges)
        if (next.length === edges.length) throw Error('连线已存在')
        ctx.commit({ nodes, edges: next })
        return link
      }
    }
    throw Error('端口不兼容或连线会形成循环')
  }
  const { x, y, text } = args
  if (text !== undefined && (typeof text !== 'string' || text.length > 16000)) throw Error('文字过长或格式不正确')
  if ([x,y].some(v => v !== undefined && (!Number.isFinite(v) || Math.abs(v) > 1000000))) throw Error('坐标无效')
  if (name === 'create_node') {
    const center = ctx.place()
    const base = { id: crypto.randomUUID(), position: { x: x ?? center.x, y: y ?? center.y }, selected: true }
    let node: Node
    switch (args.kind) {
      case 'prompt': node = { ...base, type: 'promptNode', data: { text } }; break
      case 'chat': {
        const { providerId, model } = canvasChatOptions(ctx.providers).selection
        node = { ...base, type: 'chatNode', data: { title: '智能对话', userPrompt: text, systemPrompt: '',
          outputText: '', downstreamMode: 'text_and_image', providerId: providerId ?? '', model } }
        break
      }
      case 'paint': node = { ...base, type: 'paintNode', data: { title: '生图', n: 1, extraPrompt: text,
        ...newCanvasPaintDefaults(canvasImageOptions(ctx.providers).providers[0]) } }; break
      default: throw Error('节点类型不支持')
    }
    ctx.commit({ nodes: [...nodes.map(n => n.selected ? { ...n, selected: false } : n), node], edges })
    return describe(node)
  }
  const node = lookup(args.nodeId)
  const key = field(node)
  if (name === 'run_node' && key && key !== 'text') {
    ctx.confirm(node)
    return { status: 'awaiting_user_confirmation' }
  }
  if (name !== 'update_node' || (!key && text !== undefined) ||
      (x === undefined && y === undefined && text === undefined)) throw Error('操作或节点类型不支持')
  const updated = { ...node, position: { x: x ?? node.position.x, y: y ?? node.position.y },
    data: key && text !== undefined ? { ...node.data, [key]: text } : node.data }
  ctx.commit({ nodes: nodes.map(n => n === node ? updated : n), edges })
  return describe(updated)
}
