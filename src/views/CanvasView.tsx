import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Background,
  BaseEdge,
  EdgeLabelRenderer,
  Handle,
  MiniMap,
  Position,
  ReactFlow,
  addEdge,
  getBezierPath,
  useEdgesState,
  useNodesState,
  useReactFlow,
  ReactFlowProvider,
  type Connection,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { api } from '../api'
import { useWorkbench } from '../store'
import type { TaskStatus } from '../types'

export type BlueprintKind =
  | 'upload'
  | 'paint'
  | 'video'
  | 'ai_render'
  | 'one_click_clone'
  | 'color_restore'
  | 'camera_control'
  | 'group_box'
  | 'prompt_text'
  | 'batch_gen'
  | 'smart_chat'
  | 'expert_team'
  | 'compare_slider'
  | 'sketch_board'
  | 'comfy_flow'
  | 'multi_table'
  | 'video_timeline'
  | 'product_guard'
  | 'local_fusion'
  | 'product_retouch'

export interface NodeCatalogEntry {
  kind: BlueprintKind
  icon: string
  title: string
  subtitle: string
  accent: string
  engineType:
    | 'uploadNode'
    | 'paintNode'
    | 'chatNode'
    | 'promptNode'
    | 'storyboardNode'
    | 'specialistNode'
}

const NODE_CATALOG: NodeCatalogEntry[] = [
  {
    kind: 'upload',
    icon: '☁️',
    title: '上传节点',
    subtitle: '图片、影音、WPS / Office、PDF、XMind',
    accent: '#475467',
    engineType: 'uploadNode',
  },
  {
    kind: 'paint',
    icon: '🎨',
    title: '绘画',
    subtitle: '使用模型生成或编辑图片',
    accent: '#0b6fa4',
    engineType: 'paintNode',
  },
  {
    kind: 'video',
    icon: '🎞️',
    title: '视频',
    subtitle: '文生视频、图生视频和参考视频',
    accent: '#7c3aed',
    engineType: 'specialistNode',
  },
  {
    kind: 'ai_render',
    icon: '✨',
    title: 'AI 渲染',
    subtitle: '白模、风格和产品参考，生成电商视觉',
    accent: '#0b6fa4',
    engineType: 'paintNode',
  },
  {
    kind: 'one_click_clone',
    icon: '❐',
    title: '一键复刻',
    subtitle: '用商品图替换版式模板中的商品',
    accent: '#0b6fa4',
    engineType: 'paintNode',
  },
  {
    kind: 'color_restore',
    icon: '🎨',
    title: '色彩还原',
    subtitle: '参考图调色，保留原有明暗',
    accent: '#0891b2',
    engineType: 'specialistNode',
  },
  {
    kind: 'camera_control',
    icon: '⌖',
    title: '视角控制',
    subtitle: '内置相机控制，参考图可传递到绘画',
    accent: '#475467',
    engineType: 'specialistNode',
  },
  {
    kind: 'group_box',
    icon: '⊞',
    title: '分组',
    subtitle: '把提示词、图片、循环收进同一组',
    accent: '#667085',
    engineType: 'storyboardNode',
  },
  {
    kind: 'prompt_text',
    icon: '¶',
    title: '提示词',
    subtitle: '手写或用 LLM 生成文本',
    accent: '#1f7a4c',
    engineType: 'promptNode',
  },
  {
    kind: 'batch_gen',
    icon: '⇄',
    title: '批量生成',
    subtitle: '循环执行绘画节点，生成多张图片',
    accent: '#0b6fa4',
    engineType: 'storyboardNode',
  },
  {
    kind: 'smart_chat',
    icon: '🤖',
    title: '智能对话',
    subtitle: '持久分析节点；仅用于高级工作流',
    accent: '#0b6fa4',
    engineType: 'chatNode',
  },
  {
    kind: 'expert_team',
    icon: '品',
    title: '专家协作',
    subtitle: '在一个节点内连接多位 Skill 专家',
    accent: '#15803d',
    engineType: 'chatNode',
  },
  {
    kind: 'compare_slider',
    icon: '◫',
    title: '对比',
    subtitle: '滑动对比两张图片',
    accent: '#475467',
    engineType: 'specialistNode',
  },
  {
    kind: 'sketch_board',
    icon: '✒️',
    title: '手绘板',
    subtitle: '支持鼠绘、手写和数位板压感',
    accent: '#475467',
    engineType: 'specialistNode',
  },
  {
    kind: 'comfy_flow',
    icon: '☍',
    title: 'ComfyUI',
    subtitle: '调用本地工作流，接入上游素材',
    accent: '#ea580c',
    engineType: 'specialistNode',
  },
  {
    kind: 'multi_table',
    icon: '田',
    title: '多维表格',
    subtitle: '整理商品、镜头和提示词数据',
    accent: '#475467',
    engineType: 'specialistNode',
  },
  {
    kind: 'video_timeline',
    icon: '🎬',
    title: '视频时间线',
    subtitle: '编排画面、配音、字幕并导出成片',
    accent: '#475467',
    engineType: 'specialistNode',
  },
  {
    kind: 'product_guard',
    icon: '🛡️',
    title: '产品保护',
    subtitle: '保护产品形状、文字和花纹',
    accent: '#475467',
    engineType: 'specialistNode',
  },
  {
    kind: 'local_fusion',
    icon: '⬚',
    title: '智能局部融合',
    subtitle: '修好局部，再无缝融回完整原图',
    accent: '#475467',
    engineType: 'specialistNode',
  },
  {
    kind: 'product_retouch',
    icon: '✦',
    title: '产品精修',
    subtitle: '连接商品图，优化材质、光影与清晰度',
    accent: '#0b6fa4',
    engineType: 'paintNode',
  },
]

