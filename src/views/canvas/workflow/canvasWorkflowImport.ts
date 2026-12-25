import type { Edge, Node } from '@xyflow/react'
import { api } from '../../../api'
import { readCanvasGraph, type CanvasGraph } from '../graph/canvasGraph'
import { canvasPorts, canvasPortMatches, fileName } from '../graph/canvasNodePorts'

type Fields = Record<string, unknown>
const fields = (value: unknown): Fields =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Fields : {}
const str = (value: unknown) => typeof value === 'string' ? value : ''
const id = (value: unknown) => typeof value === 'number' ? String(value) : str(value)
const strings = (value: unknown) => Array.isArray(value) ? value.filter((s): s is string => typeof s === 'string') : []
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : []
const ratioNames = new Map(Object.entries({
  square: '1:1', source: 'match_input', wide: '16:9', story: '9:16', portrait43: '3:4',
  landscape43: '4:3', portrait: '2:3', landscape: '3:2', ultratall: '9:21', ultrawide: '21:9',
}))
const specialistKinds = new Map(Object.entries({
  'smart-compare': 'compare_slider', 'smart-loop': 'batch_loop', 'smart-camera': 'camera_control',
  'smart-product-fidelity': 'product_guard', 'smart-color': 'color_restore', 'smart-table': 'multi_table',
  'smart-timeline': 'video_timeline', 'smart-product-retouch': 'product_retouch', 'smart-video': 'video',
  'smart-local-fusion': 'local_fusion', oneClickReplica: 'one_click_clone', 'smart-reverse': 'reverse_prompt',
  'smart-render': 'ai_render', 'smart-comfy-workflow': 'comfy_flow',
}))

function classicNode(raw: unknown): Node {
  const n = fields(raw)
  const type = str(n.type)
  const title = str(n.title)
  const position = { x: Number(n.x ?? fields(n.position).x), y: Number(n.y ?? fields(n.position).y) }
  const node = { id: id(n.id), position }
  const draft = str(n.promptDraftText) || str(n.prompt)
  const data: Fields = { title }
  switch (type) {
    case 'smart-upload':
    case 'smart-group':
      return { ...node, type: 'uploadNode', data: { ...data, path: '', label: title } }
    case 'smart-prompt':
      return { ...node, type: 'promptNode', data: {
        ...data, text: str(n.text), request: str(n.llmInstruction), systemPrompt: str(n.llmSystemPrompt),
      } }
    case 'smart-agent':
      return { ...node, type: 'chatNode', data: {
        ...data, userPrompt: str(n.userPrompt), systemPrompt: str(n.systemPrompt),
        outputText: str(n.outputText), downstreamMode: 'text_and_image',
      } }
    case 'smart-paint':
    case 'smart-image':
    case 'generator': {
      const settings = type === 'generator' ? n : fields(n.runSettings)
      const ratio = str(settings.ratio)
      const resolution = str(settings.resolution)
      return { ...node, type: 'paintNode', data: {
        ...data, extraPrompt: draft, n: Math.min(8, Math.max(1, Math.trunc(Number(settings.count)) || 1)),
        paintRatio: ratioNames.get(ratio) ?? (ratio || undefined),
        paintResolution: /^\dk$/i.test(resolution) ? resolution.toUpperCase() : resolution || undefined,
        paintCustomWidth: settings.customWidth, paintCustomHeight: settings.customHeight,
        paintRatioW: settings.customRatioWidth, paintRatioH: settings.customRatioHeight,
      } }
    }
    default: {
      const kind = specialistKinds.get(type)
      if (!kind) return { ...node, type: 'archivedNode', data: {
        title: title || type, originalType: type, note: str(n.text) || draft || str(n.note),
      } }
      if (kind === 'batch_loop') {
        data.title = title || '批量执行'
        const prompts = strings(n.variablePrompts)
        data.batchLoop = {
          swapImages: n.imageInput === true, imagesPerRun: n.imageBatchSize,
          startImage: n.loopStart, repetitions: n.count, prompts: prompts.length ? prompts : [str(n.variablePrompt)],
        }
      }
      if (kind === 'multi_table') data.table = { columns: strings(n.columns), rows: list(n.rows).map(strings) }
      if (kind === 'camera_control') data.camera = { pitch: n.pitch, yaw: n.yaw, distance: n.distance, roll: n.roll, fov: n.fov }
      if (kind === 'video_timeline') data.timelineSubtitle = str(n.timelineCaption)
      if (kind === 'compare_slider') data.compareValue = n.comparePosition
      return { ...node, type: 'specialistNode', data: { ...data, kind, request: draft } }
    }
  }
}

