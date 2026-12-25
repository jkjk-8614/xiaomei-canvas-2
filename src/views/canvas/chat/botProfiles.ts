

export type BotAvatarId = 'star' | 'spark' | 'palette' | 'camera' | 'compass' | 'gem'

export interface CanvasBotProfile {
  id: string
  name: string
  role: string
  badge?: string
  avatar: BotAvatarId
  color: string
  systemPrompt: string
  style: string
  chatProviderId: string
  chatModel: string
  imageProviderId: string
  imageModel: string
  skillIds: string[]
  memories: Array<{ id: string; text: string; source: string }>
  archived?: boolean
  isManager?: boolean
}

export interface BotChatMessage {
  id: string
  role: 'user' | 'assistant'
  text: string
  imageCount?: number
  createdAt: number
}

export interface BotSession {
  id: string
  title: string
  messages: BotChatMessage[]
}

const BOTS_STORAGE_KEY = 'xm_canvas_bots_v1'
export const PROJECT_MEMORY_KEY = 'xm_canvas_project_memory_v1'

export const AVATAR_OPTIONS: Array<{ id: BotAvatarId; label: string; glyph: string }> = [
  { id: 'star', label: 'star', glyph: '★' },
  { id: 'spark', label: 'spark', glyph: '✦' },
  { id: 'palette', label: 'palette', glyph: '◈' },
  { id: 'camera', label: 'camera', glyph: '◎' },
  { id: 'compass', label: 'compass', glyph: '❖' },
  { id: 'gem', label: 'gem', glyph: '◆' },
]

export const PERMISSION_LIST = [
  'bot.create',
  'bot.edit',
  'bot.archive',
  'canvas.read',
  'canvas.create_node',
  'canvas.update_node',
  'canvas.connect_edge',
  'canvas.run_node',
  'asset.read',
  'skill.use',
  'memory.remember',
  'memory.forget',
]

export const ASPECT_RATIOS = [
  '1:1', '2:3', '3:2', '3:4', '4:3',
  '9:16', '16:9', '21:9', '适配输入', '自定义',
]

export const DEFAULT_MANAGER_BOT: CanvasBotProfile = {
  id: 'bot_manager',
  name: '小美总管理',
  role: '总管理 Bot：自然语言创建与管理永久 Bot、协调任务委派与画布执行',
  badge: '总管理',
  avatar: 'star',
  color: '#1b6d54',
  systemPrompt:
    '你是小美画布的默认总管理 Bot。职责：直接响应日常视觉策划咨询、画布结构分析、提示词优化与多步骤生图拆解，回答务实清晰。',
  style: '沉稳、清晰、务实，先明确边界与步骤再推进任务。',
  chatProviderId: '',
  chatModel: '',
  imageProviderId: '',
  imageModel: '',
  skillIds: [],
  memories: [],
  isManager: true,
}

export function loadBots(): CanvasBotProfile[] {
  try {
    const raw = localStorage.getItem(BOTS_STORAGE_KEY)
    if (!raw) return [DEFAULT_MANAGER_BOT]
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed) || parsed.length === 0) return [DEFAULT_MANAGER_BOT]
    return parsed
  } catch {
    return [DEFAULT_MANAGER_BOT]
  }
}

export function saveBots(bots: CanvasBotProfile[]) {
  try {
    localStorage.setItem(BOTS_STORAGE_KEY, JSON.stringify(bots))
  } catch {
    // ignore storage errors
  }
}

export function avatarGlyph(id: BotAvatarId): string {
  return AVATAR_OPTIONS.find((a) => a.id === id)?.glyph ?? '★'
}
