import { addEdge, type Node, type XYPosition } from '@xyflow/react'
import type { Provider } from '../types'
import { canvasChatOptions, canvasImageOptions } from '../providerCapabilities'
import { buildPaintParamPatch, newCanvasPaintDefaults, paintCapabilities, pickDefaultImageModel, resolvePaintParams } from './canvasPaintParams'
import { canConnectCanvasNodes, type CanvasGraph, type ScreenInputEdge } from './canvasGraph'
import { canvasImageSlots, canvasPortMatches, canvasPorts } from './canvasNodePorts'

export interface CanvasRequest {
  requestId: string
  expires: number
  name: string
  args: { canvasId: string; selectedOnly?: boolean; kind?: string; aspectRatio?: string; text?: string; x?: number; y?: number;
    nodeIds?: string[]; imageIndices?: number[]; source?: string; target?: string; nodeId?: string }
}
export type RequestNodeRun = (nodes: Node[]) => 'awaiting_user_confirmation' | 'dispatched'

interface Context {
  id: string
  title: string
  catalog: readonly { kind: string; title: string; subtitle: string; engineType: string }[]
  graph: CanvasGraph
  images: (node: Node) => string[]
  providers: Provider[]
  status: (task: string) => string | undefined
  place: () => XYPosition
  commit: (graph: CanvasGraph) => void
  confirm: RequestNodeRun
}

function field(node: Node) {
  switch (node.type) {
    case 'promptNode': return 'text'
    case 'chatNode': return 'userPrompt'
    case 'paintNode': case 'generatorNode': return node.data.comfyOutcome ? undefined : 'extraPrompt'
  }
}

function applyOutputRatio(node: Node, providers: Provider[], requested?: string, text?: string) {
  const paint = field(node) === 'extraPrompt'
  // Only infer a square from an explicit opening format, never from a product's dimensions.
  const square = paint && /^\s*(?:生成|制作|输出)?\s*(?:一张|1张)?\s*1\s*[:：]\s*1\s*(?:正方形|方形|方图)/u.test(text ?? '')
  if (requested === undefined && !square) return node
  const data = node.data
  if (!paint || data.smartEdit || data.canvasExpansion || data.doubaoImage) throw Error('仅普通生图节点支持设置成图比例')
  const options = canvasImageOptions(providers).providers
  const provider = options.find(p => p.id === data.providerId) ?? options[0]
  const model = pickDefaultImageModel(provider, typeof data.model === 'string' ? data.model : undefined)
  const key = requested === undefined ? '1:1' : requested.replace('：', ':').replace(/\s/g, '')
  const ratio = paintCapabilities(provider, model).ratios.find(item => item.key === key)?.key
  if (!ratio || ratio === 'match_input' || ratio === 'custom') throw Error('当前模型不支持该成图比例')
  const current = resolvePaintParams(data, provider, model)
  const edge = Math.max(current.customWidth, current.customHeight)
  const resolution = current.resolution === 'custom'
    ? edge >= 2800 ? '4K' : edge >= 1700 ? '2K' : '1K'
    : current.resolution
  return { ...node, data: { ...data, ...buildPaintParamPatch({ ratio, resolution }, current) } }
}