function classicEdges(nodes: Node[], connections: unknown[]): Edge[] {
  const byId = new Map(nodes.map(node => [node.id, node]))
  const imageInputs = new Map<string, number>()
  return connections.map((value, index) => {
    const link = fields(value)
    const source = byId.get(id(link.from ?? link.source))
    const target = byId.get(id(link.to ?? link.target))
    if (!source || !target) throw new Error('工作流连线找不到对应节点，请重新导出完整工作流。')
    const { outputs } = canvasPorts(source)
    const { inputs } = canvasPorts(target)
    // Empty upload cards can be filled in after importing a template.
    if (!outputs.length && source.type === 'uploadNode') {
      source.data.workflowImageOutput = true
      outputs.push('image')
    }
    const sourceHandle = outputs.find(out => inputs.some(input => canvasPortMatches(out, input)))
    const matches = inputs.filter(input => canvasPortMatches(sourceHandle, input))
    const edge = { id: id(link.id) || 'import-' + index, source: source.id, target: target.id }
    if (!sourceHandle || !matches.length) {
      source.data.hasArchivedOutput = target.data.hasArchivedInput = true
      return { ...edge, sourceHandle: 'archive', targetHandle: 'archive' }
    }
    const slot = imageInputs.get(target.id) ?? 0
    if (sourceHandle === 'image') imageInputs.set(target.id, slot + 1)
    return { ...edge, sourceHandle, targetHandle: matches[Math.min(slot, matches.length - 1)] }
  })
}

function mediaRef(value: unknown) {
  const item = fields(value)
  const ref = str(value) || str(item.path) || str(item.url) || str(item.src)
  return ref.replace(/^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?(?=\/(?:api\/storage-files|assets)\/)/i, '')
}

