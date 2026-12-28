import { mediaInputSignature } from './mediaInputs'
import { CreativeInputPort } from './CreativeInputPort'
import { useWorkflowRunner } from '../workflow/useWorkflowRunner'
import { api, type CanvasTimelineAudioSettings } from '../../../api'
import { IconDownload, IconTimeline, IconTrash } from '../../../components/NavIcons'
import { canvasFileKind, fileName } from '../graph/canvasNodePorts'
import { NodeError, NodeMedia, NumberField, type NodePatch } from '../graph/CanvasNodeTools'
import { useNodeAction } from '../graph/canvasNodeData'
import { type AdvancedData } from '../graph/advancedTypes'
import { move } from '../graph/advancedOptions'
import './VideoCreativeCard.css'

const DEFAULT_TIMELINE_AUDIO = { seconds: 5, sourceIn: 0, timelineAt: 0, volume: 1 }

const ASPECT_PRESETS = [
  { label: '9:16', width: 1080, height: 1920 },
  { label: '16:9', width: 1920, height: 1080 },
  { label: '1:1', width: 1080, height: 1080 },
] as const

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

export function TimelineTool({ title, data, patch, onDelete }: {
  title?: string; data: AdvancedData; patch: NodePatch; onDelete?: () => void
}) {
  const action = useNodeAction()
  const download = useNodeAction()
  async function exportVideo() {
    const fresh = await data.onEnsureUpstream?.()
    const connected = fresh?.connected ?? data.connected
    const { clips, audio, planned } = tracks(connected)
    if (!clips.length) throw Error('没有可用的时间线素材')
    if (data.plannedClips && (connected.visual?.length ?? 0) < data.plannedClips.length) throw Error('部分时间线画面尚未就绪，已停止导出')
    const resultPath = await api.exportCanvasTimeline({
      clips: clips.map(path => ({ path, seconds: data.durations?.[path] ?? planned(path)?.seconds ?? (planned(path) && canvasFileKind(path)==='video' ? undefined : (canvasFileKind(path) === 'video' ? 5 : 3)),
        sourceIn: data.clipStarts?.[path] ?? planned(path)?.start })),
      audio, audioSettings: Object.fromEntries(audio.map(path => [path, audioSettings(path)])),
      subtitle: data.timelineSubtitle ?? '', width, height,
    })
    patch({ resultPath, mediaSignature: mediaInputSignature(data, '', connected) }, false)
  }
  function tracks(connected: AdvancedData['connected']) {
    const visual = connected.visual ?? []
    return {
      planned: (path: string) => data.plannedClips?.[visual.indexOf(path)],
      clips: timelineOrder([...visual, ...(data.timelineMedia ?? [])], data.clips),
      audio: timelineOrder([...(connected.audio ?? []), ...(data.audio ?? [])], data.audioOrder),
    }
  }
  const { clips, audio, planned } = tracks(data.connected)
  const width = data.width ?? 1080
  const height = data.height ?? 1920
  const resultPath = data.resultPath
  const audioSettings = (path: string) => ({ ...DEFAULT_TIMELINE_AUDIO, ...data.audioSettings?.[path] })
  const editAudio = (path: string, field: keyof CanvasTimelineAudioSettings, value: number) => patch({
    audioSettings: { ...data.audioSettings, [path]: { ...audioSettings(path), [field]: value } },
  })
  useWorkflowRunner(async ()=>{await action.run(exportVideo,true)})
  return <>
    <div className="nx-node-header vc-header canvas-tl-header">
      <div className="vc-heading">
        <span className="vc-heading-icon" aria-hidden="true"><IconTimeline size={14} /></span>
        <span className="vc-heading-title">{title || data.title || '视频时间线'}</span>
      </div>
      <div className="vc-header-right">
        <span className="vc-header-pill">{clips.length} 画面 · {audio.length} 音频</span>
        {onDelete && <button type="button" className="nodrag vc-delete" aria-label={`删除${title || data.title || '视频时间线'}节点`}
          title={`删除${title || data.title || '视频时间线'}节点`} onClick={onDelete}><IconTrash size={14} /></button>}
      </div>
    </div>
    <div className="canvas-timeline-workspace nodrag nopan nowheel">
      <div className="vc-section-head">
        <CreativeInputPort id="visual" label="连接画面图片或视频" />
        <span className="vc-section-title">画面</span>
        <button type="button" className="vc-chip-btn" disabled={action.busy} onClick={() =>
          data.pickCanvasImages?.(data.timelineMedia ?? [], 100, timelineMedia => patch({ timelineMedia }), 'image-or-video')}>选择图片或视频</button>
      </div>
      <div className="vc-section-head">
        <CreativeInputPort id="audio" label="连接配音或音乐" />
        <span className="vc-section-title">音轨</span>
        <button type="button" className="vc-chip-btn" disabled={action.busy} onClick={() =>
          data.pickCanvasImages?.(data.audio ?? [], 100, audio => patch({ audio }), 'audio')}>选择音频</button>
      </div>
      <fieldset className="canvas-timeline-content" disabled={action.busy} aria-label="时间线设置">
        <section className="canvas-timeline-section" aria-label="画面顺序">
          <div className="vc-section-head">
            <span className="vc-section-title">画面顺序<span className="vc-count">{clips.length}</span></span>
          </div>
          {!clips.length && <div className="vc-empty-hint">连接视频或图片节点，按顺序编排画面。</div>}
          <ol className="canvas-timeline-tracks">{clips.map((path, index) => {
            const video = canvasFileKind(path) === 'video'
            const seconds = data.durations?.[path] ?? planned(path)?.seconds ?? (video ? 5 : 3)
            return <li key={path} aria-label={fileName(path)}>
              <div className="canvas-timeline-track-head">
                <span className="canvas-timeline-kind">{video ? '视频' : '图片'}</span>
                <span className="canvas-timeline-name" title={path}>{fileName(path)}</span>
                {data.timelineMedia?.includes(path) && <button type="button" className="vc-ghost-btn" aria-label={'移除 ' + fileName(path)}
                  onClick={() => patch({ timelineMedia: data.timelineMedia?.filter(p => p !== path) })}>×</button>}
                <TimelineOrderButtons label={fileName(path)} index={index} count={clips.length} disabled={action.busy}
                  onMove={offset => patch({ clips: move(clips, index, offset) })} />
              </div>
              {video && planned(path) && !planned(path)?.seconds && data.durations?.[path]===undefined && <small className="vc-hint">默认保留至片尾</small>}
              <div className="canvas-timeline-track-fields">
                <NumberField label="时长 (秒)" value={seconds} min={0.1} max={Math.max(120, seconds)} step={0.1}
                  onChange={value => patch({ durations: { ...data.durations, [path]: value } })} />
                {video && <NumberField label="入点 (秒)" value={data.clipStarts?.[path] ?? planned(path)?.start ?? 0} min={0} step={0.1}
                  onChange={sourceIn => patch({ clipStarts: { ...data.clipStarts, [path]: sourceIn } })} />}
              </div>
            </li>
          })}</ol>
        </section>

        <section className="canvas-timeline-section vc-divider" aria-label="配音与音乐">
          <div className="vc-section-head">
            <span className="vc-section-title">配音与音乐<span className="vc-count">{audio.length}</span></span>
          </div>
          {!audio.length && <div className="vc-empty-hint">连接音频节点可加入配音或音乐。</div>}
          <ol className="canvas-timeline-tracks">{audio.map((path, index) => {
            const settings = audioSettings(path)
            return <li key={path} aria-label={fileName(path)}>
              <div className="canvas-timeline-track-head">
                <span className="canvas-timeline-kind is-audio">音频</span>
                <span className="canvas-timeline-name" title={path}>{fileName(path)}</span>
                {data.audio?.includes(path) && <button type="button" className="vc-ghost-btn" aria-label={'移除 ' + fileName(path)}
                  onClick={() => patch({ audio: data.audio?.filter(p => p !== path) })}>×</button>}
                <TimelineOrderButtons label={fileName(path)} index={index} count={audio.length} disabled={action.busy}
                  onMove={offset => patch({ audioOrder: move(audio, index, offset) })} />
              </div>
              <div className="canvas-timeline-track-fields is-audio">
                <NumberField label="时长" value={settings.seconds} min={0.1} max={120} step={0.1} onChange={value => editAudio(path, 'seconds', value)} />
                <NumberField label="入点" value={settings.sourceIn} min={0} step={0.1} onChange={value => editAudio(path, 'sourceIn', value)} />
                <NumberField label="时间线位置" value={settings.timelineAt} min={0} step={0.1} onChange={value => editAudio(path, 'timelineAt', value)} />
                <NumberField label="音量" value={settings.volume} min={0} max={2} step={0.1} onChange={value => editAudio(path, 'volume', value)} />
              </div>
            </li>
          })}</ol>
        </section>

        <section className="canvas-timeline-section vc-divider" aria-label="字幕和输出尺寸">
          <label>字幕
            <textarea rows={2} value={data.timelineSubtitle ?? ''} placeholder="输入一段字幕，留空则不添加"
              onChange={event => patch({ timelineSubtitle: event.target.value })} />
          </label>
          <div className="vc-section-head">
            <span className="vc-section-title">输出画幅</span>
            <div className="canvas-timeline-presets" role="group" aria-label="常用画幅预设">
              {ASPECT_PRESETS.map(preset => (
                <button
                  key={preset.label}
                  type="button"
                  className="canvas-timeline-preset-btn"
                  aria-pressed={width === preset.width && height === preset.height}
                  onClick={() => patch({ width: preset.width, height: preset.height })}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>
          <div className="canvas-timeline-size">
            <NumberField label="宽" value={width} min={Math.min(256, width)} max={Math.max(3840, width)} step={2} onChange={value => patch({ width: value })} />
            <span className="canvas-timeline-size-sep" aria-hidden="true">×</span>
            <NumberField label="高" value={height} min={Math.min(256, height)} max={Math.max(3840, height)} step={2} onChange={value => patch({ height: value })} />
          </div>
        </section>
      </fieldset>

      <div className="canvas-timeline-export-row">
        <button type="button" className="vc-action primary canvas-timeline-export" aria-busy={action.busy} disabled={action.busy || (!clips.length && !data.pendingUpstreamNames?.length)}
          onClick={() => void action.run(exportVideo)}>{data.upstreamWaitingLabel || (action.busy ? '正在导出…' : '导出 MP4')}</button>
        {!action.busy && !action.error && resultPath && <span role="status" className="vc-notice">导出完成</span>}
      </div>
      {action.busy && <span className="sr-only" role="status">正在导出成片</span>}
      {resultPath && <div className="vc-output">
        <div className="canvas-timeline-player"><NodeMedia key={resultPath} path={resultPath} inline /></div>
        <button type="button" className="vc-chip-btn canvas-timeline-download" disabled={download.busy} onClick={() =>
          void download.run(async () => { await api.saveCanvasFiles([resultPath]) })}>
          <IconDownload size={13} />下载成片
        </button>
      </div>}
      {(action.error || download.error) && <div className="canvas-timeline-error"><NodeError error={action.error || download.error} /></div>}
    </div>
  </>
}