export interface UploadNodeData extends Record<string, unknown> {
  path: string
  label: string
  onChange?: (id: string, patch: Record<string, unknown>) => void
  onDelete?: (id: string) => void
}

export interface PromptNodeData extends Record<string, unknown> {
  text: string
  onChange?: (id: string, patch: Record<string, unknown>) => void
  onDelete?: (id: string) => void
}

export interface ChatNodeData extends Record<string, unknown> {
  title?: string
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

export interface PaintNodeData extends Record<string, unknown> {
  title?: string
  subtitle?: string
  providerId: string
  model: string
  size: string
  ratioLabel?: string
  n: number
  extraPrompt: string
  lastTaskId?: string
  onChange?: (id: string, patch: Record<string, unknown>) => void
  onRun?: (id: string) => void
  onDelete?: (id: string) => void
}

export interface SpecialistNodeData extends Record<string, unknown> {
  kind: BlueprintKind
  title: string
  subtitle: string
  icon: string
  note: string
  compareValue?: number
  linkedImagePaths?: string[]
  onChange?: (id: string, patch: Record<string, unknown>) => void
  onDelete?: (id: string) => void
}

export interface StoryboardScreenItem {
  code: string
  headline: string
  subline: string
  prompt: string
  ratio: string
  taskId?: string
}

export interface StoryboardNodeData extends Record<string, unknown> {
  title?: string
  screens: StoryboardScreenItem[]
  onChange?: (id: string, patch: Record<string, unknown>) => void
  onRunScreen?: (nodeId: string, screenIndex: number) => void
  onSpawnPaintFromScreen?: (nodeId: string, screenIndex: number) => void
  onDuplicateGroup?: (nodeId: string) => void
  onDelete?: (id: string) => void
}

const SIZE_PRESETS: Array<{ label: string; size: string }> = [
  { label: '1:1 · 4K', size: '1024x1024' },
  { label: '3:2 · 横版', size: '1536x1024' },
  { label: '2:3 · 竖版', size: '1024x1536' },
  { label: '1:1 · 标准', size: '512x512' },
]

const STATUS_LABEL: Record<TaskStatus, string> = {
  queued: '排队中',
  running: '生成中',
  succeeded: '已完成',
  failed: '失败',
  cancelled: '已取消',
}

function RemovableEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  style,
  markerEnd,
  data,
}: EdgeProps) {
  const [edgePath, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
  })
  const onRemove = (data as { onRemove?: (edgeId: string) => void } | undefined)?.onRemove

  return (
    <>
      <BaseEdge path={edgePath} markerEnd={markerEnd} style={style} />
      <EdgeLabelRenderer>
        <button
          type="button"
          className="edge-remove-btn nodrag nopan"
          style={{
            transform: `translate(-50%, -50%) translate(${labelX}px,${labelY}px)`,
          }}
          title="断开连线"
          onClick={(e) => {
            e.stopPropagation()
            onRemove?.(id)
          }}
        >
          ×
        </button>
      </EdgeLabelRenderer>
    </>
  )
}

function UploadNodeCard({ id, data }: NodeProps<Node<UploadNodeData>>) {
  const { imageCache, pickImageFiles, ensureImageUrl } = useWorkbench()

  useEffect(() => {
    if (data.path) {
      void ensureImageUrl(data.path)
    }
  }, [data.path, ensureImageUrl])

  async function handlePick() {
    const picked = await pickImageFiles(false)
    if (picked[0]) {
      const name = picked[0].split(/[\\/]/).pop() ?? picked[0]
      data.onChange?.(id, { path: picked[0], label: name })
    }
  }

  return (
    <div className="xm-node upload-node-card">
      <div className="xm-node-header">
        <span>上传节点</span>
        <button
          type="button"
          className="node-close nodrag"
          onClick={() => data.onDelete?.(id)}
        >
          ×
        </button>
      </div>

      <div className="upload-dropzone nodrag" onClick={handlePick}>
        {data.path && imageCache[data.path] ? (
          <img src={imageCache[data.path]} alt={data.label} className="upload-preview-img" />
        ) : (
          <>
            <div className="upload-circle-icon">☁️</div>
            <strong>上传节点</strong>
            <span>点击/拖入图片、影音或策划文件</span>
          </>
        )}
      </div>

      <div className="xm-node-foot">
        {data.label || '点击/拖入图片、影音或策划文件'}
      </div>

      <Handle
        type="source"
        position={Position.Right}
        id="image"
        className="xm-handle"
      />
    </div>
  )
}

