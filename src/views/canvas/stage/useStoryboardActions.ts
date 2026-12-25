import { useCallback } from 'react'
import { addEdge, type Node, type XYPosition } from '@xyflow/react'
import { api } from '../../../api'
import { useWorkbench } from '../../../store'
import { type Task } from '../../../types'
import { COMFY_RESULT_SIZE, type ComfyOutcome } from '../../comfy/comfyTypes'
import { type RenderResultPrompt } from '../graph/CanvasAdvancedNodes'
import { newCanvasPaintDefaults, pickDefaultImageModel } from '../paint/canvasPaintParams'
import { portType } from '../graph/canvasNodePorts'
import { canvasNodePosition } from '../graph/canvasGraph'
import { type PaintNodeData, type StoryboardNodeData } from '../graph/nodeTypes'
import { RENDER_RESULT_WIDTH } from '../graph/canvasDefaults'
import { canvasResultPosition } from '../graph/resultLayout'
import { type StageBindings } from './stageTypes'
import { type useUpstreamInputs } from './useUpstreamInputs'

type Options = Pick<StageBindings,
  'graphRef' | 'imageProviders' | 'patchNodeData' | 'refreshTasks' | 'setEdges' |
  'recordEdit' | 'setNodes' | 'reactFlow' | 'stageRef'
> &
  Pick<ReturnType<typeof useUpstreamInputs>, 'collectUpstreamForNode'>

