import { useContext, useEffect, useRef, useState } from 'react'
import { Handle, NodeToolbar, Position, useNodeId, useNodesData, useStore } from '@xyflow/react'
import { api } from '../../../api'
import { CanvasMagneticAddButton } from '../CanvasMagneticAddButton'
import { IconDownload, IconExternal, IconFilm, IconRefresh, IconVideoCam, IconX } from '../../../components/NavIcons'
import { useNodeAction } from '../graph/canvasNodeData'
import { fileName } from '../graph/canvasNodePorts'
import { useCanvasMedia } from './useCanvasMedia'
import { NodeError } from '../graph/CanvasNodeTools'
import { captureFrame, clock, sampleFrames, VideoOutput } from './videoEdit'
import { type Panel, ToolForm, ToolMenu } from './VideoTools'
import './UploadedVideo.css'

export function UploadedVideo({ path, onReplace, onDelete, onAdd, embedded }: {
  onAdd?: (id: string, left: number, top: number, sourceHandle: string) => void
  path: string; onReplace?: () => Promise<void>; onDelete?: () => void; embedded?: boolean
}) {
  const id = useNodeId()!
  const data = useNodesData(id)?.data
  const selected = useStore(s => !!s.nodeLookup.get(id)?.selected)
  const tag = String(data?.videoTag ?? '')
  const highlight = !!data?.videoHighlight
  const output = useContext(VideoOutput)
  const [attempt, retry] = useState(0)
  const media = useCanvasMedia(path, attempt)
  const action = useNodeAction()
  const video = useRef<HTMLVideoElement>(null)
  const [size, setSize] = useState<{ width: number; height: number }>()
  const [duration, setDuration] = useState(0)
  const [time, setTime] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [muted, setMuted] = useState(true)
  const [failed, setFailed] = useState(false)
  const [waiting, setWaiting] = useState(true)
  const [slow, setSlow] = useState(false)
  const [panel, setPanel] = useState<Panel>()
  const bar = useRef<HTMLDivElement>(null)
  const [timeline, setTimeline] = useState(false)
  const [thumbs, setThumbs] = useState<string[]>([])
  const [frames, setFrames] = useState<{ data: string; time: number }[]>([])
  const [thumbError, setThumbError] = useState(false)
  const ratio = size ? size.width / size.height : 16 / 9
  const width = Math.max(320, Math.min(624, 520 * ratio))
  const error = media?.error || (failed && '视频无法播放')
  const name = fileName(path)
  const url = media?.url
  const openStrip = selected && timeline && !data?.inMultiSelection
  useEffect(() => {
    if (!panel) return
    const close = (event: PointerEvent) => {
      if (!bar.current?.contains(event.target as Node)) setPanel(undefined)
    }
    document.addEventListener('pointerdown', close, true)
    return () => document.removeEventListener('pointerdown', close, true)
  }, [panel])
  useEffect(() => {
    if (!waiting) return
    const timer = setTimeout(() => setSlow(true), 5500)
    return () => clearTimeout(timer)
  }, [waiting, attempt])
  useEffect(() => {
    if (!openStrip || !url) return
    const controller = new AbortController()
    const samples: string[] = []
    void sampleFrames(url, 10, controller.signal, data => {
      samples.push(data)
      setThumbs([...samples])
    }, true)
      .catch(() => { if (!controller.signal.aborted) setThumbError(true) })
    return () => controller.abort()
  }, [url, openStrip])
  const hide = () => setPanel(undefined)
  function toggle(next: Panel) { setPanel(panel === next ? undefined : next) }
  function ready() { setWaiting(false); setSlow(false) }
  function reload() {
    setSlow(false); setFailed(false); setWaiting(true); setTime(0); setPlaying(false)
    setThumbs([]); setThumbError(false); retry(n => n + 1)
  }
  function play() {
    const el = video.current
    if (el?.paused) void action.run(() => el.play())
    else el?.pause()
  }
  function seek(next: number) {
    if (video.current && duration) video.current.currentTime = next
    setTime(next)
  }
  function fullscreen() {
    void action.run(async () => {
      if (document.fullscreenElement) await document.exitFullscreen()
      else await video.current?.parentElement?.requestFullscreen()
    })
  }
  async function save(items: typeof frames, labels?: string[]) {
    const paths = []
    for (const item of items) paths.push(await api.saveCanvasClipboardImage(item.data))
    output(id, { paths, labels: labels ?? items.map(f => '截帧 ' + clock(f.time) + '.png') })
  }
  function capture(stage: boolean) {
    void action.run(async () => {
      const el = video.current
      if (!el) throw Error('视频尚未加载')
      const frame = { data: captureFrame(el), time: el.currentTime }
      if (stage) {
        if (frames.length >= 12) throw Error('每次最多选择 12 帧，请先确认')
        setFrames(prev => prev.some(f => f.time === frame.time) ? prev : [...prev, frame])
      } else await save([frame])
    })
  }
  const playButton = <button type="button" title={playing ? '暂停' : '播放'} aria-label={playing ? '暂停' : '播放'} onClick={play}>
    <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7"><path d={playing ? 'M6 3v14M14 3v14' : 'M5 2v16l12-8z'} /></svg>
  </button>
  const progress = <input type="range" aria-label="播放进度" min={0} max={duration} step="any" value={time}
    style={{ backgroundSize: (duration ? time / duration * 100 : 0) + '% 100%' }}
    onChange={e => seek(e.target.valueAsNumber)} />
  const counter = <span>{clock(time)} / {duration ? clock(duration) : '--:--'}</span>
  return <div className={'uploaded-video' + (highlight ? ' uv-highlight' : '')} style={{ width: embedded ? '100%' : width }}>
    {!embedded && <div className="uploaded-video-title">
      <IconVideoCam /><span title={name}>{tag || '视频'}</span>
      {size && <small>{size.width} × {size.height}</small>}
    </div>}
    {onDelete && <button type="button" className="uv-delete nodrag" aria-label="删除上传节点" onClick={onDelete}><IconX /></button>}
    {onReplace && <button className="uv-replace nodrag nopan" title="更换素材" aria-label="更换视频素材" disabled={action.busy} onClick={() => void action.run(onReplace)}>+</button>}
    {selected && !data?.inMultiSelection && <NodeToolbar position={Position.Top} offset={embedded ? 10 : 37} className="uv-toolbar nodrag nopan nowheel"
      onKeyDown={e => { if (e.key === 'Escape') hide(); e.stopPropagation() }}>
      <div className="uv-bar" ref={bar}>
      <button title="提取视频帧" aria-label="提取视频帧" aria-expanded={panel === 'frames'} onClick={() => toggle('frames')}><IconFilm /></button>
      <button title="高清放大" onClick={() => toggle('hd')}><b>HD</b></button>
      <button title="工具" aria-label="工具" aria-expanded={panel === 'tools'} onClick={() => toggle('tools')}>•••</button>
      <i />
      <button title="视频标签" aria-label="视频标签" onClick={() => toggle('tag')}>
        <svg viewBox="0 0 24 24"><path d="M3 14L14 3h7v7L10 21zM16 7h1"/></svg>
      </button>
      {onReplace && <button title="更换素材" aria-label="更换素材" disabled={action.busy} onClick={() => void action.run(onReplace)}><IconRefresh /></button>}
      {!embedded && <>
        <button title="用系统播放器打开" aria-label="用系统播放器打开" onClick={() => void action.run(() => api.openCanvasFile(path))}><IconExternal /></button>
        <button title="下载素材" aria-label="下载素材" onClick={() => void action.run(async () => { await api.saveCanvasFiles([path]) })}><IconDownload /></button>
      </>}
      <button title="全屏" aria-label="全屏" onClick={fullscreen}><svg viewBox="0 0 20 20"><path d="M3 8V3h5m4 0h5v5m0 4v5h-5m-4 0H3v-5M3 3l5 5m4 4 5 5m0-14-5 5m-4 4-5 5"/></svg></button>
      {panel === 'frames' && <div className="uv-menu uv-frame-menu">
        <button disabled={!url} onClick={() => { hide(); setThumbError(false); setTimeline(true) }}>自定义</button>
        <button disabled={!url || action.busy} onClick={() => {
          hide()
          void action.run(async () => {
            const pair: typeof frames = []
            await sampleFrames(url!, 2, new AbortController().signal, data => pair.push({ data, time: 0 }))
            await save(pair, ['首帧.png', '尾帧.png'])
          })
        }}>提取首尾帧</button>
      </div>}
      {panel === 'tools' && <ToolMenu highlight={highlight} choose={tool => {
        if (tool !== 'highlight') return setPanel(tool)
        output(id, { videoHighlight: !highlight }); hide()
      }} />}
      {panel && panel !== 'tools' && panel !== 'frames' && !action.busy && <ToolForm key={panel + duration} tool={panel} duration={duration}
        width={size?.width ?? 0} height={size?.height ?? 0} tag={tag} close={hide} submit={value => {
          hide()
          if (!('kind' in value)) return output(id, value)
          void action.run(async () => {
            const result = value.kind === 'depth'
              ? await api.canvasProcessVideo({ operation: 'depthLocal', video: path, runId: crypto.randomUUID() })
              : await api.canvasEditVideo(path, value)
            output(id, { paths: [result] })
          })
        }} />}
      </div>
    </NodeToolbar>}
    <div className="uploaded-video-frame" style={{ aspectRatio: ratio }}>
      {url && <video ref={video} src={url} aria-label={name} playsInline muted={muted} draggable={false}
        onDoubleClick={event => { event.stopPropagation(); fullscreen() }}
        onLoadedMetadata={({ currentTarget: el }) => {
          if (el.videoWidth && el.videoHeight) setSize({ width: el.videoWidth, height: el.videoHeight })
        }}
        onDurationChange={({ currentTarget: el }) => setDuration(Number.isFinite(el.duration) ? el.duration : 0)}
        onTimeUpdate={({ currentTarget: el }) => setTime(el.currentTime)}
        onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
        onLoadedData={ready} onCanPlay={ready} onPlaying={ready} onWaiting={() => setWaiting(true)}
        onError={() => { setFailed(true); setPlaying(false) }} />}
      {embedded && tag && <span className="uv-label">{tag}</span>}
      {(error || slow || action.busy || !url) && <div className="uv-status nodrag nopan" role="status">
        {error || (action.busy ? '正在处理…' : slow ? '视频加载较慢' : '正在读取视频…')}
        {(error || slow) && <button onClick={reload}>重新加载</button>}
      </div>}
      {url && !error && <div className="uploaded-video-controls nodrag nopan">
        {playButton}{progress}{counter}
        <button type="button" title={muted ? '取消静音' : '静音'} aria-label={muted ? '取消静音' : '静音'} onClick={() => setMuted(!muted)}>
          <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6"><path d="M2 7h4l5-4v14l-5-4H2z" />
            <path d={muted ? 'M14 8l5 5m0-5-5 5' : 'M14 7q3 3 0 6M16 4q6 6 0 12'} /></svg>
        </button>
        <button className="uv-capture" disabled={action.busy} onClick={() => capture(false)}>截取当前帧</button>
      </div>}
    </div>
    <NodeError error={action.error} />
    {openStrip && <NodeToolbar position={Position.Bottom} className="uv-strip nodrag nopan nowheel">
      <div className="uv-thumbs">
        {thumbError ? '缩略图读取失败，可拖动定位' : thumbs.slice(-10).map((src, i) => <img key={i} src={src} alt="" />)}
        {progress}
      </div>
      {!!frames.length && <div className="uv-picks">{frames.map(f =>
        <button key={f.time} title={'移除 ' + clock(f.time)} onClick={() => setFrames(prev => prev.filter(item => item !== f))}>
          <img src={f.data} alt={clock(f.time)} /><IconX size={10} />
        </button>)}</div>}
      <div className="uv-row">{playButton}{counter}
        <button onClick={() => capture(true)}><IconFilm size={15} />截取帧</button>
        <button className="uv-primary" disabled={!frames.length || action.busy} onClick={() => void action.run(async () => {
          await save(frames); setFrames([]); setTimeline(false)
        })}>确认{frames.length ? ' (' + frames.length + ')' : ''}</button>
        <button aria-label="关闭截帧" onClick={() => { setTimeline(false); setFrames([]) }}><IconX /></button>
      </div>
    </NodeToolbar>}
    {!embedded && <Handle type="source" position={Position.Right} id="video" title="连接视频"
      className={onAdd ? 'xm-handle canvas-image-output' : 'xm-handle'}>
      {onAdd && <CanvasMagneticAddButton ariaLabel="从视频添加下游节点" onClick={event => {
        event.stopPropagation()
        const rect = event.currentTarget.getBoundingClientRect()
        onAdd(id, rect.right + 24, rect.top + rect.height / 2, 'video')
      }} />}
    </Handle>}
  </div>
}
