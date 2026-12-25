import { useWorkflowRunner } from '../workflow/useWorkflowRunner'
import { api, type CanvasTimelineAudioSettings } from '../../../api'
import { canvasFileKind, fileName } from '../graph/canvasNodePorts'
import { NodeError, NodeMedia, NumberField, type NodePatch } from '../graph/CanvasNodeTools'
import { useNodeAction } from '../graph/canvasNodeData'
import { type AdvancedData } from '../graph/advancedTypes'
import { move } from '../graph/advancedOptions'

const DEFAULT_TIMELINE_AUDIO = { seconds: 5, sourceIn: 0, timelineAt: 0, volume: 1 }

function timelineOrder(paths: string[], previous: string[] = []) {
  return [...new Set([...previous.filter(path => paths.includes(path)), ...paths])]
}

function TimelineOrderButtons({ label, index, count, disabled, onMove }: {
  label: string; index: number; count: number; disabled: boolean; onMove: (offset: -1 | 1) => void
}) {
  return <div className="canvas-timeline-move">
    <button type="button" title="上移" aria-label={`上移 ${label}`} disabled={disabled || index === 0} onClick={() => onMove(-1)}>↑</button>
    <button type="button" title="下移" aria-label={`下移 ${label}`} disabled={disabled || index === count - 1} onClick={() => onMove(1)}>↓</button>
  </div>
}