function PromptNodeCard({ id, data }: NodeProps<Node<PromptNodeData>>) {
  const { prompts } = useWorkbench()

  return (
    <div className="xm-node prompt-node-card">
      <div className="xm-node-header">
        <span>¶ 提示词</span>
        <button
          type="button"
          className="node-close nodrag"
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
          <option value="">从提示词库套用…</option>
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
        placeholder="手写或用 LLM 生成文本…"
      />
      <Handle
        type="source"
        position={Position.Right}
        id="prompt"
        className="xm-handle"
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
    <div className="xm-node chat-node-card">
      <Handle
        type="target"
        position={Position.Left}
        id="image"
        style={{ top: '42%' }}
        className="xm-handle"
      />
      <Handle
        type="target"
        position={Position.Left}
        id="prompt"
        style={{ top: '65%' }}
        className="xm-handle"
      />

      <div className="xm-node-header">
        <div className="row">
          <span>🤖 {data.title || '智能对话'}</span>
        </div>
        <div className="row">
          <span className="pill-outline">从画布选择</span>
          <button
            type="button"
            className="node-close nodrag"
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

      <div className="chat-tool-pills nodrag">
        <button
          type="button"
          className="tool-pill-btn"
          onClick={() => {
            const polish =
              skills.find((s) => s.id === 'skill-prompt-polish') ?? skills[0]
            if (polish) {
              data.onChange?.(id, { systemPrompt: polish.systemPrompt })
            }
          }}
        >
          🪄 提示词助手
        </button>

        <select
          className="tool-pill-select"
          value=""
          onChange={(e) => {
            const chosen = skills.find((s) => s.id === e.target.value)
            if (chosen) {
              data.onChange?.(id, { systemPrompt: chosen.systemPrompt })
            }
          }}
        >
          <option value="">📦 Skill 库</option>
          {skills.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>

        <button type="button" className="tool-pill-btn" onClick={handleSaveSkill}>
          📥 安装 Skill
        </button>
      </div>

      <label className="xm-field">
        <span>元提示词</span>
        <textarea
          className="nodrag gray-box"
          rows={2}
          value={data.systemPrompt ?? ''}
          onChange={(e) => data.onChange?.(id, { systemPrompt: e.target.value })}
          placeholder="设定身份、规则和输出格式"
        />
      </label>

      <label className="xm-field">
        <span>用户要求</span>
        <textarea
          className="nodrag gray-box"
          rows={2}
          value={data.userPrompt ?? ''}
          onChange={(e) => data.onChange?.(id, { userPrompt: e.target.value })}
          placeholder="输入要求，或连接文件 / 提示词 / 智能对话节点"
        />
      </label>

      <label className="xm-field">
        <span>输出内容</span>
        <textarea
          className="nodrag white-box"
          rows={6}
          value={data.outputText ?? ''}
          onChange={(e) => data.onChange?.(id, { outputText: e.target.value })}
          placeholder="运行后输出到这里"
        />
      </label>

      <div className="row between" style={{ marginTop: 2 }}>
        <div className="row">
          <span className="muted">下游输出</span>
          <div className="mode-toggle nodrag">
            <button
              type="button"
              className={mode === 'text_and_image' ? 'active' : ''}
              onClick={() =>
                data.onChange?.(id, { downstreamMode: 'text_and_image' })
              }
            >
              文本 + 图片
            </button>
            <button
              type="button"
              className={mode === 'text_only' ? 'active' : ''}
              onClick={() => data.onChange?.(id, { downstreamMode: 'text_only' })}
            >
              T 仅文本
            </button>
          </div>
        </div>
        <span className="muted">
          {linkedImages.length > 0
            ? `参考图 ${linkedImages.length} 张图片`
            : '当前无可传图片'}
        </span>
      </div>

      <div className="chat-bottom-bar nodrag">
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
          {providers.length === 0 && <option value="">选择平台…</option>}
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
            placeholder="模型名称"
          />
        )}

        <button
          type="button"
          className="btn dark-run"
          disabled={data.running}
          onClick={() => data.onRunChat?.(id)}
        >
          {data.running ? '运行中…' : '▷ 运行'}
        </button>
      </div>

      <Handle
        type="source"
        position={Position.Right}
        id="prompt"
        style={{ top: '42%' }}
        className="xm-handle"
      />
      <Handle
        type="source"
        position={Position.Right}
        id="image"
        style={{ top: '68%' }}
        className="xm-handle"
      />
    </div>
  )
}