export function handleCanvasRequest({ name, args, expires }: CanvasRequest, ctx: Context) {
  if (args.canvasId !== ctx.id || expires < Date.now()) throw Error('画布不匹配或请求已过期')
  const { nodes, edges } = ctx.graph
  const lookup = (id?: string) => {
    const node = nodes.find(n => n.id === id)
    if (!node) throw Error('找不到节点')
    return node
  }
  const gallery = (node: Node) => ['uploadNode', 'assetNode', 'group'].includes(node.type ?? '') ? ctx.images(node) : []
  const statusOf = (node: Node) => {
    const { running, lastTaskId, paintSubmissionError } = node.data
    if (running) return 'running'
    if (paintSubmissionError) return 'submission_failed'
    return typeof lastTaskId === 'string' ? ctx.status(lastTaskId) : undefined
  }
  const batchable = (node: Node) => field(node) === 'extraPrompt' &&
    !node.data.smartEdit && !node.data.canvasExpansion && !node.data.doubaoImage
  const describe = (node: Node) => {
    const key = field(node)
    const { title, label, outputText } = node.data
    const ports = canvasPorts(node)
    const kind = typeof node.data.kind === 'string' ? node.data.kind : undefined
    const slots = canvasImageSlots(ports.inputs.includes('image:gift') ? 'batch_gen_sku' : kind)
    return { kind, inputRoles: slots.length ? Object.fromEntries(slots.filter(([id]) => ports.inputs.includes(id))) : undefined,
      canEditText: !!key, canRun: !!key && key !== 'text', canBatchRun: batchable(node),
      id: node.id, type: node.type, title: String(title ?? label ?? '').slice(0,200),
      imageCount: gallery(node).length || undefined,
      position: node.position, parentId: node.parentId, selected: !!node.selected,
      text: key ? String(node.data[key] ?? '').slice(0,16000) : undefined,
      ...(key === 'extraPrompt' && { aspectRatio: node.data.paintRatio ?? node.data.ratioLabel, size: node.data.size }),
      output: typeof outputText === 'string' ? outputText.slice(0,8000) : undefined,
      status: statusOf(node), ...ports }
  }
  if (name === 'get_canvas') {
    const list = nodes.filter(n => !args.selectedOnly || n.selected)
    const ids = new Set(list.map(n => n.id))
    return { canvasId: ctx.id, title: ctx.title,
      catalog: ctx.catalog.map(({ kind, title, subtitle, engineType }) => ({
        kind, title, purpose: subtitle, type: engineType,
        createAs: engineType === 'promptNode' ? 'prompt' : engineType === 'chatNode' ? 'chat' : engineType === 'paintNode' ? 'paint' : undefined,
      })),
      capabilities: { create: ['prompt', 'chat', 'paint'], move: true, connect: '自动匹配兼容端口',
        imageIndices: '合集或分组到普通生图，按来源从1编号，一次传齐，省略接整组',
        run_nodes: '仅独立普通生图，首次整批确认。下游运行会自动执行缺失或过期的上游。' },
      nodes: list.map(describe),
      edges: edges.filter(e => ids.has(e.source) || ids.has(e.target))
        .map(({ source, target, sourceHandle, targetHandle, screenInputPath }: ScreenInputEdge) => ({
          source, target, sourceHandle, targetHandle,
          imageIndex: screenInputPath ? gallery(lookup(source)).indexOf(screenInputPath) + 1 || null : undefined,
        })) }
  }
  if (name === 'connect_nodes') {
    const source = lookup(args.source), target = lookup(args.target)
    const indices = args.imageIndices
    if (indices !== undefined) {
      const paths = gallery(source)
      const link = { source: source.id, target: target.id, sourceHandle: 'image', targetHandle: 'paint-input' }
      if (!paths.length || target.type !== 'paintNode' || target.data.comfyOutcome || !canConnectCanvasNodes(link, edges))
        throw Error('仅支持图片合集或分组连接到普通生图节点')
      if (!Array.isArray(indices) || !indices.length || indices.some(i => !Number.isSafeInteger(i) || i < 1 || i > paths.length)
          || new Set(indices.map(i => paths[i - 1])).size !== indices.length) throw Error('图片编号越界或重复')
      const selected: ScreenInputEdge[] = indices.map(i => ({
        ...link, id: crypto.randomUUID(), type: 'removable', screenInputPath: paths[i - 1],
      }))
      const keep = edges.filter(e => e.source !== source.id || e.target !== target.id || e.targetHandle === 'archive')
      ctx.commit({ nodes, edges: [...keep, ...selected] })
      return { ...link, imageIndices: indices }
    }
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
    node = applyOutputRatio(node, ctx.providers, args.aspectRatio, text)
    ctx.commit({ nodes: [...nodes.map(n => n.selected ? { ...n, selected: false } : n), node], edges })
    return describe(node)
  }
  if (name === 'run_nodes') {
    const ids = args.nodeIds
    if (!Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length) throw Error('请选择不重复的生图节点')
    const batch = ids.map(lookup)
    if (!batch.every(batchable)) throw Error('批量运行只支持普通生图节点')
    if (batch.some(n => ['queued', 'running'].includes(statusOf(n) ?? ''))) throw Error('包含排队或运行中的节点，请核对后再提交')
    const targets = new Set(ids)
    const visited = new Set<string>()
    const upstream = [...ids]
    while (upstream.length) {
      const target = upstream.pop()
      for (const edge of edges) {
        if (edge.target !== target || visited.has(edge.source)) continue
        if (targets.has(edge.source)) throw Error('存在上下游依赖，请只运行下游节点')
        visited.add(edge.source)
        upstream.push(edge.source)
      }
    }
    return { status: ctx.confirm(batch), nodeIds: ids }
  }
  const node = lookup(args.nodeId)
  const key = field(node)
  if (name === 'run_node' && key && key !== 'text') {
    return { status: ctx.confirm([node]) }
  }
  if (name !== 'update_node' || (!key && text !== undefined) ||
      (x === undefined && y === undefined && text === undefined && args.aspectRatio === undefined)) throw Error('操作或节点类型不支持')
  const updated = applyOutputRatio({ ...node, position: { x: x ?? node.position.x, y: y ?? node.position.y },
    data: key && text !== undefined ? { ...node.data, [key]: text } : node.data }, ctx.providers, args.aspectRatio, text)
  ctx.commit({ nodes: nodes.map(n => n === node ? updated : n), edges })
  return describe(updated)
}
