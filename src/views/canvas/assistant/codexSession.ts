import type { RunWorkflow } from '../workflow/canvasWorkflowRun'
import { invoke } from '@tauri-apps/api/core'
import type { Node } from '@xyflow/react'
import type { CanvasRequest, RequestNodeRun } from './canvasMcpTools'
import type { CodexImageSelection } from './CanvasCodexImages'

export type CodexModel = { model: string; name: string; default: boolean; effort: string; levels: string[] }

export const effortNames: Record<string, string> = {
  none: '关闭',
  minimal: '极低',
  low: '低',
  medium: '中',
  high: '高',
  xhigh: '超高',
  max: '最高',
  ultra: '极致',
  persistent: '持续',
}

export const effortHints: Record<string, string> = {
  none: '跳过深度推理，直接响应',
  minimal: '极速轻度思考，适合简单操作',
  low: '快速响应，轻度规划',
  medium: '均衡速度与思考深度',
  high: '深度分析与多步画布编排',
  xhigh: '复杂任务充分推理',
  max: '最大推理深度，适合疑难任务',
  ultra: '极致推演，耗时较长',
  persistent: '持续深入探索与校验',
}

export interface Props {
  selectedImages: CodexImageSelection[]
  id: string
  title: string
  handle: (request: CanvasRequest, confirm: RequestNodeRun) => unknown
  run: (node: Node) => void
  runWorkflow: RunWorkflow
}

export const modelCacheKey = 'xm.codex.models.v1'
export function cachedModels(): CodexModel[] {
  try {
    const list = JSON.parse(localStorage.getItem(modelCacheKey) || '[]')
    return Array.isArray(list) && list.every(m => typeof m?.model === 'string' &&
      typeof m.name === 'string' && Array.isArray(m.levels) && typeof m.effort === 'string') ? list : []
  } catch { return [] }
}

export interface PanelEvent {
  partial?: boolean
  models?: CodexModel[]
  type: 'models' | 'delta' | 'message' | 'tool' | 'done' | 'closed' | 'error' | 'prediction'
  id?: string
  text?: string
  success?: boolean
  detail?: string
}
export type Message = { id: string; from: 'user' | 'assistant' | 'tool'; text: string }
export type Prediction = { messages: Message[]; model?: string; thumbnails: string[]; draft: string; text: string; partial: boolean }
export type Chat = { id: string; title: string; updated: number }
export type History = { active: string; chats: Chat[]; messages: Message[]; draft: string }
export type Snapshot = { canvasId: string; chatId: string; messages: Message[]; draft: string }

// On remount, wait for the previous editor's final write before reading.
export let writes = Promise.resolve()
export function save(snapshot: Snapshot) {
  const result = writes.then(() => invoke<void>('canvas_codex_save', snapshot))
  writes = result.catch(() => {})
  return result
}

export function conversationContext(messages: Message[]) {
  const context: Message[] = []
  let remaining = 48000
  for (let i = messages.length - 1; i >= 0 && remaining > 0; i--) {
    const message = messages[i]
    if (message.from === 'tool') continue
    const chars = [...message.text]
    context.push({ ...message, text: chars.slice(-remaining).join('') })
    remaining -= chars.length
  }
  return context.reverse()
}

export const actions: Record<string, string> = {
  get_canvas: '读取画布',
  create_node: '创建节点',
  plan_video: '编排视频工作流',
  plan_commerce: '编排电商工作流',
  update_node: '编辑节点',
  connect_nodes: '连接节点',
  run_nodes: '请求批量运行',
  run_node: '请求运行节点',
}

export const suggestions = ['总结当前画布', '整理选中节点的排版', '创建提示词节点并连接到生图节点']
export const predictionKey = 'xm.codex.prediction'
