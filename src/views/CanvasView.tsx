import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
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

export interface ChatNodeData extends Record<string, unknown> {
  systemPrompt: string
  userPrompt: string
  outputText: string
  downstreamMode: 'text_and_image' | 'text_only'
  providerId: string
  model: string
  running?: boolean
  linkedImagePaths?: string[]
  onChange?: (id: string, patch: Record<string, unknown>) => void
  onRunChat?: (id: string) => void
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
          className="btn small danger nodrag"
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
          className="btn small danger nodrag"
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

function ChatNodeCard({ id, data }: NodeProps<Node<ChatNodeData>>) {
  const { providers, skills, imageCache, createSkill } = useWorkbench()
  const activeProvider =
    providers.find((p) => p.id === data.providerId) ?? providers[0]
  const models = activeProvider?.models ?? []
  const linkedImages = data.linkedImagePaths ?? []
  const mode = data.downstreamMode ?? 'text_and_image'

  async function handleSaveSkill() {
    const sys = (data.systemPrompt ?? '').trim()
    if (!sys) return
    const name = window.prompt('输入要保存的 Skill 名称：', '自定义视觉分析 Skill')
    if (!name?.trim()) return
    await createSkill({
      name: name.trim(),
      description: '从智能对话节点保存的 Skill',
      systemPrompt: sys,
    })
  }

  return (
    <div className="flow-card chat-card">
      <Handle
        type="target"
        position={Position.Left}
        id="image"
        style={{ top: '22%' }}
        className="handle-image"
      />
      <Handle
        type="target"
        position={Position.Left}
        id="prompt"
        style={{ top: '52%' }}
        className="handle-prompt"
      />

      <div className="flow-card-head">
        <div className="row">
          <strong>🤖 智能对话</strong>
        </div>
        <div className="row">
          <span className="pill-subtle">从画布选择</span>
          <button
            type="button"
            className="btn small danger nodrag"
            onClick={() => data.onDelete?.(id)}
          >
            ×
          </button>
        </div>
      </div>

      {linkedImages.length > 0 && (
        <div className="chat-ref-strip">
          {linkedImages.map((p, idx) => (
            <div key={p} className="chat-ref-thumb" title={`图${idx + 1}: ${p}`}>
              {imageCache[p] ? (
                <img src={imageCache[p]} alt={`图${idx + 1}`} />
              ) : (
                <span className="mono">图{idx + 1}</span>
              )}
            </div>
          ))}
        </div>
      )}

      <div className="chat-skill-bar nodrag">
        <button
          type="button"
          className="btn small"
          onClick={() => {
            const polish = skills.find((s) => s.id === 'skill-prompt-polish') ?? skills[0]
            if (polish) {
              data.onChange?.(id, { systemPrompt: polish.systemPrompt })
            }
          }}
        >
          🪄 提示词助手
        </button>

        <select
          className="skill-select"
          value=""
          onChange={(e) => {
            const chosen = skills.find((s) => s.id === e.target.value)
            if (chosen) {
              data.onChange?.(id, { systemPrompt: chosen.systemPrompt })
            }
          }}
        >
          <option value="">📦 Skill 库 ({skills.length})</option>
          {skills.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>

        <button type="button" className="btn small" onClick={handleSaveSkill}>
          ＋ 安装 Skill
        </button>
      </div>

      <label className="field">
        <span>系统提示词</span>
        <textarea
          className="nodrag"
          rows={2}
          value={data.systemPrompt ?? ''}
          onChange={(e) => data.onChange?.(id, { systemPrompt: e.target.value })}
          placeholder="设定身份、规则和输出格式"
        />
      </label>

      <label className="field">
        <span>用户要求</span>
        <textarea
          className="nodrag"
          rows={2}
          value={data.userPrompt ?? ''}
          onChange={(e) => data.onChange?.(id, { userPrompt: e.target.value })}
          placeholder="例如：把图1的相框换成图2的相框，其他不变"
        />
      </label>

      <label className="field">
        <span>输出内容</span>
        <textarea
          className="nodrag chat-output-box"
          rows={6}
          value={data.outputText ?? ''}
          onChange={(e) => data.onChange?.(id, { outputText: e.target.value })}
          placeholder="运行后在此显示模型对比分析方案与修改后的提示词…"
        />
      </label>

      <div className="row between">
        <div className="row">
          <span className="muted">下游输出</span>
          <div className="segmented nodrag">
            <button
              type="button"
              className={mode === 'text_and_image' ? 'active' : ''}
              onClick={() => data.onChange?.(id, { downstreamMode: 'text_and_image' })}
            >
              文本 + 图片
            </button>
            <button
              type="button"
              className={mode === 'text_only' ? 'active' : ''}
              onClick={() => data.onChange?.(id, { downstreamMode: 'text_only' })}
            >
              仅文本
            </button>
          </div>
        </div>
        <span className="muted">参考图 {linkedImages.length} 张图片</span>
      </div>

      <div className="two-col nodrag">
        <select
          value={activeProvider?.id ?? ''}
          onChange={(e) => {
            const p = providers.find((item) => item.id === e.target.value)
            data.onChange?.(id, {
              providerId: e.target.value,
              model: p?.models[0] ?? '',
            })
          }}
        >
          {providers.length === 0 && <option value="">未配置平台</option>}
          {providers.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>

        {models.length > 0 ? (
          <select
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
            value={data.model ?? ''}
            onChange={(e) => data.onChange?.(id, { model: e.target.value })}
            placeholder="输入对话模型名"
          />
        )}
      </div>

      <button
        type="button"
        className="btn dark-run nodrag"
        disabled={data.running}
        onClick={() => data.onRunChat?.(id)}
      >
        {data.running ? '正在分析…' : '▷ 运行'}
      </button>

      <Handle
        type="source"
        position={Position.Right}
        id="prompt"
        style={{ top: '42%' }}
        className="handle-prompt"
      />
      <Handle
        type="source"
        position={Position.Right}
        id="image"
        style={{ top: '72%' }}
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
          className="btn small danger nodrag"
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
        <span>补充提示词（自动与上游合并）</span>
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
        运行生图节点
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
    id: 'asset-1',
    type: 'assetNode',
    position: { x: 60, y: 60 },
    data: { path: '', label: '参考图 1' },
  },
  {
    id: 'asset-2',
    type: 'assetNode',
    position: { x: 60, y: 310 },
    data: { path: '', label: '参考图 2' },
  },
  {
    id: 'chat-1',
    type: 'chatNode',
    position: { x: 400, y: 60 },
    data: {
      systemPrompt:
        '你是资深商业视觉修图总监。请对比输入的多张参考图，分为「一、画面修改方案解析」和「二、可直接用于生图的完整提示词」两部分输出。',
      userPrompt: '把图1的相框换成图2的相框，其他不变',
      outputText: '',
      downstreamMode: 'text_and_image',
      providerId: '',
      model: '',
    },
  },
  {
    id: 'gen-1',
    type: 'generatorNode',
    position: { x: 820, y: 120 },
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
    id: 'e-a1-chat',
    source: 'asset-1',
    sourceHandle: 'image',
    target: 'chat-1',
    targetHandle: 'image',
    animated: true,
  },
  {
    id: 'e-a2-chat',
    source: 'asset-2',
    sourceHandle: 'image',
    target: 'chat-1',
    targetHandle: 'image',
    animated: true,
  },
  {
    id: 'e-chat-gen-prompt',
    source: 'chat-1',
    sourceHandle: 'prompt',
    target: 'gen-1',
    targetHandle: 'prompt',
    animated: true,
  },
  {
    id: 'e-chat-gen-img',
    source: 'chat-1',
    sourceHandle: 'image',
    target: 'gen-1',
    targetHandle: 'image',
    animated: true,
  },
]

export function CanvasView() {
  const {
    providers,
    canvases,
    refreshTasks,
    refreshCanvases,
    createCanvas,
    renameCanvas,
    deleteCanvas,
    runMultimodalChat,
  } = useWorkbench()

  const [nodes, setNodes, onNodesChange] = useNodesState<Node>(DEFAULT_NODES)
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>(DEFAULT_EDGES)
  const [showListModal, setShowListModal] = useState(false)
  const [activeCanvasId, setActiveCanvasId] = useState<string | null>(null)
  const [newTitle, setNewTitle] = useState('')
  const loadedRef = useRef(false)

  const nodeTypes = useMemo(
    () => ({
      promptNode: PromptNodeCard,
      assetNode: AssetNodeCard,
      chatNode: ChatNodeCard,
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

  const collectUpstreamForNode = useCallback(
    (targetId: string) => {
      const incoming = edges.filter((e) => e.target === targetId)
      const promptParts: string[] = []
      const imagePaths: string[] = []

      for (const edge of incoming) {
        const src = nodes.find((n) => n.id === edge.source)
        if (!src) continue
        if (src.type === 'promptNode') {
          const t = String((src.data as PromptNodeData).text ?? '').trim()
          if (t) promptParts.push(t)
        } else if (src.type === 'assetNode') {
          const p = String((src.data as AssetNodeData).path ?? '').trim()
          if (p && !imagePaths.includes(p)) imagePaths.push(p)
        } else if (src.type === 'chatNode') {
          const cData = src.data as ChatNodeData
          const out = String(cData.outputText || cData.userPrompt || '').trim()
          if (out) promptParts.push(out)
          if ((cData.downstreamMode ?? 'text_and_image') === 'text_and_image') {
            const chatIncoming = edges.filter((e) => e.target === src.id)
            for (const ce of chatIncoming) {
              const cSrc = nodes.find((n) => n.id === ce.source)
              if (cSrc?.type === 'assetNode') {
                const p = String((cSrc.data as AssetNodeData).path ?? '').trim()
                if (p && !imagePaths.includes(p)) imagePaths.push(p)
              }
            }
          }
        }
      }
      return { promptParts, imagePaths }
    },
    [nodes, edges],
  )

  const runChatNode = useCallback(
    async (chatId: string) => {
      const target = nodes.find((n) => n.id === chatId)
      if (!target) return
      const cData = target.data as ChatNodeData
      const { promptParts, imagePaths } = collectUpstreamForNode(chatId)
      const fallbackProvider =
        providers.find((p) => p.id === cData.providerId) ?? providers[0]
      const providerId = fallbackProvider?.id ?? ''
      const model = cData.model || fallbackProvider?.models[0] || ''
      const combinedUserPrompt = [...promptParts, cData.userPrompt ?? '']
        .map((s) => s.trim())
        .filter(Boolean)
        .join('\n')

      patchNodeData(chatId, { running: true })
      const res = await runMultimodalChat({
        providerId,
        model,
        systemPrompt: cData.systemPrompt ?? '',
        userPrompt: combinedUserPrompt,
        imagePaths,
      })
      patchNodeData(chatId, {
        running: false,
        ...(res ? { outputText: res.reply } : {}),
      })
    },
    [nodes, providers, collectUpstreamForNode, patchNodeData, runMultimodalChat],
  )

  const runGeneratorNode = useCallback(
    async (genId: string) => {
      const target = nodes.find((n) => n.id === genId)
      if (!target) return
      const { promptParts, imagePaths } = collectUpstreamForNode(genId)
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
          kind: imagePaths.length > 0 ? 'image2image' : 'text2image',
          providerId,
          model,
          prompt: finalPrompt,
          params: { size: gData.size || '1024x1024', n: gData.n || 1 },
          referencePaths: imagePaths,
        })
        patchNodeData(genId, { lastTaskId: created.id })
        await refreshTasks()
      } catch (err) {
        useWorkbench.setState({
          bannerError: err instanceof Error ? err.message : String(err),
        })
      }
    },
    [nodes, providers, collectUpstreamForNode, patchNodeData, refreshTasks],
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
        delete rest.onRunChat
        delete rest.onDelete
        delete rest.linkedImagePaths
        delete rest.running
        return { ...n, data: rest }
      })
      const json = JSON.stringify({ nodes: serializableNodes, edges })
      void api.saveCanvasGraph(json)
      if (activeCanvasId) {
        void api.updateCanvasGraph(activeCanvasId, json)
      }
    }, 500)
    return () => window.clearTimeout(timer)
  }, [nodes, edges, activeCanvasId])

  const decoratedNodes = useMemo(
    () =>
      nodes.map((n) => {
        const linkedImagePaths =
          n.type === 'chatNode'
            ? edges
                .filter((e) => e.target === n.id)
                .map((e) => nodes.find((src) => src.id === e.source))
                .filter((src): src is Node => src?.type === 'assetNode')
                .map((src) => String((src.data as AssetNodeData).path ?? '').trim())
                .filter(Boolean)
            : undefined
        return {
          ...n,
          data: {
            ...n.data,
            linkedImagePaths,
            onChange: patchNodeData,
            onRun: runGeneratorNode,
            onRunChat: runChatNode,
            onDelete: deleteNode,
          },
        }
      }),
    [nodes, edges, patchNodeData, runGeneratorNode, runChatNode, deleteNode],
  )

  const onConnect = useCallback(
    (connection: Connection) =>
      setEdges((eds) => addEdge({ ...connection, animated: true }, eds)),
    [setEdges],
  )

  function addNode(kind: 'promptNode' | 'assetNode' | 'chatNode' | 'generatorNode') {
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
          : kind === 'chatNode'
            ? {
                id,
                type: 'chatNode',
                position: { x: 380 + offset, y: 80 + offset },
                data: {
                  systemPrompt: '设定身份、规则和输出格式',
                  userPrompt: '',
                  outputText: '',
                  downstreamMode: 'text_and_image',
                  providerId: providers[0]?.id ?? '',
                  model: providers[0]?.models[0] ?? '',
                },
              }
            : {
                id,
                type: 'generatorNode',
                position: { x: 780 + offset, y: 150 + offset },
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

  function loadCanvasProject(graphJson: string, id: string) {
    try {
      const parsed = JSON.parse(graphJson) as { nodes?: Node[]; edges?: Edge[] }
      if (Array.isArray(parsed.nodes) && parsed.nodes.length > 0) {
        setNodes(parsed.nodes)
      } else {
        setNodes(DEFAULT_NODES)
      }
      setEdges(Array.isArray(parsed.edges) ? parsed.edges : DEFAULT_EDGES)
      setActiveCanvasId(id)
      setShowListModal(false)
    } catch {
      setNodes(DEFAULT_NODES)
      setEdges(DEFAULT_EDGES)
      setActiveCanvasId(id)
      setShowListModal(false)
    }
  }

  async function handleCreateCanvas(e: React.FormEvent) {
    e.preventDefault()
    if (!newTitle.trim()) return
    const created = await createCanvas(newTitle.trim())
    if (created) {
      setNewTitle('')
      loadCanvasProject(created.graphJson, created.id)
    }
  }

  const activeCanvasTitle =
    canvases.find((c) => c.id === activeCanvasId)?.title ?? '默认工作画布'

  return (
    <div className="canvas-wrap">
      <div className="canvas-toolbar">
        <div className="row">
          <button
            type="button"
            className="btn back-list-btn"
            onClick={() => {
              void refreshCanvases()
              setShowListModal(true)
            }}
          >
            ← 返回画布列表
          </button>
          <strong style={{ fontSize: 14 }}>{activeCanvasTitle}</strong>
        </div>

        <div className="row">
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
            onClick={() => addNode('promptNode')}
          >
            + 提示词节点
          </button>
          <button
            type="button"
            className="btn small primary"
            onClick={() => addNode('chatNode')}
          >
            + 智能对话节点
          </button>
          <button
            type="button"
            className="btn small"
            onClick={() => addNode('generatorNode')}
          >
            + 生图节点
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
          <Background gap={20} size={1} />
          <Controls />
          <MiniMap zoomable pannable position="bottom-left" />
        </ReactFlow>
      </div>

      {showListModal && (
        <div className="lightbox" onClick={() => setShowListModal(false)}>
          <div
            className="lightbox-inner canvas-list-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="row between">
              <h2>画布项目列表（{canvases.length}）</h2>
              <button
                type="button"
                className="btn small"
                onClick={() => setShowListModal(false)}
              >
                关闭
              </button>
            </div>

            <form onSubmit={handleCreateCanvas} className="row">
              <input
                style={{ flex: 1 }}
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="输入新画布名称，例如：礼盒套版视觉主图…"
                required
              />
              <button type="submit" className="btn primary">
                新建画布
              </button>
            </form>

            {canvases.length === 0 ? (
              <p className="muted">还没有保存的多画布项目，在上方输入名称即可创建。</p>
            ) : (
              <ul className="task-list">
                {canvases.map((c) => (
                  <li key={c.id} className="task-item">
                    <div className="row between">
                      <div>
                        <strong>{c.title}</strong>
                        <div className="muted mono">
                          更新于 {new Date(c.updatedAt * 1000).toLocaleString()}
                        </div>
                      </div>
                      <div className="row">
                        <button
                          type="button"
                          className="btn small primary"
                          onClick={() => loadCanvasProject(c.graphJson, c.id)}
                        >
                          打开画布
                        </button>
                        <button
                          type="button"
                          className="btn small"
                          onClick={async () => {
                            const next = window.prompt('重命名画布：', c.title)
                            if (next?.trim()) {
                              await renameCanvas(c.id, next.trim())
                            }
                          }}
                        >
                          重命名
                        </button>
                        <button
                          type="button"
                          className="btn small danger"
                          onClick={() => deleteCanvas(c.id)}
                        >
                          删除
                        </button>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
