import { useRef, useState } from 'react'
import { Handle, Position } from '@xyflow/react'
import { api } from '../../../api'
import { IconDownload, IconExternal, IconRefresh, IconTrash } from '../../../components/NavIcons'
import { useNodeAction } from '../graph/canvasNodeData'
import { fileName } from '../graph/canvasNodePorts'
import { useCanvasMedia } from './useCanvasMedia'
import { NodeError } from '../graph/CanvasNodeTools'
import './UploadedVideo.css'

function clock(seconds: number) {
  return Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0')
}

export function UploadedVideo({ path, onReplace, onDelete }: {
  path: string; onReplace: () => Promise<void>; onDelete: () => void
}) {
  const media = useCanvasMedia(path)
  const action = useNodeAction()
  const video = useRef<HTMLVideoElement>(null)
  const [size, setSize] = useState<{ width: number; height: number }>()
  const [duration, setDuration] = useState(0)
  const [time, setTime] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [muted, setMuted] = useState(false)
  const [failed, setFailed] = useState(false)
  const ratio = size ? size.width / size.height : 16 / 9
  const width = Math.max(260, Math.min(624, 520 * ratio))
  const error = media?.error || (failed && '无法预览，请用系统播放器打开')
  const name = fileName(path)
  const playLabel = playing ? '暂停' : '播放'
  const soundLabel = muted ? '取消静音' : '静音'

  return <div className="uploaded-video" style={{ width }}>
    <div className="uploaded-video-title">
      <span title={name}>▶ {name.replace(/\.[^.]+$/, '')}</span>
      {size && <small>{size.width} × {size.height}</small>}
    </div>
    <div className="uploaded-video-frame" style={{ aspectRatio: ratio }}>
      {error ? <span role="alert">{error}</span> : !media?.url ? <span role="status">正在读取视频…</span> :
        <video ref={video} src={media.url} aria-label={name} playsInline draggable={false}
          onLoadedMetadata={({ currentTarget: el }) => {
            if (el.videoWidth && el.videoHeight) setSize({ width: el.videoWidth, height: el.videoHeight })
          }}
          onDurationChange={({ currentTarget: el }) => setDuration(Number.isFinite(el.duration) ? el.duration : 0)}
          onTimeUpdate={({ currentTarget: el }) => setTime(el.currentTime)}
          onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
          onVolumeChange={({ currentTarget: el }) => setMuted(el.muted)}
          onError={() => setFailed(true)} />}
      <div className="uploaded-video-actions nodrag nopan">
        <button type="button" title="更换素材" aria-label="更换素材" onClick={() => void action.run(onReplace)}><IconRefresh /></button>
        <button type="button" title="用系统播放器打开" aria-label="用系统播放器打开" onClick={() => void action.run(() => api.openCanvasFile(path))}><IconExternal /></button>
        <button type="button" title="下载素材" aria-label="下载素材" onClick={() => void action.run(async () => { await api.saveCanvasFiles([path]) })}><IconDownload /></button>
        <button type="button" title="删除上传节点" aria-label="删除上传节点" onClick={onDelete}><IconTrash size={15} /></button>
      </div>
      {media?.url && !error && <div className="uploaded-video-controls nodrag nopan">
        <button type="button" title={playLabel} aria-label={playLabel} onClick={() => {
          const el = video.current
          if (!el) return
          if (el.paused) void action.run(() => el.play())
          else el.pause()
        }}>
          <svg viewBox="0 0 20 20" fill="currentColor"><path d={playing ? 'M4 3h4v14H4zM12 3h4v14h-4z' : 'M5 2v16l12-8z'} /></svg>
        </button>
        {clock(time)}
        <input type="range" aria-label="播放进度" min={0} max={duration} step="any" value={time}
          style={{ backgroundSize: (duration ? time / duration * 100 : 0) + '% 100%' }}
          onChange={event => {
            if (video.current) video.current.currentTime = event.target.valueAsNumber
            setTime(event.target.valueAsNumber)
          }} />
        {clock(duration)}
        <button type="button" title={soundLabel} aria-label={soundLabel} onClick={() => {
          if (video.current) video.current.muted = !muted
        }}>
          <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6"><path d="M2 7h4l5-4v14l-5-4H2z" />
            <path d={muted ? 'M14 8l5 5m0-5-5 5' : 'M14 7q3 3 0 6M16 4q6 6 0 12'} /></svg>
        </button>
        <button type="button" title="全屏" aria-label="全屏" onClick={() => void action.run(async () => {
          if (document.fullscreenElement) await document.exitFullscreen()
          else await video.current?.parentElement?.requestFullscreen()
        })}>
          <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2"><path d="M3 8V3h5m4 0h5v5m0 4v5h-5m-4 0H3v-5" /></svg>
        </button>
      </div>}
    </div>
    <NodeError error={action.error} />
    <Handle type="source" position={Position.Right} id="video" title="连接视频" className="xm-handle" />
  </div>
}
