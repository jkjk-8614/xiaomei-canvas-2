import { useRef, useCallback, useEffect, type RefObject, type Dispatch, type SetStateAction } from 'react'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import { type Node, type XYPosition } from '@xyflow/react'
import { api } from '../../../api'
import { protectImports } from '../media/protectImports'
import { findNonOverlappingPosition } from '../canvasNavHelpers'
import { type CanvasLibraryActions } from '../media/CanvasAssetLibrary'
import { canvasFileKind, canvasFilePattern, canvasPorts, canvasUploadImages, canvasUploadItems, fileName } from '../graph/canvasNodePorts'
import { canvasGroupGrid, canvasNodePosition, canvasResultPositionBeside, prepareMemberForImageGroup } from '../graph/canvasGraph'
import { replaceUploadData, pruneUploadEdges, canvasAcceptsGlobalInput } from '../graph/nodeInputs'
import { STITCH_RESULT_GAP, IMPORTED_IMAGE_EDGE } from '../media/uploadGeometry'
import { EMPTY_GROUP_SIZE } from '../graph/canvasDefaults'
import { type useCanvasResults } from './useCanvasResults'
import { type StageBindings } from './stageTypes'

type Options = Pick<StageBindings,
  'recordEdit' | 'setNodes' | 'graphRef' | 'setEdges' | 'pushToast' | 'stageRef' | 'reactFlow'
> & Pick<ReturnType<typeof useCanvasResults>, 'imagePathsByNodeRef'> & {
  nodePlacement: RefObject<Map<string, XYPosition>>
  resolveAutoAvoid: (desired: XYPosition, size: { width: number; height: number; }, existingNodes: Node[], excludeId?: string) => XYPosition
  setGroupCutout: Dispatch<SetStateAction<{ total: number; processed?: number; single?: boolean; startedAt: number; } | undefined>>
  favoritesRef: RefObject<HTMLElement | null>
  favoritesActions: RefObject<CanvasLibraryActions | null>
  setPicker: StageBindings['setPicker']
}

