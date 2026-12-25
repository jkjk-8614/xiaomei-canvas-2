import { type ChatUsage } from '../../types'

export const EMPTY_USAGE: ChatUsage = { promptTokens: 0, completionTokens: 0, totalTokens: 0 }

export const DEFAULT_GROUPS = ['小美画布工作区', '小美画布历史', '未分组'] as const
export const GROUP_MAP_KEY = 'xm_deepseek_session_groups_v1'
export const CUSTOM_GROUPS_KEY = 'xm_deepseek_custom_groups_v1'
export const MCP_SERVERS_KEY = 'xm_deepseek_mcp_servers_v1'

export interface McpServerItem {
  id: string
  name: string
  command: string
  enabled: boolean
}

export const DEFAULT_MCP_SERVERS: McpServerItem[] = [
  { id: 'mcp-canvas', name: '小美画布上下文通道', command: 'builtin://xiaomei-canvas', enabled: true },
  { id: 'mcp-assets', name: '本地素材与工作流索引', command: 'builtin://xiaomei-assets', enabled: true },
]

export const SUGGESTIONS = [
  '查看项目状态并整理当前画布素材与工作流',
  '帮我写 5 张天猫主图的分镜脚本，包含标题文案与画面构图',
  '把参考图里的相框换成木质相框，其他保持不变',
  '分析这张商品图的受众痛点，并给出详情页文案结构',
]

export const SLASH_COMMANDS = [
  { cmd: '/主图分镜', desc: '生成 5 屏电商主图分镜与生图提示词' },
  { cmd: '/详情策划', desc: '拆解核心卖点并规划详情页结构' },
  { cmd: '/反推提示词', desc: '根据参考图提取专业摄影与构图提示词' },
  { cmd: '/竞品对比', desc: '对比竞品标题、价格、痛点与视觉策略' },
]

export function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return fallback
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

export function saveJson(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // ignore storage errors
  }
}

export function compactRelativeTime(seconds: number, nowMs: number): string {
  const diff = Math.max(0, Math.floor(nowMs / 1000) - seconds)
  if (diff < 60) return '刚刚'
  if (diff < 3600) return `${Math.floor(diff / 60)}分`
  if (diff < 86400) return `${Math.floor(diff / 3600)}时`
  if (diff < 86400 * 30) return `${Math.floor(diff / 86400)}天`
  if (diff < 86400 * 365) return `${Math.floor(diff / 86400 / 30)}个月`
  return `${Math.floor(diff / 86400 / 365)}年`
}

export function formatMonthDayTime(seconds: number): string {
  const date = new Date(seconds * 1000)
  const m = date.getMonth() + 1
  const d = date.getDate()
  const hh = String(date.getHours()).padStart(2, '0')
  const mm = String(date.getMinutes()).padStart(2, '0')
  return `${m}月${d}日 ${hh}:${mm}`
}

export function formatTokens(count: number): string {
  if (count >= 1000) return `${(count / 1000).toFixed(1)}K`
  return String(count)
}