export function TimelineTool({ data, patch }: { data: AdvancedData; patch: NodePatch }) {
  const action = useNodeAction()
  const download = useNodeAction()
  async function exportVideo() {
    if (!clips.length) throw Error('没有可用的时间线素材')
    if (data.plannedClips && clips.length < data.plannedClips.length) throw Error('部分时间线画面尚未就绪，已停止导出')
    const resultPath = await api.exportCanvasTimeline({
      clips: clips.map(path => ({ path, seconds: data.durations?.[path] ?? planned(path)?.seconds ?? (planned(path) && canvasFileKind(path)==='video' ? undefined : (canvasFileKind(path) === 'video' ? 5 : 3)),
        sourceIn: data.clipStarts?.[path] ?? planned(path)?.start })),
      audio, audioSettings: Object.fromEntries(audio.map(path => [path, audioSettings(path)])),
      subtitle: data.timelineSubtitle ?? '', width, height,
    })
    patch({ resultPath }, false)
  }
  const planned = (path:string)=>data.plannedClips?.[(data.connected.visual ?? []).indexOf(path)]
  const clips = timelineOrder(data.connected.visual ?? [], data.clips)
  const audio = timelineOrder([...(data.connected.audio ?? []), ...(data.audio ?? [])], data.audioOrder)
  const width = data.width ?? 1080
  const height = data.height ?? 1920
  const resultPath = data.resultPath
  const formWidth = audio.length || clips.some(path => canvasFileKind(path) === 'video') ? 400 : clips.length ? 246 : 290
  const audioSettings = (path: string) => ({ ...DEFAULT_TIMELINE_AUDIO, ...data.audioSettings?.[path] })
  const editAudio = (path: string, field: keyof CanvasTimelineAudioSettings, value: number) => patch({
    audioSettings: { ...data.audioSettings, [path]: { ...audioSettings(path), [field]: value } },
  })
  useWorkflowRunner(async ()=>{await action.run(exportVideo,true)})
  return <div className="canvas-node-tools canvas-timeline-workspace" style={{ width: formWidth }}>
    <div className="canvas-timeline-heading"><strong>视频时间线</strong><span>{clips.length} 画面 · {audio.length} 音频</span></div>
    <fieldset className="canvas-node-tools canvas-timeline-content nowheel" disabled={action.busy} aria-label="时间线设置">
      <section className="canvas-node-tools canvas-timeline-section" aria-label="画面顺序">
        <strong>画面顺序</strong>
        {!clips.length && <span>连接视频或图片节点，按顺序编排画面。</span>}
        <ol className="canvas-timeline-tracks">{clips.map((path, index) => {
          const video = canvasFileKind(path) === 'video'
          const seconds = data.durations?.[path] ?? planned(path)?.seconds ?? (video ? 5 : 3)
          return <li key={path} aria-label={fileName(path)}>
            <div className="canvas-timeline-track-head">
              <strong>{video ? '视频' : '图片'}</strong><span title={path}>{fileName(path)}</span>
              <TimelineOrderButtons label={fileName(path)} index={index} count={clips.length} disabled={action.busy}
                onMove={offset => patch({ clips: move(clips, index, offset) })} />
            </div>
            <div className="canvas-timeline-track-fields">
              {video && planned(path) && !planned(path)?.seconds && data.durations?.[path]===undefined && <small>默认保留至片尾</small>}
              <NumberField label="时长" value={seconds} min={0.1} max={Math.max(120, seconds)} step={0.1}
                onChange={value => patch({ durations: { ...data.durations, [path]: value } })} />
              {video && <NumberField label="入点" value={data.clipStarts?.[path] ?? planned(path)?.start ?? 0} min={0} step={0.1}
                onChange={sourceIn => patch({ clipStarts: { ...data.clipStarts, [path]: sourceIn } })} />}
            </div>
          </li>
        })}</ol>
      </section>
      <section className="canvas-node-tools canvas-timeline-section" aria-label="配音与音乐">
        <strong>配音与音乐</strong>
        {!audio.length && <span>连接音频节点可加入配音或音乐。</span>}
        <ol className="canvas-timeline-tracks">{audio.map((path, index) => {
          const settings = audioSettings(path)
          return <li key={path} aria-label={fileName(path)}>
            <div className="canvas-timeline-track-head">
              <strong>音频</strong><span title={path}>{fileName(path)}</span>
              <TimelineOrderButtons label={fileName(path)} index={index} count={audio.length} disabled={action.busy}
                onMove={offset => patch({ audioOrder: move(audio, index, offset) })} />
            </div>
            <div className="canvas-timeline-track-fields">
              <NumberField label="时长" value={settings.seconds} min={0.1} max={120} step={0.1} onChange={value => editAudio(path, 'seconds', value)} />
              <NumberField label="入点" value={settings.sourceIn} min={0} step={0.1} onChange={value => editAudio(path, 'sourceIn', value)} />
              <NumberField label="时间线位置" value={settings.timelineAt} min={0} step={0.1} onChange={value => editAudio(path, 'timelineAt', value)} />
              <NumberField label="音量" value={settings.volume} min={0} max={2} step={0.1} onChange={value => editAudio(path, 'volume', value)} />
            </div>
          </li>
        })}</ol>
      </section>
      <section className="canvas-node-tools canvas-timeline-section" aria-label="字幕和输出尺寸">
        <label>字幕<textarea rows={2} value={data.timelineSubtitle ?? ''} placeholder="输入一段字幕，留空则不添加"
          onChange={event => patch({ timelineSubtitle: event.target.value })} /></label>
        <strong>输出画幅</strong>
        <div className="canvas-tool-fields canvas-timeline-size">
          <NumberField label="宽" value={width} min={Math.min(256, width)} max={Math.max(3840, width)} step={2} onChange={value => patch({ width: value })} />
          <NumberField label="高" value={height} min={Math.min(256, height)} max={Math.max(3840, height)} step={2} onChange={value => patch({ height: value })} />
        </div>
      </section>
    </fieldset>
    <div className="canvas-timeline-export-row">
      {!action.busy && !action.error && resultPath && <span role="status">导出完成</span>}
      <button type="button" className="canvas-timeline-export" aria-busy={action.busy} disabled={action.busy || !clips.length}
        onClick={() => void action.run(exportVideo)}>{action.busy ? '正在导出…' : '导出 MP4'}</button>
    </div>
    {action.busy && <span className="sr-only" role="status">正在导出成片</span>}
    {resultPath && <>
      <div className="canvas-timeline-player nowheel"><NodeMedia key={resultPath} path={resultPath} inline /></div>
      <button type="button" className="canvas-timeline-download" disabled={download.busy} onClick={() =>
        void download.run(async () => { await api.saveCanvasFiles([resultPath]) })}>下载成片</button>
    </>}
    {(action.error || download.error) && <div className="canvas-timeline-error nowheel"><NodeError error={action.error || download.error} /></div>}
  </div>
}
