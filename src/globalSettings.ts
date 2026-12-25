import { create } from 'zustand'
import type { Task } from './types'
import { loadCanvasNavPrefs, saveCanvasNavPrefs, type CanvasNavPrefs } from './views/canvas/canvasNavHelpers'

export const currentControls = {
  box: false, ctrlBox: true, wheelPan: false, ctrlZoom: true,
  shiftPan: true, rightPan: false, spacePan: true,
}
export const classicControls = { ...currentControls, box: true, ctrlBox: false, wheelPan: true, rightPan: true }
export const tones = { crystal: '水晶', drop: '水滴', chimes: '风铃', ding: '叮' }
type Tone = keyof typeof tones | 'custom'
const defaults = {
  ...currentControls, scheme: '当前画布', gap: 22, dot: 1, cards: false, compact: false,
  success: false, failure: false, backgroundOnly: false, volume: 60, tone: 'crystal' as Tone,
}
type Settings = typeof defaults
const key = 'xm_global_settings_v1'
const audioKey = 'xm_custom_alert_v1'
function readSettings(): Settings {
  try {
    const saved = JSON.parse(localStorage.getItem(key) || '{}')
    const next = { ...defaults }
    for (const name of Object.keys(defaults) as (keyof Settings)[]) {
      if (typeof saved[name] === typeof defaults[name]) Object.assign(next, { [name]: saved[name] })
    }
    return next
  } catch { return defaults }
}
export const useSettings = create<Settings>(() => readSettings())
export const useNavSettings = create<CanvasNavPrefs>(() => loadCanvasNavPrefs())
export function toggleNavPref(name: keyof CanvasNavPrefs) {
  useNavSettings.setState(prev => ({ [name]: !prev[name] }))
  saveCanvasNavPrefs(useNavSettings.getState())
}
export function changeSettings(patch: Partial<Settings>) {
  const next = { ...useSettings.getState(), ...patch }
  localStorage.setItem(key, JSON.stringify(next))
  useSettings.setState(next)
}

let playing: HTMLAudioElement | undefined
export function hasCustomTone() {
  try { return Boolean(localStorage.getItem(audioKey)) } catch { return false }
}
export async function previewTone(tone: Tone | 'fail' = useSettings.getState().tone) {
  const src = tone === 'custom' ? localStorage.getItem(audioKey) : '/tones/' + tone + '.wav'
  if (!src) throw new Error('请先上传自定义音频')
  playing?.pause()
  playing = new Audio(src)
  playing.volume = useSettings.getState().volume / 100
  await playing.play()
}
export async function uploadTone(file: File) {
  if (!/\.(mp3|wav|ogg)$/i.test(file.name) || !file.size || file.size > 1048576) {
    throw new Error('请选择 1 MB 以内的 MP3、WAV 或 OGG 文件。')
  }
  const src = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(new Error('无法读取音频文件。'))
    reader.readAsDataURL(file)
  })
  const sample = new Audio()
  await new Promise<void>((resolve, reject) => {
    sample.onloadedmetadata = () => resolve()
    sample.onerror = () => reject(new Error('无法播放该音频，请换一个文件。'))
    sample.src = src
  })
  localStorage.setItem(audioKey, src)
  changeSettings({ tone: 'custom' })
  await previewTone()
}

export function playTaskAlert(finished: Task[]) {
  if (!finished.length) return
  const prefs = useSettings.getState()
  if (prefs.backgroundOnly && document.hasFocus() && !document.hidden) return
  const failed = prefs.failure && finished.some(t => t.status === 'failed')
  if (failed || (prefs.success && finished.some(t => t.status === 'succeeded'))) {
    void previewTone(failed ? 'fail' : prefs.tone).catch(() => {})
  }
}
