import { createContext } from 'react'

export type VideoEdit =
  | { kind: 'crop'; x: number; y: number; width: number; height: number }
  | { kind: 'trim' | 'gif'; start: number; end: number }
  | { kind: 'compress'; crf: number }
  | { kind: 'lut'; cube: string }
  | { kind: 'interpolate'; fps: number; credits: number }
  | { kind: 'hd' | 'reverse' | 'audio' }

type VideoEvent = { paths: string[]; labels?: string[] } | { order: 'front' | 'back' }
  | { videoTag: string } | { videoHighlight: boolean }
export const VideoOutput = createContext<(id: string, event: VideoEvent) => void>(() => {})

export function clock(seconds: number) {
  return Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0')
}

export function captureFrame(el: HTMLVideoElement, edge?: number) {
  if (el.seeking || el.readyState < 2 || !el.videoWidth) throw Error('请等待画面加载完成')
  const canvas = document.createElement('canvas')
  const scale = edge ? Math.min(1, edge / Math.max(el.videoWidth, el.videoHeight)) : 1
  canvas.width = Math.max(1, Math.round(el.videoWidth * scale))
  canvas.height = Math.max(1, Math.round(el.videoHeight * scale))
  const ctx = canvas.getContext('2d')
  if (!ctx) throw Error('无法创建截帧画布')
  ctx.drawImage(el, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL(edge ? 'image/jpeg' : 'image/png')
}

// Decode independently so thumbnail seeks never interrupt the main player.
export async function sampleFrames(url: string, count: number, signal: AbortSignal,
  receive: (data: string) => void, thumbnails = false) {
  const el = document.createElement('video')
  el.muted = true
  const wait = (event: string) => new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer)
      el.removeEventListener(event, ready)
      el.removeEventListener('error', fail)
      signal.removeEventListener('abort', fail)
    }
    function ready() { cleanup(); resolve() }
    function fail() { cleanup(); reject(Error('视频帧读取失败，请重新加载')) }
    const timer = setTimeout(fail, 12000)
    el.addEventListener(event, ready)
    el.addEventListener('error', fail)
    signal.addEventListener('abort', fail)
  })
  try {
    const loaded = wait('loadeddata')
    el.src = url
    await loaded
    if (!Number.isFinite(el.duration) || el.duration <= 0) throw Error('无法读取视频时长')
    for (let i = 0; i < count; i++) {
      signal.throwIfAborted()
      if (i > 0) {
        const sought = wait('seeked')
        el.currentTime = (el.duration - Math.min(0.001, el.duration / 2)) * i / (count - 1)
        await sought
      }
      receive(captureFrame(el, thumbnails ? 130 : undefined))
    }
  } finally {
    el.removeAttribute('src')
    el.load()
  }
}
