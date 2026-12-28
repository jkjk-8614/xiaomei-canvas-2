import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { api } from '../../../api'
import { IconPlay } from '../../../components/NavIcons'
import { useNodeAction } from '../graph/canvasNodeData'
import { useCanvasMedia } from '../media/useCanvasMedia'
import { roundTime } from './remixPlan'
import './remix.css'

export function RemixPreview({ path, seconds, value, change, large, seekRequest }: {
  path: string; seconds: number; large?: boolean; seekRequest?: { at: number }; value: number; change: (at: number) => void
}) {
  const [preview, setPreview] = useState<{ path: string; start: number; end: number }>()
  const action = useNodeAction()
  const inRange = preview && value >= preview.start - .05 && value <= preview.end + .05
  const media = useCanvasMedia(inRange ? preview.path : '')
  const offset = preview?.start ?? 0
  const pct = seconds > 0 ? Math.max(0, Math.min(100, (value / seconds) * 100)) : 0
  async function load() {
    const start = large ? Math.min(value, Math.max(0, seconds - 25)) : 0
    const end = large ? Math.min(seconds, start + 25) : seconds
    const local = large ? await api.canvasVideoSegment(path, [start, end], 'preview') : path
    setPreview({ path: local, start, end })
  }
  const video = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    const player = video.current
    if (!player || !preview || !seekRequest || seekRequest.at < offset || seekRequest.at > preview.end) return
    player.currentTime = seekRequest.at - offset
  }, [seekRequest, offset, preview])
  const seek = (at: number) => {
    change(roundTime(at))
    if (video.current) { video.current.pause(); if (at >= offset && at <= (preview?.end ?? seconds)) video.current.currentTime = at - offset
      else setPreview(undefined) }
  }
  return <>
    {action.error && <small role="alert">{action.error}</small>}
    {!inRange ? <button type="button" className="rm-preview-btn" disabled={action.busy} onClick={() => void action.run(load)}>
      <IconPlay size={14} />{action.busy ? '正在处理…' : large ? '从当前时间预览 25 秒' : '加载本地预览'} · 全长 {seconds.toFixed(2)} 秒
    </button>
      : media?.url ? <video className="rm-preview" controls ref={video} src={media.url}
        onLoadedMetadata={e => { e.currentTarget.currentTime = Math.max(0, value - offset) }}
        onTimeUpdate={e => change(roundTime(offset + e.currentTarget.currentTime))} />
        : <small className="vc-notice">{media?.error || '正在读取预览…'}</small>}
    <div className="vc-row rm-seek">
      <input aria-label="时间轴" type="range" min={0} max={seconds} step=".01" value={value}
        style={{ '--vc-range-pct': `${pct}%` } as CSSProperties}
        onChange={e => seek(Number(e.target.value))} />
      <span className="vc-unit-input">
        <input aria-label="当前秒数" type="number" min={0} max={seconds} step=".01" value={value}
          onChange={e => seek(Math.min(seconds, Math.max(0, Number(e.target.value))))} />
        <em>秒</em>
      </span>
    </div>
  </>
}