function mediaLookup(images: Record<string, string>, local: Record<string, string>) {
  const byName = new Map<string, string | undefined>()
  for (const path of Object.keys(images)) {
    const name = fileName(path)
    byName.set(name, byName.has(name) ? undefined : images[path])
  }
  const saved = new Map<string, string>()
  return async (value: unknown) => {
    const item = fields(value)
    const ref = mediaRef(value)
    let key = ref.replace(/\\/g, '/').replace(/^\.?\//, '').split(/[?#]/)[0]
    try { key = decodeURIComponent(key) } catch { /* Literal % in a file name. */ }
    const name = str(item.name) || (ref.startsWith('data:') ? '图片' : fileName(key)) || '图片'
    const data = ref.startsWith('data:image/') ? ref :
      (Object.hasOwn(images, key) ? images[key] : byName.get(fileName(key)) ?? byName.get(fileName(name)))
    if (data) {
      let path = saved.get(data)
      if (!path) {
        path = await api.saveCanvasClipboardImage(data)
        saved.set(data, path)
      }
      return { name, path, previewPath: path }
    }
    if (Object.hasOwn(local, ref)) return { name, path: local[ref], previewPath: local[ref] }
    if (/^[A-Za-z]:[\\/]/.test(ref)) return { name, path: ref, previewPath: ref }
    return { name, missing: true }
  }
}

export async function parseCanvasWorkflow(text: string, images: Record<string, string> = {}, project = false) {
  let root: Fields
  try {
    root = fields(JSON.parse(text.replace(/^\uFEFF/, '')))
  } catch {
    throw new Error('无法解析工作流，请选择完整的 JSON 或 ZIP 文件。')
  }
  const raw = [root, root.workflow, root.graph, root.canvas, root.data, fields(root.workflow).graph]
    .map(fields).find(item => Array.isArray(item.nodes))
  if (!raw) throw new Error('请选择小美画布导出的工作流。')
  const records = list(raw.nodes)
  if (!records.length && !project) throw new Error('此文件没有可插入的节点。')
  const title = (str(root.title) || str(root.name) || str(raw.title) || str(raw.name)).trim()
  const classic = project || records.some(item => str(fields(item).type).startsWith('smart-') || fields(item).type === 'oneClickReplica') ||
    (Array.isArray(raw.connections) && records.every(item => 'x' in fields(item) && 'y' in fields(item)))
  const local: Record<string, string> = {}
  const resolve = project ? (item: unknown) => {
    const path = str(fields(item).path)
    const name = str(fields(item).name) || fileName(path) || '未命名素材'
    return path ? { name, path, previewPath: path } : { name, missing: true }
  } : mediaLookup(images, local)
  let graph: CanvasGraph
  let missing = 0
  const missingNames = new Set<string>()
  if (classic) {
    const links = raw.connections ?? raw.edges ?? []
    if (!Array.isArray(links)) throw new Error('工作流连线格式有误。')
    if (!raw.connections && !links.length && records.some(item => list(fields(item).inputNodeIds).length)) {
      throw new Error('此副本缺少连线信息，请重新导入 1.0 导出的原文件。')
    }
    const nodes = records.map(classicNode)
    // Some older saves have null coordinates. Place these cards beside the intact layout.
    let right = 0
    for (const { position } of nodes) if (Number.isFinite(position.x)) right = Math.max(right, position.x)
    for (const node of nodes) {
      if (!Number.isFinite(node.position.x) || !Number.isFinite(node.position.y)) {
        right += 500
        node.position = { x: right, y: 0 }
      }
    }
    // Validate the complete graph before persisting any bundled images.
    graph = readCanvasGraph(JSON.stringify({ nodes, edges: project ? [] : classicEdges(nodes, links) }))
    if (!project) {
      const refs = records.flatMap(item => [...list(fields(item).images), ...list(fields(item).manualInputRefs)])
        .map(mediaRef).filter(ref => ref.startsWith('/api/storage-files/') || ref.startsWith('/assets/'))
      if (refs.length) Object.assign(local, await api.resolveWorkflowMedia([...new Set(refs)]))
    }
    for (const [index, node] of graph.nodes.entries()) {
      const n = fields(records[index])
      const media = []
      for (const item of list(n.images)) media.push(await resolve(item))
      if (project) for (const item of media) if (item.missing) missingNames.add(item.name)
      missing += media.filter(item => item.missing).length
      const items = media.flatMap(item => item.path ? [{ path: item.path, label: item.name }] : [])
      if (node.type === 'uploadNode' && items.length) {
        Object.assign(node.data, items[0], { uploadImages: items })
        if (project && media.some(item => item.missing)) node.data.importedMedia = media
      } else if (media.length) node.data.importedMedia = media
      if (node.type === 'paintNode' || node.type === 'promptNode') {
        const paths = []
        for (const ref of list(n.manualInputRefs)) {
          const item = await resolve(ref)
          if (item.path) paths.push(item.path)
          else {
            missing++
            if (project) missingNames.add(item.name)
          }
        }
        if (paths.length) node.data.referencePaths = paths
      }
    }
    // Infer video/audio ports only after resolving the media on disk.
    graph = readCanvasGraph(JSON.stringify({ nodes: graph.nodes, edges: classicEdges(graph.nodes, links) }))
  } else {
    if (list(raw.connections).length || list(raw.links).length) throw new Error('无法识别此工作流的连线格式。')
    graph = readCanvasGraph(JSON.stringify({ nodes: records, edges: raw.edges ?? [] }))
    if (Object.keys(images).length) {
      for (const { data } of graph.nodes) {
        for (const key of ['path', 'resultPath']) {
          if (data[key]) data[key] = (await resolve(data[key])).path ?? data[key]
        }
        for (const item of list(data.uploadImages).map(fields)) {
          if (item.path) item.path = (await resolve(item.path)).path ?? item.path
        }
        if (Array.isArray(data.referencePaths)) {
          const paths = []
          for (const path of strings(data.referencePaths)) paths.push((await resolve(path)).path ?? path)
          data.referencePaths = paths
        }
      }
    }
  }
  const archived = graph.nodes.filter(n => n.type === 'archivedNode').length
  const readonly = graph.edges.filter(e => e.sourceHandle === 'archive').length
  if (!classic) {
    for (const { data } of graph.nodes) missing += list(data.importedMedia).filter(item => fields(item).missing).length
  }
  const notice = [missing && missing + ' 个素材需重新添加', archived && archived + ' 个节点仅供查看',
    readonly && readonly + ' 条连线仅供查看'].filter(Boolean).join('，')
  return { graph, title, notice, missing, missingNames: [...missingNames] }
}

export async function importCanvasWorkflow(file: File) {
  if (/\.zip$/i.test(file.name)) {
    if (file.size > 128 * 1024 * 1024) throw new Error('请选择 128 MB 以内的工作流 ZIP。')
    const bundle = await api.readCanvasWorkflowZip(await file.arrayBuffer())
    return parseCanvasWorkflow(bundle.json, bundle.images)
  }
  return parseCanvasWorkflow(await file.text())
}
