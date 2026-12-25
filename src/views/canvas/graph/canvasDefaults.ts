import { type TaskStatus } from '../../../types'

export const EMPTY_GROUP_SIZE = { width: 340, height: 286 }
export const RENDER_RESULT_WIDTH = 440
export const EXPANSION_TASK_WIDTH = 400
export const PAINT_FAILURE_WIDTH = 400
export const EXPANSION_TASK_HEIGHT = 168
export const LAYER_OUTPUT_SIZE = { width: 980, height: 680 }
export const LAYER_EXTRACT_SIZE = { width: 280, height: 360 }
export const LAYER_OUTPUT_MINIMUM = [720, 480] as const
export const LAYER_OUTPUT_GAP = 140
export const PROMPT_LLM_MINIMUM = [260, 490] as const
export const CHAT_SYSTEM_PLACEHOLDER = '设定身份、规则和输出格式'

export const STATUS_LABEL: Record<TaskStatus, string> = {
  queued: '排队中',
  running: '生成中',
  succeeded: '已完成',
  failed: '失败',
  cancelled: '已取消',
}
