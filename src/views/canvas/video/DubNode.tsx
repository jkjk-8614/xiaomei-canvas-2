import { CanvasMediaButton, CreativeInputPort } from './CreativeInputPort'
import { useRef, useState, type CSSProperties } from 'react'
import { api } from '../../../api'
import { IconMic, IconTrash } from '../../../components/NavIcons'
import type { AdvancedData } from '../graph/advancedTypes'
import { NodeMedia, NodePorts } from '../graph/CanvasNodeTools'
import { canvasFileKind, fileName } from '../graph/canvasNodePorts'
import { validateMediaChoice } from './mediaModels'
import { MediaService } from './MediaService'
import type { DubSettings } from './dub'
import './VideoCreativeCard.css'

export function DubNode({ id, data }: { id: string; data: AdvancedData }) {
  const d = data.dub ?? {}
  const mode = d.mode ?? 'speech'
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const current = useRef('')
  const busy = Boolean(status || data.running || data.upstreamWaitingLabel)
  const patch = (change: DubSettings) => {
    setError('')
    data.onChange?.(id, { dub: { ...d, ...change }, dubError: '' })
  }
  async function pick(type: 'video' | 'audio') {
    try {
      const [path] = await api.pickCanvasFiles(false)
      if (!path) return
      if (canvasFileKind(path) !== type) throw Error(type === 'video' ? '请选择视频' : '请选择音频')
      patch(type === 'video' ? { source: path } : { reference: path })
    } catch (e) { setError(String(e)) }
  }
  async function start(transcribe = false) {
    if (busy || current.current) return
    setError('')
    setStatus('检查上游')
    const runId = crypto.randomUUID()
    current.current = runId
    try {
      const fresh = await data.onEnsureUpstream?.()
      if (!fresh || current.current !== runId) return
      if (!transcribe) return data.onDub?.(id)
      const video = fresh.connected.video?.[0] || d.source
      if (!video || (fresh.connected.video?.length ?? 0) > 1) throw Error('请提供一条原片')
      if (!d.transcribe?.providerId || !d.transcribe.model) throw Error('请选择转写平台和模型')
      await validateMediaChoice('transcribe', d.transcribe)
      if (current.current !== runId) return
      setStatus('转写中')
      const text = await api.canvasProcessVideo({ ...d.transcribe, video, operation: 'transcribe', runId })
      if (current.current === runId) patch({ text })
    } catch (e) { setError(String(e)) }
    finally { current.current = ''; setStatus('') }
  }
  function stop() {
    if (current.current) {
      void api.cancelCanvasChat(current.current).catch(() => undefined)
      current.current = ''
      setStatus('停止中')
    } else data.stopDub?.(id)
  }
  const source = data.connected.video?.[0] || d.source
  const reference = data.connected.audio?.[0] || d.reference
  const originalVolume = d.originalVolume ?? 0
  const volumePct = Math.round(originalVolume * 100)
  return <div className="nx-node chat-node-card video-creative">
    <NodePorts inputs={mode === 'speech' ? ['prompt', 'audio'] : ['prompt']} outputs={['video']}
      separateOutputShortcut="video" onAddImageOutput={data.onAddFromResult && ((x,y,h) => data.onAddFromResult?.(id,x,y,h))} />
    <div className="nx-node-header vc-header">
      <div className="vc-heading">
        <span className="vc-heading-icon" aria-hidden="true"><IconMic size={14} /></span>
        <span className="vc-heading-title">{data.title}</span>
      </div>
      <div className="vc-header-right">
        <span className="vc-header-pill">{mode === 'speech' ? '台词合成' : '整片配音'}</span>
        <button type="button" className="nodrag vc-delete" aria-label="删除节点" title="删除节点" onClick={() => data.onDelete?.(id)}>
          <IconTrash size={14} />
        </button>
      </div>
    </div>
    <div className="vc-body nodrag nowheel">
      <fieldset disabled={busy}>
        <div className="vc-section">
          <div className={`vc-source-bar${source ? ' has-media' : ''}`}>
            <button type="button" className="vc-chip-btn" disabled={!!data.connected.video?.length} onClick={() => void pick('video')}>选择原片</button>
            <CreativeInputPort id="video" label="连接原片视频" />
            <CanvasMediaButton pick={data.pickCanvasImages} value={d.source} disabled={!!data.connected.video?.length} apply={source => patch({ source })} />
            <span className="vc-source-name" title={source}>{source ? fileName(source) : '连接或选择 4–120 秒的视频'}</span>
            {d.source && !data.connected.video?.length && <button type="button" className="vc-ghost-btn" onClick={() => patch({ source: '' })}>移除</button>}
          </div>
          <label>配音方式
            <select aria-label="配音方式" value={mode} onChange={e => patch({ mode: e.target.value as DubSettings['mode'] })}>
              <option value="speech">台词合成 · 本地混音</option><option value="dubbing">整片配音 · 可参考音色</option>
            </select>
          </label>
        </div>

        <div className="vc-section vc-divider">
          <MediaService operation={mode} value={d[mode]} change={(service, model) => patch({ [mode]: service,
            ...(mode === 'speech' ? { voice: model?.voices[0], speed: 1, prompt: '' } : {}) })}>
            {model => mode === 'speech' && model && <>
              <div className="vc-grid">
                <label>音色<select aria-label="音色" value={d.voice ?? ''} onChange={e => patch({ voice: e.target.value })}>
                  <option value="" disabled>选择音色</option>
                  {model.voices.map(v => <option key={v} value={v}>{v}</option>)}
                </select></label>
                {model.speed && (() => {
                  const [minSpeed, maxSpeed] = model.speed
                  const speedVal = d.speed ?? 1
                  const speedPct = maxSpeed > minSpeed ? Math.max(0, Math.min(100, ((speedVal - minSpeed) / (maxSpeed - minSpeed)) * 100)) : 50
                  return <label className="vc-range-field">
                    <span className="vc-range-head"><span>语速</span><span className="vc-range-val">×{speedVal.toFixed(2)}</span></span>
                    <input type="range" min={minSpeed} max={maxSpeed} step="0.05" value={speedVal}
                      style={{ '--vc-range-pct': `${speedPct}%` } as CSSProperties}
                      onChange={e => patch({ speed: +e.target.value })} />
                  </label>
                })()}
              </div>
              {model.instructions && <label>语气指令
                <textarea rows={2} placeholder="可选语气指令" value={d.prompt ?? ''} onChange={e => patch({ prompt: e.target.value })} />
              </label>}
            </>}
          </MediaService>
        </div>

        {mode === 'speech' ? <div className="vc-section vc-divider">
          <small className="vc-hint">仅发送台词与合成参数，按整段时长自动适配。</small>
          <details>
            <summary>从原声转写台词</summary>
            <div className="vc-disclosure-body">
              <MediaService operation="transcribe" value={d.transcribe} change={transcribe => patch({ transcribe })} />
              <small className="vc-hint">向 /audio/transcriptions 发送原片音轨。</small>
              <button type="button" className="vc-chip-btn" onClick={() => void start(true)}>{d.text ? '转写并替换台词' : '转写台词'}</button>
            </div>
          </details>
          <label>台词
            <textarea rows={3} value={d.text ?? ''} placeholder={data.upstreamText || '输入台词，留空使用上游文字'} onChange={e => patch({ text: e.target.value })} />
          </label>
          <label className="vc-range-field">
            <span className="vc-range-head">
              <span>保留原声（含环境音）</span>
              <span className="vc-range-val">{volumePct}%</span>
            </span>
            <input type="range" min="0" max="1" step="0.01" value={originalVolume}
              style={{ '--vc-range-pct': `${volumePct}%` } as CSSProperties}
              onChange={e => patch({ originalVolume: +e.target.value })} />
          </label>
          {!!data.connected.audio?.length && <small className="vc-notice">台词合成不使用参考音频，请切换至整片配音。</small>}
        </div> : <div className="vc-section vc-divider">
          <small className="vc-hint">需平台支持 /videos/dubbing 同步返回 MP4，将上传原片、上游文字与可选授权音频。</small>
          <div className={`vc-source-bar${reference ? ' has-media' : ''}`}>
            <button type="button" className="vc-chip-btn" disabled={!!data.connected.audio?.length} onClick={() => void pick('audio')}>参考音频</button>
            <CreativeInputPort id="audio" label="连接参考音频" />
            <CanvasMediaButton pick={data.pickCanvasImages} media="audio" value={d.reference} disabled={!!data.connected.audio?.length} apply={reference => patch({ reference })} />
            <span className="vc-source-name" title={reference}>{reference ? fileName(reference) : '可选 · 2–30 秒'}</span>
            {d.reference && !data.connected.audio?.length && <button type="button" className="vc-ghost-btn" onClick={() => patch({ reference: '' })}>移除</button>}
          </div>
          <label>配音要求
            <textarea rows={2} placeholder="配音要求、角色和语气" value={d.dubbingPrompt ?? ''} onChange={e => patch({ dubbingPrompt: e.target.value })} />
          </label>
        </div>}
      </fieldset>
      <button type="button" className={`vc-action primary${busy ? ' is-stop' : ''}`}
        disabled={!!data.upstreamWaitingLabel || status === '停止中' || (!busy && !d[mode]?.model)}
        onClick={() => busy ? stop() : void start()}>
        {data.upstreamWaitingLabel || (busy ? (status || '配音中') + ' · 停止' : '生成配音视频')}
      </button>
      {(error || data.dubError) && <span role="status" className="vc-notice is-error">{error || data.dubError}</span>}
      {data.resultPath && <div className="vc-output">
        <small title={data.resultPath}>上次成片 · {fileName(data.resultPath)}</small>
        <NodeMedia key={data.resultPath} path={data.resultPath} inline />
      </div>}
    </div>
  </div>
}
