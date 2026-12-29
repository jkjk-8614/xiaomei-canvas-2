import { type CSSProperties } from 'react'
import { type CanvasVideoInput } from '../../../api'
import { type VideoModeKey } from './canvasVideoOptions'
import { type CanvasNodeResizeData } from '../graph/CanvasNodeResize'
import { type ConnectedInputs, type ModelConfig, type PickCanvasImages } from '../graph/CanvasNodeTools'
import { DEFAULT_COMPOSER_INSETS } from '../graph/canvasNodeData'

export const VIDEO_RESOLUTION_SIZES: Record<string, readonly [string, string]> = {
  '360P': ['640:360', '360:640'],
  '480P': ['854:480', '480:854'],
  '672P': ['1194:672', '672:1194'],
  '720P': ['1280:720', '720:1280'],
  '768P': ['1280:768', '768:1280'],
  '1080P': ['1920:1080', '1080:1920'],
  '2K': ['2560:1440', '1440:2560'],
  '4K': ['3840:2160', '2160:3840'],
}

export const TERMINAL_STATES = ['SUCCEEDED', 'FAILED', 'CANCELED']
export const VIDEO_PROVIDER_REQUIRED = '请先在 API 设置中添加视频生成平台'
export const REFERENCE_BADGES = { image: '图', video: '视频', audio: '音频' } as const
export const currentTimestamp = () => Date.now()

export type VideoRun = { startedAt: number; model: string; providerId?: string; finishedAt?: number }
export type StorageChoice = 'auto' | 'saved' | 'temp6789' | 'publicUrl'

export type VideoNodeData = Record<string, unknown> & CanvasNodeResizeData & {
  title: string
  connected: ConnectedInputs
  upstreamText?: string
  request?: string
  resultPath?: string
  imageModel?: ModelConfig
  textModel?: ModelConfig
  workshopApprovedFrame?: string
  workshopLabels?: import('./workshopMentions').WorkshopImageLabel[]
  workshopRawPrompt?: string
  videoMode?: VideoModeKey | 'reference'
  videoRatio?: string
  videoAspect?: string
  videoResolution?: string
  videoEnhancePrompt?: boolean
  videoLockCamera?: boolean
  videoProductPath?: string | null
  videoWatermark?: boolean
  videoTrustedAssets?: boolean
  videoReferenceSource?: CanvasVideoInput['referenceSource']
  videoUploadToMediaStorage?: boolean
  videoDuration?: number
  flowCount?: number
  flowVideos?: string[]
  videoReference?: string | null
  videoReferences?: string[]
  imageOrder?: string[]
  excludedLinkedPaths?: string[]
  videoKeyframes?: string[]
  onPrepareVideoFrames?: (id: string, both: boolean, patch: Record<string, unknown>) => void
  videoFramesReversed?: boolean
  videoTask?: { providerId: string; id: string; queued?: boolean; workbench?: boolean; signature?: string } | null
  videoRun?: VideoRun
  videoStatus?: string
  videoError?: string | null
  upstreamWaitingLabel?: string
  pendingUpstreamNames?: string[]
  onEnsureUpstream?: () => Promise<{ upstreamText: string; imagePaths: string[]; connected: ConnectedInputs } | null>
  composerInsets?: typeof DEFAULT_COMPOSER_INSETS
  onChange?: (id: string, patch: Record<string, unknown>, undoable?: boolean) => void
  onDelete?: (id: string) => void
  onAddFromResult?: (id: string, x: number, y: number, sourceHandle?: string) => void
  pickCanvasImages?: PickCanvasImages
}

export function aspectGlyphSize(aspect: string): CSSProperties {
  if (aspect === 'auto') return { width: 16, height: 12 }
  const [w, h] = aspect.split(':').map(Number)
  if (!w || !h) return { width: 16, height: 12 }
  const ratio = w / h
  if (ratio >= 1) return { width: 18, height: Math.max(8, Math.round(18 / ratio)) }
  return { width: Math.max(8, Math.round(16 * ratio)), height: 16 }
}

export function aspectGridColumns(count: number): number {
  if (count <= 2) return 2
  if (count === 3 || count === 6) return 3
  if (count === 4 || count >= 7) return 4
  return 5
}

export function formatVideoError(raw: string): { summary: string; detail?: string } {
  const trimmed = raw.trim()
  if (!trimmed) return { summary: '视频生成失败，请检查模型和素材后重试' }
  const jsonStart = trimmed.indexOf('{')
  const jsonEnd = trimmed.lastIndexOf('}')
  if (jsonStart >= 0 && jsonEnd > jsonStart) {
    try {
      const parsed = JSON.parse(trimmed.slice(jsonStart, jsonEnd + 1)) as {
        error?: { message?: string; code?: string } | string
        message?: string
      }
      const message = typeof parsed.error === 'string'
        ? parsed.error
        : parsed.error?.message || parsed.message || ''
      const lower = message.toLowerCase()
      if (lower.includes('not served by this plugin') || lower.includes('model_not_found') || lower.includes('does not exist')) {
        return {
          summary: '当前 API 平台未提供该视频模型，请切换对应平台或可用模型后重试',
          detail: trimmed,
        }
      }
      if (lower.includes('unauthorized') || lower.includes('invalid_api_key') || lower.includes('authentication')) {
        return {
          summary: 'API 密钥无效或权限不足，请在 API 设置中检查密钥',
          detail: trimmed,
        }
      }
      if (lower.includes('rate limit') || lower.includes('quota') || lower.includes('insufficient')) {
        return {
          summary: '当前平台额度不足或触发频率限制，请稍后重试',
          detail: trimmed,
        }
      }
      if (message) {
        const prefix = trimmed.slice(0, jsonStart).replace(/[:：\s]+$/, '')
        return {
          summary: prefix ? `${prefix}：${message}` : message,
          detail: trimmed,
        }
      }
    } catch {
      // 保留原始文本
    }
  }
  return { summary: trimmed }
}

export function videoResultPatch(data: Pick<VideoNodeData, 'videoRun' | 'videoTask'>, status: string, path?: string | null,
  error?: string | null, flowVideos: string[] = []) {
  const missing = status === 'SUCCEEDED' && !path
  const videoStatus = missing ? 'FAILED' : status === 'CANCELLED' ? 'CANCELED' : status
  const finished = TERMINAL_STATES.includes(videoStatus)
  return {
    videoStatus,
    videoError: missing ? '视频任务未返回可播放的文件' : error ?? null,
    ...(finished && data.videoRun && { videoRun: { ...data.videoRun, finishedAt: Date.now() } }),
    ...(videoStatus === 'SUCCEEDED' && path && {
      resultPath: path, flowVideos,
      ...(data.videoTask?.signature && { mediaSignature: data.videoTask.signature }),
    }),
  }
}

export function missingVideoTask(message: string) {
  return /视频任务不存在|未找到[：:]\s*(视频任务|任务 |平台 )|视频任务编号无效/.test(message)
}