export function useStoryboardActions({
  graphRef, collectUpstreamForNode, imageProviders, patchNodeData, refreshTasks, setEdges, recordEdit,
  setNodes, reactFlow, stageRef,
}: Options) {

  const runStoryboardScreen = useCallback(
    async (nodeId: string, screenIndex: number) => {
      const target = graphRef.current.nodes.find((n) => n.id === nodeId)
      if (!target) return
      const sbData = target.data as StoryboardNodeData
      const screen = sbData.screens?.[screenIndex]
      if (!screen) return
      const { imagePaths } = collectUpstreamForNode(nodeId)
      const fallbackProvider = imageProviders[0]
      if (!fallbackProvider) {
        useWorkbench.setState({ bannerError: '请先在 API 设置中添加生图平台' })
        return
      }
      try {
        const created = await api.createTask({
          kind: imagePaths.length > 0 ? 'image2image' : 'text2image',
          providerId: fallbackProvider.id,
          model: pickDefaultImageModel(fallbackProvider),
          prompt: `${screen.headline}，${screen.subline}。${screen.prompt}`,
          params: { size: '1024x1024', n: 1 },
          referencePaths: imagePaths,
        })
        patchNodeData(nodeId, (data) => {
          const screens = (data as StoryboardNodeData).screens ?? []
          const previous = screens[screenIndex]?.taskId
          return {
            screens: screens.map((item, idx) => idx === screenIndex ? { ...item, taskId: created.id } : item),
            taskIds: [...new Set([
              ...(Array.isArray(data.taskIds) ? data.taskIds : []),
              ...(previous ? [previous] : []),
              created.id,
            ])],
          }
        })
        await refreshTasks()
      } catch (err) {
        useWorkbench.setState({
          bannerError: err instanceof Error ? err.message : String(err),
        })
      }
    },
    [graphRef, imageProviders, collectUpstreamForNode, patchNodeData, refreshTasks],
  )

  // A screen already carries its own inputs. An image output would also enroll it in batch runs.
  const linkScreenEdit = useCallback((source: string, target: string) => {
    setEdges(edges => addEdge({ source, target, sourceHandle: 'archive', targetHandle: 'paint-input', type: 'removable' }, edges))
  }, [setEdges])

  const spawnPaintFromScreen = useCallback(
    (nodeId: string, screenIndex: number) => {
      const target = graphRef.current.nodes.find((n) => n.id === nodeId)
      if (!target) return
      const sbData = target.data as StoryboardNodeData
      const screen = sbData.screens?.[screenIndex]
      if (!screen) return
      const defaults = newCanvasPaintDefaults(imageProviders[0])
      recordEdit()
      const newId = crypto.randomUUID()
      setNodes((curr) => [
        ...curr,
        {
          id: newId,
          type: 'paintNode',
          position: {
            x: target.position.x + 560,
            y: target.position.y + screenIndex * 120,
          },
          data: {
            title: screen.headline,
            subtitle: screen.subline,
            ...defaults,
            n: 1,
            extraPrompt: screen.prompt,
          },
        },
      ])
      linkScreenEdit(nodeId, newId)
    },
    [graphRef, imageProviders, linkScreenEdit, recordEdit, setNodes],
  )

  const attachRenderResult = useCallback((sourceId: string, task: Task, prompt: RenderResultPrompt) => {
    const current = graphRef.current.nodes
    const source = current.find(node => node.id === sourceId)
    if (!source || source.data.renderResultTaskId === task.id) return
    const position = canvasResultPosition(source, current, 480)
    const id = crypto.randomUUID()
    recordEdit()
    setNodes(nodes => [
      ...nodes.map(node => {
        if (node.id !== sourceId) return node
        const history = Array.isArray(node.data.taskIds) ? node.data.taskIds : []
        const previous = typeof node.data.lastTaskId === 'string' ? [node.data.lastTaskId] : []
        return { ...node, data: {
          ...node.data, lastTaskId: task.id, activeTaskIds: [task.id], renderResultTaskId: task.id,
          taskIds: [...new Set([...history, ...previous, task.id])],
        } }
      }),
      {
        id, type: 'paintNode', position,
        data: { renderResult: true, title: '渲染结果', lastTaskId: task.id,
          providerId: task.providerId, model: task.model, extraPrompt: prompt.request, renderBasePrompt: prompt.base,
          referencePaths: task.referencePaths,
          size: task.params.size ?? '1024x1024', n: task.params.n ?? 1, quality: task.params.quality },
      },
    ])
    setEdges(edges => addEdge({ source: sourceId, target: id, sourceHandle: 'image', targetHandle: 'paint-input', type: 'removable' }, edges))
  }, [graphRef, recordEdit, setNodes, setEdges])

  const replaceRetouchSource = useCallback((sourceId: string, path?: string) => {
    patchNodeData(sourceId, { retouchInputs: undefined, slotPaths: { image: path ? [path] : [] } })
    setEdges(edges => edges.filter(edge =>
      edge.target !== sourceId || (edge.targetHandle ?? portType(edge.sourceHandle) ?? 'image') !== 'image'))
  }, [patchNodeData, setEdges])

  const viewRetouchSource = useCallback((id: string) => {
    setNodes(nodes => nodes.map(node => ({ ...node, selected: node.id === id })))
    void reactFlow.fitView({ nodes: [{ id }], maxZoom: 1, duration: 200 })
  }, [reactFlow, setNodes])

  const revealCanvasResult = useCallback((source: Node, current: Node[], position: XYPosition, spaceBelow: number,
    size = RENDER_RESULT_WIDTH, height = size, spaceAbove = 0) => {
    const viewport = stageRef.current?.querySelector('.react-flow')?.getBoundingClientRect()
    const end = reactFlow.flowToScreenPosition({ x: position.x + size, y: position.y + height })
    const start = reactFlow.flowToScreenPosition({ x: position.x, y: position.y - spaceAbove })
    if (viewport && (end.x > viewport.right - 24 || end.y > viewport.bottom - 36 || spaceAbove && start.y < viewport.top + 60)) {
      const origin = canvasNodePosition(source, current)
      void reactFlow.fitBounds({
        x: origin.x, y: origin.y - spaceAbove,
        width: position.x + size - origin.x,
        height: Math.max(source.measured?.height ?? 512, position.y + height + spaceBelow - origin.y) + spaceAbove,
      }, { padding: 0.18 })
    }
  }, [stageRef, reactFlow])

  const updateComfyOutcome = useCallback((id: string, next: ComfyOutcome) => {
    setNodes(nodes => nodes.map(node => {
      const previous = (node.data as PaintNodeData).comfyOutcome
      if (node.id !== id || previous?.startedAt !== next.startedAt) return node
      return { ...node, data: { ...node.data, comfyOutcome: next, running: false } }
    }))
  }, [setNodes])

  const attachComfyResult = useCallback((sourceId: string, workflowId: string, outcome: ComfyOutcome, reuseId?: string) => {
    const current = graphRef.current.nodes
    const source = current.find(node => node.id === sourceId && node.data.kind === 'comfy_flow')
    if (!source) return
    const reusable = current.find(node => node.id === reuseId && node.data.comfyOutcome)
    recordEdit()
    if (reusable) {
      setNodes(nodes => nodes.map(node => {
        if (node.id === sourceId) return { ...node, data: { ...node.data, workflowId } }
        if (node.id !== reuseId) return node
        return { ...node, data: { ...node.data, comfyOutcome: outcome, running: true, resultReplacements: undefined } }
      }))
      return reusable.id
    }
    const id = crypto.randomUUID()
    const position = canvasResultPosition(source, current, 430, 80, COMFY_RESULT_SIZE)
    setNodes(nodes => [
      ...nodes.map(node => node.id === sourceId ? { ...node, data: { ...node.data, workflowId } } : node),
      { id, type: 'paintNode', position, data: {
        title: 'ComfyUI 结果', renderResult: true, comfyOutcome: outcome, running: true,
        providerId: '', model: '', size: '', n: 1, extraPrompt: '',
      } },
    ])
    setEdges(edges => addEdge({ source: sourceId, target: id, sourceHandle: 'image', targetHandle: 'image', type: 'removable' }, edges))
    revealCanvasResult(source, current, position, 24, COMFY_RESULT_SIZE)
    return id
  }, [graphRef, recordEdit, revealCanvasResult, setEdges, setNodes])

  return {
    revealCanvasResult, attachRenderResult, attachComfyResult, updateComfyOutcome, replaceRetouchSource,
    viewRetouchSource, runStoryboardScreen, spawnPaintFromScreen,
  }
}