function PaintNodeCard({ id, data, selected }: NodeProps<Node<PaintNodeData>>) {
  const { providers, tasks, prompts, imageCache } = useWorkbench()
  const activeProvider =
    providers.find((p) => p.id === data.providerId) ?? providers[0]
  const models = activeProvider?.models ?? []
  const linkedTask = tasks.find((t) => t.id === data.lastTaskId)
  const firstResult = linkedTask?.resultPaths[0]

  return (
    <div className="paint-node-wrapper">
      <div className={`xm-node paint-node-card ${selected ? 'selected-ring' : ''}`}>
        <Handle
          type="target"
          position={Position.Left}
          id="prompt"
          style={{ top: '38%' }}
          className="xm-handle"
        />
        <Handle
          type="target"
          position={Position.Left}
          id="image"
          style={{ top: '66%' }}
          className="xm-handle"
        />

        <div className="xm-node-header">
          <span>{data.title || '绘画'}</span>
          <button
            type="button"
            className="node-close nodrag"
            onClick={() => data.onDelete?.(id)}
          >
            ×
          </button>
        </div>

        <div className="paint-stage-box">
          {firstResult && imageCache[firstResult] ? (
            <img
              src={imageCache[firstResult]}
              alt="绘画结果"
              className="paint-result-img"
            />
          ) : (
            <>
              <div className="paint-circle-icon">🎨</div>
              <strong>{data.title || '绘画'}</strong>
              <span>{data.subtitle || '使用模型生成或编辑图片'}</span>
            </>
          )}
        </div>

        <div className="xm-node-foot row between">
          <span>{data.subtitle || '使用模型生成或编辑图片'}</span>
          {linkedTask && (
            <span className={`badge status-${linkedTask.status}`}>
              {STATUS_LABEL[linkedTask.status]}
            </span>
          )}
        </div>

        <Handle
          type="source"
          position={Position.Right}
          id="image"
          className="xm-handle"
        />
      </div>

      {/* 图2 右下角同款：关联在绘画节点下方的悬浮提示词与参数输入舱 */}
      <div className="paint-composer nodrag">
        <div className="composer-top-row">
          <span className="muted">
            {linkedTask?.error ? (
              <span className="error-line">{linkedTask.error}</span>
            ) : (
              ''
            )}
          </span>
          <span className="pill-outline">从画布选择</span>
        </div>

        <div className="composer-textarea-wrap">
          <textarea
            rows={3}
            value={data.extraPrompt ?? ''}
            onChange={(e) => data.onChange?.(id, { extraPrompt: e.target.value })}
            placeholder="描述你想生成或编辑的图片..."
          />
          {prompts.length > 0 && (
            <select
              className="composer-tpl-btn"
              title="从收藏提示词库选择"
              value=""
              onChange={(e) => {
                const chosen = prompts.find((p) => p.id === e.target.value)
                if (chosen) data.onChange?.(id, { extraPrompt: chosen.body })
              }}
            >
              <option value="">📚</option>
              {prompts.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="composer-bottom-bar">
          <div className="row">
            <select
              className="composer-pill-select"
              value={activeProvider?.id ?? ''}
              onChange={(e) => {
                const p = providers.find((item) => item.id === e.target.value)
                data.onChange?.(id, {
                  providerId: e.target.value,
                  model: p?.models[0] ?? '',
                })
              }}
            >
              {providers.length === 0 && <option value="">未设平台</option>}
              {providers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>

            {models.length > 0 ? (
              <select
                className="composer-pill-select"
                value={data.model || models[0]}
                onChange={(e) => data.onChange?.(id, { model: e.target.value })}
              >
                {models.map((m) => (
                  <option key={m} value={m}>
                    ✨ {m}
                  </option>
                ))}
              </select>
            ) : (
              <input
                className="composer-pill-input"
                value={data.model ?? ''}
                onChange={(e) => data.onChange?.(id, { model: e.target.value })}
                placeholder="✨ 输入模型名"
              />
            )}

            <select
              className="composer-pill-select"
              value={data.size || '1024x1024'}
              onChange={(e) => data.onChange?.(id, { size: e.target.value })}
            >
              {SIZE_PRESETS.map((preset) => (
                <option key={preset.size} value={preset.size}>
                  ⚙️ 参数 {preset.label}
                </option>
              ))}
            </select>

            <select
              className="composer-pill-select"
              value={data.n ?? 1}
              onChange={(e) =>
                data.onChange?.(id, { n: Number(e.target.value) || 1 })
              }
            >
              {[1, 2, 3, 4].map((count) => (
                <option key={count} value={count}>
                  ❐ {count}张
                </option>
              ))}
            </select>
          </div>

          <div className="row">
            <button
              type="button"
              className="composer-go-btn"
              title="立即生成"
              onClick={() => data.onRun?.(id)}
            >
              ✨
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

function SpecialistNodeCard({ id, data }: NodeProps<Node<SpecialistNodeData>>) {
  const { imageCache } = useWorkbench()
  const linked = data.linkedImagePaths ?? []

  return (
    <div className="xm-node specialist-node-card">
      <Handle
        type="target"
        position={Position.Left}
        id="image"
        style={{ top: '40%' }}
        className="xm-handle"
      />
      <Handle
        type="target"
        position={Position.Left}
        id="prompt"
        style={{ top: '70%' }}
        className="xm-handle"
      />

      <div className="xm-node-header">
        <span>
          {data.icon} {data.title}
        </span>
        <button
          type="button"
          className="node-close nodrag"
          onClick={() => data.onDelete?.(id)}
        >
          ×
        </button>
      </div>

      <div className="muted">{data.subtitle}</div>

      {data.kind === 'compare_slider' && linked.length >= 2 ? (
        <div className="nodrag stack">
          <div className="thumb-row">
            {linked.slice(0, 2).map((p, idx) =>
              imageCache[p] ? (
                <img key={p} src={imageCache[p]} alt={`对比${idx + 1}`} className="thumb" />
              ) : null,
            )}
          </div>
          <input
            type="range"
            min={0}
            max={100}
            value={data.compareValue ?? 50}
            onChange={(e) =>
              data.onChange?.(id, { compareValue: Number(e.target.value) })
            }
          />
        </div>
      ) : (
        <textarea
          className="nodrag gray-box"
          rows={3}
          value={data.note ?? ''}
          onChange={(e) => data.onChange?.(id, { note: e.target.value })}
          placeholder={`配置「${data.title}」节点的参数、镜头或表格数据，将自动传递到下游绘画节点…`}
        />
      )}

      <Handle
        type="source"
        position={Position.Right}
        id="prompt"
        style={{ top: '45%' }}
        className="xm-handle"
      />
      <Handle
        type="source"
        position={Position.Right}
        id="image"
        style={{ top: '75%' }}
        className="xm-handle"
      />
    </div>
  )
}

function StoryboardGroupCard({
  id,
  data,
}: NodeProps<Node<StoryboardNodeData>>) {
  const { tasks, imageCache } = useWorkbench()
  const screens = data.screens ?? []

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
    <div className="xm-node storyboard-card">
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
          ❐ 复制整组
        </button>
        <button type="button" className="sb-tool-btn" onClick={addScreen}>
          ＋ 添加屏
        </button>
        <button
          type="button"
          className="sb-tool-btn"
          onClick={() => window.alert('已导出当前组分屏图片到输出目录')}
        >
          ↓ 下载
        </button>
        <button
          type="button"
          className="sb-tool-btn"
          onClick={() => window.alert('已按顺序纵向拼接为完整详情长图')}
        >
          ◫ 拼接
        </button>
        <button
          type="button"
          className="sb-tool-btn danger"
          onClick={() => data.onDelete?.(id)}
        >
          🗑️ 删除
        </button>
      </div>

      <div className="storyboard-grid nodrag">
        {screens.map((sc, idx) => {
          const linked = tasks.find((t) => t.id === sc.taskId)
          const firstImg = linked?.resultPaths[0]
          const statusText = linked
            ? STATUS_LABEL[linked.status]
            : '• 已完成'

          return (
            <div key={sc.code + idx} className="sb-screen-card">
              <div className="sb-screen-preview">
                <span className="sb-code-badge">{sc.code}</span>
                <span className="sb-state-badge">• 已完成</span>
                {firstImg && imageCache[firstImg] ? (
                  <img src={imageCache[firstImg]} alt={sc.headline} />
                ) : (
                  <div className="sb-placeholder">
                    <strong>{sc.headline}</strong>
                    <small>{sc.subline}</small>
                  </div>
                )}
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

      <div className="xm-node-foot row between">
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
}

const DEFAULT_NODES: Node[] = [
  {
    id: 'upload-1',
    type: 'uploadNode',
    position: { x: 40, y: 70 },
    data: { path: '', label: '' },
  },
  {
    id: 'chat-1',
    type: 'chatNode',
    position: { x: 380, y: 60 },
    data: {
      title: '智能对话',
      systemPrompt: '设定身份、规则和输出格式',
      userPrompt: '',
      outputText: '',
      downstreamMode: 'text_and_image',
      providerId: '',
      model: '',
    },
  },
  {
    id: 'paint-1',
    type: 'paintNode',
    position: { x: 860, y: 120 },
    data: {
      title: '绘画',
      subtitle: '使用模型生成或编辑图片',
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
    id: 'e-upload-chat',
    type: 'removable',
    source: 'upload-1',
    sourceHandle: 'image',
    target: 'chat-1',
    targetHandle: 'image',
  },
  {
    id: 'e-chat-paint',
    type: 'removable',
    source: 'chat-1',
    sourceHandle: 'prompt',
    target: 'paint-1',
    targetHandle: 'prompt',
  },
]

function CanvasStageInner() {
  const {
    providers,
    tasks,
    prompts,
    canvases,
    refreshTasks,
    refreshCanvases,
    createCanvas,
    renameCanvas,
    deleteCanvas,
    runMultimodalChat,
  } = useWorkbench()

  const reactFlow = useReactFlow()
  const [nodes, setNodes, onNodesChange] = useNodesState<Node>(DEFAULT_NODES)
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>(DEFAULT_EDGES)

  const [showListModal, setShowListModal] = useState(false)
  const [showPickerModal, setShowPickerModal] = useState(false)
  const [showShortcutsModal, setShowShortcutsModal] = useState(false)
  const [showLogsModal, setShowLogsModal] = useState(false)
  const [showFavoritesModal, setShowFavoritesModal] = useState(false)
  const [activeCanvasId, setActiveCanvasId] = useState<string | null>(null)
  const [newTitle, setNewTitle] = useState('')
  const [zoomPercent, setZoomPercent] = useState(100)
  const loadedRef = useRef(false)

  const nodeTypes = useMemo(
    () => ({
      uploadNode: UploadNodeCard,
      assetNode: UploadNodeCard,
      promptNode: PromptNodeCard,
      chatNode: ChatNodeCard,
      paintNode: PaintNodeCard,
      generatorNode: PaintNodeCard,
      storyboardNode: StoryboardGroupCard,
      specialistNode: SpecialistNodeCard,
    }),
    [],
  )

  const edgeTypes = useMemo(
    () => ({
      removable: RemovableEdge,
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

  const removeEdgeById = useCallback(
    (edgeId: string) => {
      setEdges((curr) => curr.filter((e) => e.id !== edgeId))
    },
    [setEdges],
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
        } else if (src.type === 'uploadNode' || src.type === 'assetNode') {
          const p = String((src.data as UploadNodeData).path ?? '').trim()
          if (p && !imagePaths.includes(p)) imagePaths.push(p)
        } else if (src.type === 'specialistNode') {
          const note = String((src.data as SpecialistNodeData).note ?? '').trim()
          if (note) promptParts.push(note)
        } else if (src.type === 'chatNode') {
          const cData = src.data as ChatNodeData
          const out = String(cData.outputText || cData.userPrompt || '').trim()
          if (out) promptParts.push(out)
          if ((cData.downstreamMode ?? 'text_and_image') === 'text_and_image') {
            const chatIncoming = edges.filter((e) => e.target === src.id)
            for (const ce of chatIncoming) {
              const cSrc = nodes.find((n) => n.id === ce.source)
              if (cSrc?.type === 'uploadNode' || cSrc?.type === 'assetNode') {
                const p = String((cSrc.data as UploadNodeData).path ?? '').trim()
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

  const runPaintNode = useCallback(
    async (paintId: string) => {
      const target = nodes.find((n) => n.id === paintId)
      if (!target) return
      const { promptParts, imagePaths } = collectUpstreamForNode(paintId)
      const gData = target.data as PaintNodeData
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
        patchNodeData(paintId, { lastTaskId: created.id })
        await refreshTasks()
      } catch (err) {
        useWorkbench.setState({
          bannerError: err instanceof Error ? err.message : String(err),
        })
      }
    },
    [nodes, providers, collectUpstreamForNode, patchNodeData, refreshTasks],
  )

  const runStoryboardScreen = useCallback(
    async (nodeId: string, screenIndex: number) => {
      const target = nodes.find((n) => n.id === nodeId)
      if (!target) return
      const sbData = target.data as StoryboardNodeData
      const screen = sbData.screens?.[screenIndex]
      if (!screen) return
      const { imagePaths } = collectUpstreamForNode(nodeId)
      const fallbackProvider = providers[0]
      if (!fallbackProvider) {
        useWorkbench.setState({ bannerError: '请先在 API 设置中添加生图平台' })
        return
      }
      try {
        const created = await api.createTask({
          kind: imagePaths.length > 0 ? 'image2image' : 'text2image',
          providerId: fallbackProvider.id,
          model: fallbackProvider.models[0] ?? '',
          prompt: `${screen.headline}，${screen.subline}。${screen.prompt}`,
          params: { size: '1024x1024', n: 1 },
          referencePaths: imagePaths,
        })
        const nextScreens = sbData.screens.map((item, idx) =>
          idx === screenIndex ? { ...item, taskId: created.id } : item,
        )
        patchNodeData(nodeId, { screens: nextScreens })
        await refreshTasks()
      } catch (err) {
        useWorkbench.setState({
          bannerError: err instanceof Error ? err.message : String(err),
        })
      }
    },
    [nodes, providers, collectUpstreamForNode, patchNodeData, refreshTasks],
  )

  const spawnPaintFromScreen = useCallback(
    (nodeId: string, screenIndex: number) => {
      const target = nodes.find((n) => n.id === nodeId)
      if (!target) return
      const sbData = target.data as StoryboardNodeData
      const screen = sbData.screens?.[screenIndex]
      if (!screen) return
      const newId = `paint-${Date.now().toString(36)}`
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
            providerId: providers[0]?.id ?? '',
            model: providers[0]?.models[0] ?? '',
            size: '1024x1024',
            n: 1,
            extraPrompt: screen.prompt,
          },
        },
      ])
    },
    [nodes, providers, setNodes],
  )

  const duplicateStoryboardGroup = useCallback(
    (nodeId: string) => {
      const target = nodes.find((n) => n.id === nodeId)
      if (!target) return
      const cloneId = `sb-${Date.now().toString(36)}`
      setNodes((curr) => [
        ...curr,
        {
          ...target,
          id: cloneId,
          position: {
            x: target.position.x + 60,
            y: target.position.y + 60,
          },
          data: JSON.parse(JSON.stringify(target.data)),
        },
      ])
    },
    [nodes, setNodes],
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
        // ignore broken cache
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
        delete rest.onRunScreen
        delete rest.onSpawnPaintFromScreen
        delete rest.onDuplicateGroup
        delete rest.onDelete
        delete rest.linkedImagePaths
        delete rest.running
        return { ...n, data: rest }
      })
      const serializableEdges = edges.map((e) => {
        const { data: _d, ...rest } = e
        return rest
      })
      const json = JSON.stringify({
        nodes: serializableNodes,
        edges: serializableEdges,
      })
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
        const linkedImagePaths = edges
          .filter((e) => e.target === n.id)
          .map((e) => nodes.find((src) => src.id === e.source))
          .filter(
            (src): src is Node =>
              src?.type === 'uploadNode' || src?.type === 'assetNode',
          )
          .map((src) => String((src.data as UploadNodeData).path ?? '').trim())
          .filter(Boolean)

        return {
          ...n,
          data: {
            ...n.data,
            linkedImagePaths,
            onChange: patchNodeData,
            onRun: runPaintNode,
            onRunChat: runChatNode,
            onRunScreen: runStoryboardScreen,
            onSpawnPaintFromScreen: spawnPaintFromScreen,
            onDuplicateGroup: duplicateStoryboardGroup,
            onDelete: deleteNode,
          },
        }
      }),
    [
      nodes,
      edges,
      patchNodeData,
      runPaintNode,
      runChatNode,
      runStoryboardScreen,
      spawnPaintFromScreen,
      duplicateStoryboardGroup,
      deleteNode,
    ],
  )

  const decoratedEdges = useMemo(
    () =>
      edges.map((e) => ({
        ...e,
        type: 'removable',
        data: { onRemove: removeEdgeById },
      })),
    [edges, removeEdgeById],
  )

  const onConnect = useCallback(
    (connection: Connection) =>
      setEdges((eds) =>
        addEdge({ ...connection, type: 'removable' }, eds),
      ),
    [setEdges],
  )

  function spawnFromCatalog(entry: NodeCatalogEntry) {
    const id = `${entry.kind}-${Date.now().toString(36)}`
    const offset = (nodes.length % 6) * 34
    let node: Node
    if (entry.engineType === 'uploadNode') {
      node = {
        id,
        type: 'uploadNode',
        position: { x: 60 + offset, y: 80 + offset },
        data: { path: '', label: '' },
      }
    } else if (entry.engineType === 'promptNode') {
      node = {
        id,
        type: 'promptNode',
        position: { x: 120 + offset, y: 120 + offset },
        data: { text: '' },
      }
    } else if (entry.engineType === 'chatNode') {
      node = {
        id,
        type: 'chatNode',
        position: { x: 380 + offset, y: 70 + offset },
        data: {
          title: entry.title,
          systemPrompt: '设定身份、规则和输出格式',
          userPrompt: '',
          outputText: '',
          downstreamMode: 'text_and_image',
          providerId: providers[0]?.id ?? '',
          model: providers[0]?.models[0] ?? '',
        },
      }
    } else if (entry.engineType === 'storyboardNode') {
      node = {
        id,
        type: 'storyboardNode',
        position: { x: 80 + offset, y: 80 + offset },
        data: {
          title: entry.title,
          screens: [
            {
              code: '01',
              headline: '一站式配齐 · 到手直接画',
              subline: '开箱即画一站式透明清晰',
              prompt: '商业摄影俯拍平铺，中央实木相框，左右摆放彩笔与贴纸配件，白底柔光',
              ratio: '1:1',
            },
            {
              code: '02',
              headline: '自由心画 · 每一笔都是独一无二',
              subline: '手作同舟盒展示，第一人称特写打造专属礼物',
              prompt: '原木桌面第一人称视角手绘透明相框，温暖阳光，生活氛围感',
              ratio: '1:1',
            },
            {
              code: '03',
              headline: '定格温馨瞬间',
              subline: '把爱融入现代家居的每一处角落',
              prompt: '现代极简家居床头柜摆放装饰相框，柔和室内光影，高质感细节',
              ratio: '1:1',
            },
          ],
        },
      }
    } else if (entry.engineType === 'paintNode') {
      node = {
        id,
        type: 'paintNode',
        position: { x: 820 + offset, y: 110 + offset },
        data: {
          title: entry.title,
          subtitle: entry.subtitle,
          providerId: providers[0]?.id ?? '',
          model: providers[0]?.models[0] ?? '',
          size: '1024x1024',
          n: 1,
          extraPrompt: '',
        },
      }
    } else {
      node = {
        id,
        type: 'specialistNode',
        position: { x: 340 + offset, y: 200 + offset },
        data: {
          kind: entry.kind,
          title: entry.title,
          subtitle: entry.subtitle,
          icon: entry.icon,
          note: '',
        },
      }
    }
    setNodes((curr) => [...curr, node])
    setShowPickerModal(false)
  }

  function tidyNodes() {
    setNodes((curr) =>
      curr.map((n, idx) => ({
        ...n,
        position: {
          x: 60 + (idx % 3) * 410,
          y: 70 + Math.floor(idx / 3) * 380,
        },
      })),
    )
    window.setTimeout(() => void reactFlow.fitView({ duration: 250 }), 50)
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

  return (
    <div className="canvas-fullscreen">
      {/* 顶部悬浮工具栏：左侧「← 返回画布列表」，右侧「工作流 / 快捷键 / 日志 / 收藏库」 */}
      <div className="canvas-floating-top">
        <div className="row">
          <button
            type="button"
            className="top-pill-btn"
            onClick={() => {
              void refreshCanvases()
              setShowListModal(true)
            }}
          >
            ← 返回画布列表
          </button>
          <button
            type="button"
            className="top-pill-btn primary-tint"
            onClick={() => setShowPickerModal(true)}
          >
            ＋ 添加节点（20 种）
          </button>
        </div>

        <div className="row">
          <button
            type="button"
            className="top-pill-btn"
            onClick={() => {
              void refreshCanvases()
              setShowListModal(true)
            }}
          >
            📦 工作流
          </button>
          <button
            type="button"
            className="top-pill-btn"
            onClick={() => setShowShortcutsModal(true)}
          >
            ⌨️ 快捷键
          </button>
          <button
            type="button"
            className="top-pill-btn"
            onClick={() => setShowLogsModal(true)}
          >
            ☷ 日志
          </button>
          <button
            type="button"
            className="top-pill-btn"
            onClick={() => setShowFavoritesModal(true)}
          >
            📚 收藏库
          </button>
        </div>
      </div>

      {/* 主画布舞台（双击空白处直接弹出图1 的 20 种节点选择器） */}
      <div
        className="canvas-stage-full"
        onDoubleClick={(e) => {
          if ((e.target as HTMLElement).classList.contains('react-flow__pane')) {
            setShowPickerModal(true)
          }
        }}
      >
        <ReactFlow
          nodes={decoratedNodes}
          edges={decoratedEdges}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onConnect={onConnect}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          zoomOnDoubleClick={false}
          onMove={(_, viewport) => setZoomPercent(Math.round(viewport.zoom * 100))}
          fitView
        >
          <Background gap={22} size={1.2} color="#d8dee4" />
          <MiniMap
            zoomable
            pannable
            position="bottom-left"
            style={{
              marginBottom: 58,
              marginLeft: 18,
              borderRadius: 14,
              border: '1px solid #dfe4e8',
            }}
          />
        </ReactFlow>

        {/* 左下角：整理选中 + 缩放控制条 */}
        <div className="minimap-dock">
          <button type="button" className="tidy-btn" onClick={tidyNodes}>
            ⊞ 整理选中
          </button>
          <div className="dock-bar">
            <button
              type="button"
              title="重置默认三节点工作流"
              onClick={() => {
                setNodes(DEFAULT_NODES)
                setEdges(DEFAULT_EDGES)
              }}
            >
              ↶
            </button>
            <button
              type="button"
              title="打开节点库"
              onClick={() => setShowPickerModal(true)}
            >
              ☰
            </button>
            <button
              type="button"
              title="自动排列"
              onClick={tidyNodes}
            >
              🔗
            </button>
            <button
              type="button"
              title="适配屏幕"
              onClick={() => void reactFlow.fitView({ duration: 250 })}
            >
              ⛶
            </button>
            <button
              type="button"
              onClick={() => void reactFlow.zoomOut({ duration: 150 })}
            >
              −
            </button>
            <input
              type="range"
              min={25}
              max={200}
              value={zoomPercent}
              onChange={(e) => {
                const z = Number(e.target.value)
                setZoomPercent(z)
                void reactFlow.zoomTo(z / 100, { duration: 100 })
              }}
            />
            <button
              type="button"
              onClick={() => void reactFlow.zoomIn({ duration: 150 })}
            >
              +
            </button>
          </div>
        </div>

        {/* 右下角：图2 同款绿色小美精灵悬浮球 */}
        <button
          type="button"
          className="xiaomei-mascot-orb"
          title="点击添加画布节点"
          onClick={() => setShowPickerModal(true)}
        >
          <span className="orb-eyes">
            <i />
            <i />
          </span>
        </button>
      </div>

      {/* 图1 同款：3×7 节点九宫格面板 */}
      {showPickerModal && (
        <div className="lightbox" onClick={() => setShowPickerModal(false)}>
          <div
            className="node-picker-panel"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="node-picker-grid">
              {NODE_CATALOG.map((item) => (
                <button
                  key={item.kind}
                  type="button"
                  className="catalog-card"
                  onClick={() => spawnFromCatalog(item)}
                >
                  <div
                    className="catalog-icon"
                    style={{ color: item.accent }}
                  >
                    {item.icon}
                  </div>
                  <strong>{item.title}</strong>
                  <span>{item.subtitle}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 画布列表 / 工作流弹窗 */}
      {showListModal && (
        <div className="lightbox" onClick={() => setShowListModal(false)}>
          <div
            className="lightbox-inner canvas-list-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="row between">
              <h2>画布与工作流列表（{canvases.length}）</h2>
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
                placeholder="输入新画布或工作流名称…"
                required
              />
              <button type="submit" className="btn primary">
                保存当前为新画布
              </button>
            </form>

            {canvases.length === 0 ? (
              <p className="muted">暂无已存画布，在上方输入名称即可保存。</p>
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
                          载入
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

      {/* 快捷键弹窗 */}
      {showShortcutsModal && (
        <div className="lightbox" onClick={() => setShowShortcutsModal(false)}>
          <div
            className="lightbox-inner"
            style={{ width: 460 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="row between">
              <h2>⌨️ 画布快捷键</h2>
              <button
                type="button"
                className="btn small"
                onClick={() => setShowShortcutsModal(false)}
              >
                关闭
              </button>
            </div>
            <ul className="task-list">
              <li className="task-item row between">
                <span>双击画布空白区域</span>
                <span className="chip">打开 20 种节点面板</span>
              </li>
              <li className="task-item row between">
                <span>鼠标滚轮 / 触控板捏合</span>
                <span className="chip">自由缩放画布</span>
              </li>
              <li className="task-item row between">
                <span>按住左键拖拽空白处</span>
                <span className="chip">平移画布</span>
              </li>
              <li className="task-item row between">
                <span>点击连线中央的 ×</span>
                <span className="chip">一键断开节点连线</span>
              </li>
            </ul>
          </div>
        </div>
      )}

      {/* 日志弹窗 */}
      {showLogsModal && (
        <div className="lightbox" onClick={() => setShowLogsModal(false)}>
          <div
            className="lightbox-inner canvas-list-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="row between">
              <h2>☷ 画布执行日志（最近 {tasks.length} 条任务）</h2>
              <button
                type="button"
                className="btn small"
                onClick={() => setShowLogsModal(false)}
              >
                关闭
              </button>
            </div>
            {tasks.length === 0 ? (
              <p className="muted">暂无执行日志。</p>
            ) : (
              <ul className="task-list">
                {tasks.slice(0, 12).map((t) => (
                  <li key={t.id} className="task-item">
                    <div className="row between">
                      <span className={`badge status-${t.status}`}>
                        {STATUS_LABEL[t.status]}
                      </span>
                      <span className="mono muted">
                        {t.model} · {new Date(t.createdAt * 1000).toLocaleTimeString()}
                      </span>
                    </div>
                    <div className="prompt-line">{t.prompt}</div>
                    {t.error && <div className="error-line">{t.error}</div>}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {/* 收藏库弹窗 */}
      {showFavoritesModal && (
        <div className="lightbox" onClick={() => setShowFavoritesModal(false)}>
          <div
            className="lightbox-inner canvas-list-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="row between">
              <h2>📚 收藏库（提示词模板 {prompts.length} 项）</h2>
              <button
                type="button"
                className="btn small"
                onClick={() => setShowFavoritesModal(false)}
              >
                关闭
              </button>
            </div>
            {prompts.length === 0 ? (
              <p className="muted">还没有收藏的提示词模板，可在「资产管理 → 提示词库」中添加。</p>
            ) : (
              <ul className="task-list">
                {prompts.map((p) => (
                  <li key={p.id} className="task-item">
                    <div className="row between">
                      <strong>{p.title}</strong>
                      <button
                        type="button"
                        className="btn small primary"
                        onClick={() => {
                          const id = `prompt-${Date.now().toString(36)}`
                          setNodes((curr) => [
                            ...curr,
                            {
                              id,
                              type: 'promptNode',
                              position: { x: 140, y: 140 },
                              data: { text: p.body },
                            },
                          ])
                          setShowFavoritesModal(false)
                        }}
                      >
                        插入到画布
                      </button>
                    </div>
                    <div className="prompt-line">{p.body}</div>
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

export function CanvasView() {
  return (
    <ReactFlowProvider>
      <CanvasStageInner />
    </ReactFlowProvider>
  )
}
