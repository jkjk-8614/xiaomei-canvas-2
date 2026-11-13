import { useCallback, useEffect, useMemo, useRef } from 'react'
import {
  Background,
  Controls,
  Handle,
  MiniMap,
  Position,
  ReactFlow,
  addEdge,
  useEdgesState,
  useNodesState,
  type Connection,
  type Edge,
  type Node,
  type NodeProps,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { api } from '../api'
import { useWorkbench } from '../store'
import type { TaskStatus } from '../types'

export interface PromptNodeData extends Record<string, unknown> {
  text: string
  onChange?: (id: string, patch: Record<string, unknown>) => void
  onDelete?: (id: string) => void
}

export interface AssetNodeData extends Record<string, unknown> {
  path: string
  label: string
  onChange?: (id: string, patch: Record<string, unknown>) => void
  onDelete?: (id: string) => void
}

export interface GeneratorNodeData extends Record<string, unknown> {
  providerId: string
  model: string
  size: string
  n: number
  extraPrompt: string
  lastTaskId?: string
  onChange?: (id: string, patch: Record<string, unknown>) => void
  onRun?: (id: string) => void
  onDelete?: (id: string) => void
}

const SIZE_OPTIONS = ['1024x1024', '1536x1024', '1024x1536', '512x512']

const STATUS_LABEL: Record<TaskStatus, string> = {
  queued: '排队中',
  running: '生成中',
  succeeded: '已完成',
  failed: '失败',
  cancelled: '已取消',
}

function PromptNodeCard({ id, data }: NodeProps<Node<PromptNodeData>>) {
  const { prompts } = useWorkbench()

  return (
    <div className="flow-card prompt-card">
      <div className="flow-card-head">
        <strong>提示词节点</strong>
        <button
          type="button"
          className="btn small danger"
          onClick={() => data.onDelete?.(id)}
        >
          ×
        </button>
      </div>
      {prompts.length > 0 && (
        <select
          className="nodrag"
          value=""
          onChange={(e) => {
            const tpl = prompts.find((p) => p.id === e.target.value)
            if (tpl) data.onChange?.(id, { text: tpl.body })
          }}
        >
          <option value="">套用提示词模板…</option>
          {prompts.map((p) => (
            <option key={p.id} value={p.id}>
              {p.title}
            </option>
          ))}
        </select>
      )}
      <textarea
        className="nodrag"
        rows={4}
        value={data.text ?? ''}
        onChange={(e) => data.onChange?.(id, { text: e.target.value })}
        placeholder="输入画面描述，连线到生图节点…"
      />
      <Handle
        type="source"
        position={Position.Right}
        id="prompt"
        className="handle-prompt"
      />
    </div>
  )
}

function AssetNodeCard({ id, data }: NodeProps<Node<AssetNodeData>>) {
  const { assets, imageCache, pickImageFiles, ensureImageUrl } = useWorkbench()
  const activeAssets = assets.filter((a) => a.deletedAt === null)

  useEffect(() => {
    if (data.path) {
      void ensureImageUrl(data.path)
    }
  }, [data.path, ensureImageUrl])

  return (
    <div className="flow-card asset-card">
      <div className="flow-card-head">
        <strong>参考图节点</strong>
        <button
          type="button"
          className="btn small danger"
          onClick={() => data.onDelete?.(id)}
        >
          ×
        </button>
      </div>

      <div className="row">
        <button
          type="button"
          className="btn small primary nodrag"
          onClick={async () => {
            const picked = await pickImageFiles(false)
            if (picked[0]) {
              const name = picked[0].split(/[\\/]/).pop() ?? picked[0]
              data.onChange?.(id, { path: picked[0], label: name })
            }
          }}
        >
          浏览本地图片…
        </button>
        {activeAssets.length > 0 && (
          <select
            className="nodrag"
            value=""
            onChange={(e) => {
              const chosen = activeAssets.find((a) => a.path === e.target.value)
              if (chosen) {
                data.onChange?.(id, { path: chosen.path, label: chosen.name })
              }
            }}
          >
            <option value="">从素材库选…</option>
            {activeAssets.map((a) => (
              <option key={a.id} value={a.path}>
                {a.name}
              </option>
            ))}
          </select>
        )}
      </div>

      {data.path ? (
        <div className="asset-node-preview">
          {imageCache[data.path] && (
            <img src={imageCache[data.path]} alt={data.label} className="thumb" />
          )}
          <div className="mono muted">{data.label || data.path}</div>
        </div>
      ) : (
        <div className="muted">尚未选择参考图</div>
      )}

      <Handle
        type="source"
        position={Position.Right}
        id="image"
        className="handle-image"
      />
    </div>
  )
}

function GeneratorNodeCard({ id, data }: NodeProps<Node<GeneratorNodeData>>) {
  const { providers, tasks, imageCache } = useWorkbench()
  const activeProvider =
    providers.find((p) => p.id === data.providerId) ?? providers[0]
  const models = activeProvider?.models ?? []
  const linkedTask = tasks.find((t) => t.id === data.lastTaskId)

  return (
    <div className="flow-card generator-card">
      <Handle
        type="target"
        position={Position.Left}
        id="prompt"
        style={{ top: '34%' }}
        className="handle-prompt"
      />
      <Handle
        type="target"
        position={Position.Left}
        id="image"
        style={{ top: '68%' }}
        className="handle-image"
      />

      <div className="flow-card-head">
        <strong>生图执行节点</strong>
        <button
          type="button"
          className="btn small danger"
          onClick={() => data.onDelete?.(id)}
        >
          ×
        </button>
      </div>

      <label className="field">
        <span>平台</span>
        <select
          className="nodrag"
          value={activeProvider?.id ?? ''}
          onChange={(e) => {
            const p = providers.find((item) => item.id === e.target.value)
            data.onChange?.(id, {
              providerId: e.target.value,
              model: p?.models[0] ?? '',
            })
          }}
        >
          {providers.length === 0 && <option value="">请先在设置页添加平台</option>}
          {providers.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>

      <label className="field">
        <span>模型</span>
        {models.length > 0 ? (
          <select
            className="nodrag"
            value={data.model || models[0]}
            onChange={(e) => data.onChange?.(id, { model: e.target.value })}
          >
            {models.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        ) : (
          <input
            className="nodrag"
            value={data.model ?? ''}
            onChange={(e) => data.onChange?.(id, { model: e.target.value })}
            placeholder="输入模型名"
          />
        )}
      </label>

      <div className="two-col">
        <label className="field">
          <span>尺寸</span>
          <select
            className="nodrag"
            value={data.size || '1024x1024'}
            onChange={(e) => data.onChange?.(id, { size: e.target.value })}
          >
            {SIZE_OPTIONS.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>张数</span>
          <input
            className="nodrag"
            type="number"
            min={1}
            max={4}
            value={data.n ?? 1}
            onChange={(e) =>
              data.onChange?.(id, {
                n: Math.max(1, Math.min(4, Number(e.target.value) || 1)),
              })
            }
          />
        </label>
      </div>

      <label className="field">
        <span>补充提示词（自动与上游提示词节点合并）</span>
        <input
          className="nodrag"
          value={data.extraPrompt ?? ''}
          onChange={(e) => data.onChange?.(id, { extraPrompt: e.target.value })}
          placeholder="可选补充细节…"
        />
      </label>

      <button
        type="button"
        className="btn primary nodrag"
        onClick={() => data.onRun?.(id)}
      >
        运行此节点
      </button>

      {linkedTask && (
        <div className="node-result">
          <div className="row between">
            <span className={`badge status-${linkedTask.status}`}>
              {STATUS_LABEL[linkedTask.status]}
            </span>
            <span className="muted mono">{linkedTask.model}</span>
          </div>
          {linkedTask.error && <p className="error-line">{linkedTask.error}</p>}
          {linkedTask.resultPaths.length > 0 && (
            <div className="thumb-row">
              {linkedTask.resultPaths.map((p) =>
                imageCache[p] ? (
                  <img key={p} src={imageCache[p]} alt="生成结果" className="thumb" />
                ) : (
                  <span key={p} className="mono muted">
                    {p}
                  </span>
                ),
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

const DEFAULT_NODES: Node[] = [
  {
    id: 'prompt-1',
    type: 'promptNode',
    position: { x: 60, y: 80 },
    data: { text: '极简电商主图，柔光棚拍，高清质感，浅灰背景' },
  },
  {
    id: 'asset-1',
    type: 'assetNode',
    position: { x: 60, y: 340 },
    data: { path: '', label: '' },
  },
  {
    id: 'gen-1',
    type: 'generatorNode',
    position: { x: 460, y: 140 },
    data: {
      providerId: '',
      model: '',
      size: '1024x1024',
      n: 1,
      extraPrompt: '',
    },
  },
]

const DEFAULT_EDGES: Edge[] = [
  {
    id: 'e-prompt-gen',
    source: 'prompt-1',
    sourceHandle: 'prompt',
    target: 'gen-1',
    targetHandle: 'prompt',
    animated: true,
  },
]

export function CanvasView() {
  const { providers, refreshTasks } = useWorkbench()
  const [nodes, setNodes, onNodesChange] = useNodesState<Node>(DEFAULT_NODES)
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>(DEFAULT_EDGES)
  const loadedRef = useRef(false)

  const nodeTypes = useMemo(
    () => ({
      promptNode: PromptNodeCard,
      assetNode: AssetNodeCard,
      generatorNode: GeneratorNodeCard,
    }),
    [],
  )

  const patchNodeData = useCallback(
    (id: string, patch: Record<string, unknown>) => {
      setNodes((curr) =>
        curr.map((n) =>
          n.id === id ? { ...n, data: { ...n.data, ...patch } } : n,
        ),
      )
    },
    [setNodes],
  )

  const deleteNode = useCallback(
    (id: string) => {
      setNodes((curr) => curr.filter((n) => n.id !== id))
      setEdges((curr) =>
        curr.filter((e) => e.source !== id && e.target !== id),
      )
    },
    [setNodes, setEdges],
  )

  const runGeneratorNode = useCallback(
    async (genId: string) => {
      const target = nodes.find((n) => n.id === genId)
      if (!target) return
      const incoming = edges.filter((e) => e.target === genId)
      const sourceNodes = incoming
        .map((e) => nodes.find((n) => n.id === e.source))
        .filter((n): n is Node => Boolean(n))

      const promptParts: string[] = []
      const refPaths: string[] = []
      for (const src of sourceNodes) {
        if (src.type === 'promptNode') {
          const text = String((src.data as PromptNodeData).text ?? '').trim()
          if (text) promptParts.push(text)
        } else if (src.type === 'assetNode') {
          const p = String((src.data as AssetNodeData).path ?? '').trim()
          if (p && !refPaths.includes(p)) refPaths.push(p)
        }
      }
      const gData = target.data as GeneratorNodeData
      if (gData.extraPrompt?.trim()) {
        promptParts.push(gData.extraPrompt.trim())
      }
      const finalPrompt = promptParts.join('\n')
      const fallbackProvider =
        providers.find((p) => p.id === gData.providerId) ?? providers[0]
      const providerId = fallbackProvider?.id ?? ''
      const model = gData.model || fallbackProvider?.models[0] || ''

      try {
        const created = await api.createTask({
          kind: refPaths.length > 0 ? 'image2image' : 'text2image',
          providerId,
          model,
          prompt: finalPrompt,
          params: { size: gData.size || '1024x1024', n: gData.n || 1 },
          referencePaths: refPaths,
        })
        patchNodeData(genId, { lastTaskId: created.id })
        await refreshTasks()
      } catch (err) {
        useWorkbench.setState({
          bannerError: err instanceof Error ? err.message : String(err),
        })
      }
    },
    [nodes, edges, providers, patchNodeData, refreshTasks],
  )

  useEffect(() => {
    void (async () => {
      try {
        const saved = await api.loadCanvasGraph()
        if (saved) {
          const parsed = JSON.parse(saved) as { nodes?: Node[]; edges?: Edge[] }
          if (Array.isArray(parsed.nodes) && parsed.nodes.length > 0) {
            setNodes(parsed.nodes)
          }
          if (Array.isArray(parsed.edges)) {
            setEdges(parsed.edges)
          }
        }
      } catch {
        // ignore broken graph cache
      } finally {
        loadedRef.current = true
      }
    })()
  }, [setNodes, setEdges])

  useEffect(() => {
    if (!loadedRef.current) return
    const timer = window.setTimeout(() => {
      const serializableNodes = nodes.map((n) => {
        const rest = { ...(n.data as Record<string, unknown>) }
        delete rest.onChange
        delete rest.onRun
        delete rest.onDelete
        return { ...n, data: rest }
      })
      void api.saveCanvasGraph(
        JSON.stringify({ nodes: serializableNodes, edges }),
      )
    }, 500)
    return () => window.clearTimeout(timer)
  }, [nodes, edges])

  const decoratedNodes = useMemo(
    () =>
      nodes.map((n) => ({
        ...n,
        data: {
          ...n.data,
          onChange: patchNodeData,
          onRun: runGeneratorNode,
          onDelete: deleteNode,
        },
      })),
    [nodes, patchNodeData, runGeneratorNode, deleteNode],
  )

  const onConnect = useCallback(
    (connection: Connection) =>
      setEdges((eds) => addEdge({ ...connection, animated: true }, eds)),
    [setEdges],
  )

  function addNode(kind: 'promptNode' | 'assetNode' | 'generatorNode') {
    const id = `${kind}-${Date.now().toString(36)}`
    const offset = (nodes.length % 5) * 32
    const base: Node =
      kind === 'promptNode'
        ? {
            id,
            type: 'promptNode',
            position: { x: 80 + offset, y: 90 + offset },
            data: { text: '' },
          }
        : kind === 'assetNode'
          ? {
              id,
              type: 'assetNode',
              position: { x: 80 + offset, y: 320 + offset },
              data: { path: '', label: '' },
            }
          : {
              id,
              type: 'generatorNode',
              position: { x: 480 + offset, y: 150 + offset },
              data: {
                providerId: providers[0]?.id ?? '',
                model: providers[0]?.models[0] ?? '',
                size: '1024x1024',
                n: 1,
                extraPrompt: '',
              },
            }
    setNodes((curr) => [...curr, base])
  }

  async function runAllGenerators() {
    const gens = nodes.filter((n) => n.type === 'generatorNode')
    for (const g of gens) {
      await runGeneratorNode(g.id)
    }
  }

  return (
    <div className="canvas-wrap">
      <div className="canvas-toolbar">
        <div className="row">
          <button
            type="button"
            className="btn small"
            onClick={() => addNode('promptNode')}
          >
            + 提示词节点
          </button>
          <button
            type="button"
            className="btn small"
            onClick={() => addNode('assetNode')}
          >
            + 参考图节点
          </button>
          <button
            type="button"
            className="btn small"
            onClick={() => addNode('generatorNode')}
          >
            + 生图节点
          </button>
        </div>
        <div className="row">
          <span className="muted">
            将左侧「提示词 / 参考图」节点连线到右侧「生图节点」，自动保存布局
          </span>
          <button
            type="button"
            className="btn small primary"
            onClick={runAllGenerators}
          >
            运行全部生图节点
          </button>
        </div>
      </div>

      <div className="canvas-stage">
        <ReactFlow
          nodes={decoratedNodes}
          edges={edges}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onConnect={onConnect}
          nodeTypes={nodeTypes}
          fitView
        >
          <Background gap={18} size={1} />
          <Controls />
          <MiniMap zoomable pannable />
        </ReactFlow>
      </div>
    </div>
  )
}