export function useCanvasUploads({
  nodePlacement, recordEdit, setNodes, imagePathsByNodeRef, resolveAutoAvoid, graphRef, setEdges,
  setGroupCutout, pushToast, stageRef, favoritesRef, favoritesActions, reactFlow,
  setPicker,
}: Options) {

  const groupCutoutRunning = useRef(false)
  const addCanvasFiles = useCallback((paths: string[], position: XYPosition, {
    replaceId, groupId, labels, groupUploads, center, firstId, alignedSize,
  }: {
    replaceId?: string
    groupId?: string
    labels?: string[]
    groupUploads?: boolean
    center?: boolean
    firstId?: string
    alignedSize?: { width: number; height: number }
  } = {}) => {
    if (!paths.length) return
    const picked = paths.map((path, i) => ({ path, label: labels?.[i] || fileName(path) }))
    const files = groupUploads ? [...new Map(picked.map(item => [item.path, item])).values()] : picked
    const galleryId = groupUploads && files.length > 1 ? crypto.randomUUID() : undefined
    if (galleryId && center) nodePlacement.current.set(galleryId, position)
    recordEdit()
    setNodes((current) => {
      const group = groupId ? current.find(node => node.id === groupId && node.type === 'group' && !node.data.collapsed) : undefined
      if (group) {
        const members = current.filter(node => node.parentId === group.id)
        const children = files.map((data): Node => ({
          id: crypto.randomUUID(), type: 'uploadNode', parentId: group.id, position: { x: 0, y: 0 }, data,
        }))
        const nextMembers = [...members, ...children]
        const { positions, size, imageGroup } = canvasGroupGrid(nextMembers, imagePathsByNodeRef.current, group)
        return [...current.map(node => {
          if (node.id === group.id) {
            return { ...node, selected: true, width: undefined, height: undefined, style: { ...node.style, ...size } }
          }
          const nextPos = positions.get(node.id)
          if (nextPos) {
            const normalized = imageGroup ? prepareMemberForImageGroup(node) : node
            return { ...normalized, selected: false, position: nextPos }
          }
          return { ...node, selected: false }
        }), ...children.map(node => ({ ...node, position: positions.get(node.id) ?? node.position }))]
      }
      const target = current.find(node => node.id === replaceId)
      const previous = target && groupUploads ? canvasUploadItems(target.data) : []
      const previousPaths = new Set(previous.map(item => item.path))
      const added = files.filter(item => !previousPaths.has(item.path))
      if (!added.length) return current
      const items = [...previous, ...added]
      const galleryData = groupUploads && items.length > 1 ? { ...items[0], uploadImages: items } : undefined
      const replacements = current.map((node) => {
        if (node.id !== target?.id) return { ...node, selected: false }
        if (galleryData) return { ...node, selected: true,
          width: previous.length > 1 ? node.width : undefined,
          height: previous.length > 1 ? node.height : undefined,
          data: { ...node.data, ...galleryData },
        }
        return {
          ...node, selected: true, data: replaceUploadData(node, paths[0], labels?.[0]),
          ...(canvasFileKind(paths[0]) !== canvasFileKind(String(node.data.path ?? '')) && { width: undefined, height: undefined }),
        }
      })
      if (galleryId && galleryData && !target) {
        const galleryPos = resolveAutoAvoid(position, { width: 320, height: 260 }, replacements)
        return [...replacements, {
          id: galleryId, type: 'uploadNode', position: galleryPos, data: { ...galleryData, uploadSelection: [] }, selected: true,
        }]
      }
      const offset = galleryData ? files.length : target ? 1 : 0
      const acc = [...replacements]
      for (const [index, data] of files.slice(offset).entries()) {
        const desired = { x: position.x + (index + offset) * 34, y: position.y + (index + offset) * 30 }
        const placed = alignedSize
          ? findNonOverlappingPosition(desired, alignedSize, acc, { rightOnly: true, gap: STITCH_RESULT_GAP })
          : resolveAutoAvoid(desired, { width: 300, height: 260 }, acc)
        acc.push({
          id: index===0 && firstId ? firstId : crypto.randomUUID(),
          type: 'uploadNode',
          position: placed,
          ...alignedSize,
          data,
          selected: true,
        })
      }
      return acc
    })
    const previous = replaceId && graphRef.current.nodes.find(node => node.id === replaceId)
    if (previous && (!groupUploads || !previous.data.path)) {
      const data = replaceUploadData(previous, paths[0], labels?.[0])
      if (groupUploads && files.length > 1) data.uploadImages = files
      const ports = canvasPorts({ type: previous.type, data })
      setEdges(current => pruneUploadEdges(current, previous.id, ports))
    }
  }, [nodePlacement, graphRef, imagePathsByNodeRef, recordEdit, resolveAutoAvoid, setNodes, setEdges])

  const appendCanvasUploads = useCallback((id: string, paths: string[]) => {
    const { nodes } = graphRef.current
    const target = nodes.find(node => node.id === id)
    if (target) addCanvasFiles(paths, canvasNodePosition(target, nodes), { replaceId: id, groupUploads: true })
  }, [graphRef, addCanvasFiles])

  const importGroupImages = useCallback(async (id: string) => {
    const paths = await protectImports(await api.pickImageFiles(true))
    const group = graphRef.current.nodes.find(node => node.id === id && node.type === 'group')
    if (group && paths.length) addCanvasFiles(paths, group.position, { groupId: group.id })
  }, [graphRef, addCanvasFiles])

  const removeGroupBackground = useCallback(async (id: string, paths: string[], single = false) => {
    if (groupCutoutRunning.current || !paths.length) return
    groupCutoutRunning.current = true
    const progress = { total: paths.length, single, startedAt: Date.now() }
    setGroupCutout(progress)
    const results: string[] = []
    const errors: string[] = []
    try {
      await api.prepareCanvasBackground()
      setGroupCutout({ ...progress, processed: 0 })
      for (const [index, path] of paths.entries()) {
        try { results.push(await api.removeCanvasBackground(path)) }
        catch (error) { errors.push(`${fileName(path)}，${String(error)}`) }
        setGroupCutout({ ...progress, processed: index + 1 })
      }
      const current = graphRef.current.nodes
      const group = current.find(node => node.id === id && (single || node.type === 'group' || canvasUploadImages(node.data).length > 1))
      if (group && results.length) {
        const position = single
          ? canvasResultPositionBeside(group, current, { width: IMPORTED_IMAGE_EDGE, height: IMPORTED_IMAGE_EDGE }, 60)
          : canvasNodePosition(group, current)
        const offset = single ? 0 : (group.measured?.width ?? Number(group.style?.width ?? EMPTY_GROUP_SIZE.width)) + 62
        addCanvasFiles(results, { x: position.x + offset, y: position.y })
      }
      if (errors.length) throw new Error(`已输出 ${results.length} 张，${errors.length} 张失败。 ${errors[0]}`)
      if (group) pushToast({ title: single ? '已去除背景' : `已输出 ${results.length} 张透明图片`,
        body: group.type === 'group' ? '结果已添加到分组右侧' : '结果已添加到图片卡右侧', tone: 'success' })
    } finally {
      groupCutoutRunning.current = false
      setGroupCutout(undefined)
    }
  }, [graphRef, groupCutoutRunning, setGroupCutout, addCanvasFiles, pushToast])

  useEffect(() => {
    if (!('__TAURI_INTERNALS__' in window)) return
    const webview = getCurrentWebview()
    let stopped = false
    const listen = webview.onDragDropEvent(async ({ payload }) => {
      if (stopped || payload.type !== 'drop' || !canvasAcceptsGlobalInput(stageRef.current)) return
      const stage = stageRef.current
      const point = { x: payload.position.x / window.devicePixelRatio, y: payload.position.y / window.devicePixelRatio }
      const target = document.elementFromPoint(point.x, point.y)
      if (!stage || !target || !stage.contains(target)) return
      if (favoritesRef.current?.contains(target)) {
        const images = payload.paths.filter((path) => canvasFileKind(path) === 'image')
        if (images.length) void favoritesActions.current?.saveImages(images, target)
        else pushToast({ title: '无法导入图片', body: '请选择 PNG、JPEG、WebP 或 GIF 图片', tone: 'error' })
        return
      }
      const codexPanel = target.closest('.xm-codex-panel')
      if (!target.closest('.react-flow') && !codexPanel) return
      const files = payload.paths.filter((path) => canvasFilePattern.test(path))
      const paths = await protectImports(files).catch(error => {
        pushToast({ title: '未导入素材，图片副本保存失败', body: String(error), tone: 'error' })
        return null
      })
      if (!paths || stopped || stageRef.current !== stage) return
      if (!paths.length) {
        pushToast({ title: '无法导入素材', body: '请选择图片、影音、Office/WPS、PDF 或 XMind 文件', tone: 'error' })
        return
      }
      if (codexPanel) {
        const rect = stage.getBoundingClientRect()
        const panelRect = codexPanel.getBoundingClientRect()
        const leftPanel = panelRect.left - rect.left < rect.right - panelRect.right
        const centerX = leftPanel ? (panelRect.right+rect.right)/2 : (rect.left+panelRect.left)/2
        const dropPosition = reactFlow.screenToFlowPosition({
          x: centerX,
          y: rect.top + rect.height / 2,
        })
        addCanvasFiles(paths, dropPosition, { center:true, groupUploads: paths.length>1 && paths.every(p=>canvasFileKind(p)==='image') })
        setPicker(null)
        return
      }
      const upload = target.closest('.upload-node-card, .canvas-uploaded-image, .canvas-document-card, .canvas-upload-gallery')?.closest<HTMLElement>('.react-flow__node')
      const group = target.closest<HTMLElement>('.react-flow__node-group')
      const imagesOnly = paths.every(path => canvasFileKind(path) === 'image')
      const groupId = !upload && imagesOnly ? group?.dataset.id : undefined
      const replaces = upload && !upload.querySelector('.canvas-upload-gallery') && paths.length === 1
      addCanvasFiles(paths, reactFlow.screenToFlowPosition(point), { replaceId: upload?.dataset.id, groupId, groupUploads: !replaces && !paths.some(p=>canvasFileKind(p)==='video') })
      setPicker(null)
      stage.focus({ preventScroll: true })
    })
    void listen.catch((error) => console.error('Unable to listen for dropped files', error))
    return () => {
      stopped = true
      void listen.then((unlisten) => unlisten(), () => {})
    }
  }, [setPicker, stageRef, favoritesActions, favoritesRef, addCanvasFiles, pushToast, reactFlow])

  return {
    addCanvasFiles, removeGroupBackground, importGroupImages, appendCanvasUploads,
  }
}
