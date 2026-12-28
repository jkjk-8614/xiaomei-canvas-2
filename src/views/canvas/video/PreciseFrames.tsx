import { CreativeInputPort } from './CreativeInputPort'
import { useRef, useState } from 'react'
import { api } from '../../../api'
import { canvasChatOptions, canvasImageEditProviders, canvasImageOptions, imageModelsForProvider } from '../../../providerCapabilities'
import { useWorkbench } from '../../../store'
import { ModelFields, NodeImage } from '../graph/CanvasNodeTools'
import type { ChatNodeData } from '../graph/nodeTypes'
import { pickDefaultImageModel, resolvePaintParams } from '../paint/canvasPaintParams'
import { resolveOrderedReferenceImages } from '../paint/canvasReferenceImages'
import { getImageProviderLimits } from './storyboard/references'
import type { CreativeSettings } from './videoCreative'
import { canvasFrames, frameWindow, roundTime, selectedFrames, type RemixFrame } from './remixPlan'
import { useRemixProbe } from './useRemixProbe'
import { RemixPreview } from './RemixPreview'

const defaultEdit = '保持原帧构图、机位和动作，按要求替换指定主体，清晰呈现细节，移除画面字幕。'
export function PreciseFrames({ path, settings: s, data, update, setBusy, report, stop }: {
  stop: { current: boolean }
  path: string; settings: CreativeSettings; data: ChatNodeData
  update: (patch: Partial<CreativeSettings>) => void; setBusy: (value: string) => void; report: (text: string) => void
}) {
  const [time, setTime] = useState(0)
  const [index, setIndex] = useState(0)
  const providers = useWorkbench(state => state.providers)
  const image = canvasImageOptions(canvasImageEditProviders(providers), s.editModel)
  const provider = image.providers.find(p => p.id === image.selection.providerId)
  const model = pickDefaultImageModel(provider, image.selection.model)
  const probe = useRemixProbe(path)
  const length = probe?.info?.durationSeconds ?? 0
  const frames = s.frameSource === path ? s.frames ?? [] : []
  const current = frames[index] ?? frames[0]
  const running = useRef(false)
  async function perform(label: string, action: () => Promise<void>) {
    if (running.current) return
    running.current = true
    setBusy(label)
    report('')
    try { await action() } catch (e) { report(String(e)) }
    finally { running.current = false; setBusy('') }
  }
  async function extract(times: number[]) {
    const candidates = times.filter(t => !frames.some(f => Math.abs(f.at - t) < .02))
    if (!candidates.length) throw Error('当前时间已选帧')
    const next = [...frames]
    for (const at of candidates.slice(0, 6 - frames.length)) {
      if (stop.current) return
      const original = await api.canvasVideoSegment(path, frameWindow(at, length), 'still')
      next.push({ at, original })
    }
    next.sort((a,b) => a.at - b.at)
    setIndex(next.findIndex(f => f.at === candidates[0]))
    update({ frames: next, frameSource: path })
  }
  function replace(frame: RemixFrame, changes: Partial<RemixFrame>) {
    update({ frames: frames.map(f => f === frame ? { ...f, ...changes } : f) })
  }
  async function redraw(targets: RemixFrame[], promptOnly = false) {
    const upstream = await data.onEnsureUpstream?.()
    const refs = resolveOrderedReferenceImages(upstream?.imagePaths ?? data.linkedImagePaths, data.referencePaths, data.imageOrder, data.excludedLinkedPaths)
    if (refs.length > 9) throw Error('最多 9 张替换参考图')
    if ((upstream?.connected.video ?? [path])[0] !== path) throw Error('原片已变化，请重新选帧')
    const next = frames.map(f => ({ ...f }))
    for (const [i, target] of targets.entries()) {
      if (stop.current) break
      const frame = next[frames.indexOf(target)]
      const save = () => update({ frames: next.map(f => ({ ...f })) })
      const instruction = [s.editPrompt ?? defaultEdit, upstream?.upstreamText, data.userPrompt, frame.prompt].filter(Boolean).join('\n')
      const referencePaths = [frame.original, ...refs]
      if (promptOnly) {
        const chat = canvasChatOptions(providers, data).selection
        if (!chat.providerId || !chat.model) throw Error('请配置识图模型')
        const response = await api.runCanvasChatStream({ providerId: chat.providerId, model: chat.model,
          runId: crypto.randomUUID(), imagePaths: referencePaths,
          userPrompt: '第一张为待编辑原帧，其余是替换素材。只写本帧图像编辑指令，明确主体所在位置和保留内容。\n' + instruction })
        if (!response.reply.trim() || response.cancelled) throw Error('未生成编辑提示词')
        frame.prompt = response.reply
        save()
        continue
      }
      setBusy('重绘 ' + (i + 1) + ' / ' + targets.length)
      if (!frame.taskId) {
        if (!provider || !model) throw Error('请配置支持图片编辑的 API')
        if (referencePaths.length > getImageProviderLimits(provider, model).maxReferences) throw Error('原帧和参考图总数超出重绘模型上限')
        const { size } = resolvePaintParams({ paintRatio: s.editRatio ?? '16:9', paintResolution: s.editResolution ?? '2K' }, provider, model)
        const task = await api.createTask({ kind: 'image2image', providerId: provider.id, model, prompt: instruction,
          referencePaths, params: { size, n: 1 } })
        frame.taskId = task.id
        save()
      }
      const taskId = frame.taskId
      let task = await api.getTask(taskId)
      while (task.status === 'queued' || task.status === 'running') {
        if (stop.current) { await api.cancelTask(taskId); return }
        await new Promise(resolve => setTimeout(resolve, 1200))
        task = await api.getTask(taskId)
      }
      delete frame.taskId
      if (task.status !== 'succeeded' || !task.resultPaths[0]) {
        save()
        throw Error(task.error || '该帧未完成，请单独重试')
      }
      frame.edited = task.resultPaths[0]
      frame.useOriginal = false
      save()
    }
  }
  return <div className="rm-panel">
    <div className="vc-section-head">
      <CreativeInputPort id="video:frames" label="连接原片视频以选取关键帧" />
      <span className="vc-section-title">关键帧<span className="vc-count">{data.connected?.['image:frames']?.length || frames.length}/6</span></span>
      <button type="button" className="vc-chip-btn" disabled={!!data.connected?.['image:frames']?.length || !length || frames.length >= 6} onClick={() => void perform('正在选帧', () => extract([time]))}>添加当前帧</button>
      <button type="button" className="vc-chip-btn" disabled={!!data.connected?.['image:frames']?.length || !length || frames.length >= 6} onClick={() => void perform('正在提取', () => extract([.12,.5,.88].map(r => roundTime(length*r))))}>建议三帧</button>
    </div>
    <div className="vc-section-head">
      <CreativeInputPort id="image:frames" label="连接关键帧图片，按顺序均分原片时长" />
      <span className="vc-section-title">图片关键帧</span>
      <button type="button" className="vc-chip-btn" disabled={!length || !!data.connected?.['image:frames']?.length}
        onClick={() => data.pickCanvasImages?.([], 6, paths => {
          if (paths.length) update({ frames: canvasFrames(paths, length), frameSource: path })
        })}>画布选帧</button>
    </div>
    {!!data.connected?.['image:frames']?.length && <div className="rm-frames">
      {data.connected['image:frames'].map((p,i) => <NodeImage key={p} path={p} thumbnail label={'连线关键帧 ' + (i+1)} />)}
    </div>}
    <small className="vc-hint">图片按顺序均分原片时长。连线优先，断开后恢复本地选帧。</small>
    {!path ? <div className="vc-empty-hint">连接一条原片后可选取 1–6 帧</div>
      : !length ? <small className="vc-notice">{probe?.error || '读取原片…'}</small>
        : <RemixPreview path={path} seconds={length} large={(probe?.info?.fileSizeBytes ?? 0) > 128 * 1024 * 1024} value={time} change={setTime} />}
    {current && !data.connected?.['image:frames']?.length && <>
      <div className="rm-frames">{frames.map((f,i) => <button type="button" key={f.at} aria-pressed={current === f} onClick={() => setIndex(i)}>
        <NodeImage path={selectedFrames([f])[0]} thumbnail label={'关键帧 ' + (i+1)} />
        <span>{f.at.toFixed(2)}s</span>
      </button>)}</div>
      <div className="vc-row">
        <strong>{current.edited && !current.useOriginal ? '使用重绘图' : '使用原帧'}</strong>
        {current.edited && <button type="button" className="vc-chip-btn" onClick={() => replace(current, { useOriginal: !current.useOriginal })}>切换原图 / 重绘</button>}
        <button type="button" className="vc-ghost-btn" disabled={!!current.taskId} onClick={() => { setIndex(0); update({ frames: frames.filter(f => f !== current) }) }}>移除此帧</button>
      </div>
      <details>
        <summary>关键帧重绘 · {model || '选择图片编辑 API'}</summary>
        <div className="vc-disclosure-body">
          <ModelFields label="重绘" providers={image.providers} value={{ providerId: provider?.id, model }}
            modelsFor={imageModelsForProvider} onChange={editModel => update({ editModel })} />
          <div className="vc-grid">
            <label>重绘比例
              <select aria-label="重绘比例" value={s.editRatio ?? '16:9'} onChange={e => update({ editRatio: e.target.value as CreativeSettings['editRatio'] })}>
                {['16:9','9:16','1:1','3:4','4:3'].map(v => <option key={v}>{v}</option>)}</select>
            </label>
            <label>重绘尺寸
              <select aria-label="重绘尺寸" value={s.editResolution ?? '2K'} onChange={e => update({ editResolution: e.target.value as CreativeSettings['editResolution'] })}>
                {['1K','2K','4K'].map(v => <option key={v}>{v}</option>)}</select>
            </label>
          </div>
          <label>通用重绘要求
            <textarea aria-label="通用重绘要求" value={s.editPrompt ?? defaultEdit} onChange={e => update({ editPrompt: e.target.value })} />
          </label>
          <label>当前帧要求
            <textarea aria-label="当前帧要求" placeholder="当前帧的额外要求" value={current.prompt ?? ''} onChange={e => replace(current, { prompt: e.target.value })} />
          </label>
          <div className="vc-row">
            <button type="button" className="vc-chip-btn" onClick={() => void perform('生成本帧提示词', () => redraw([current], true))}>生成本帧提示词</button>
            <button type="button" className="vc-chip-btn" onClick={() => void perform('重绘中', () => redraw([current]))}>{current.taskId ? '查询进度' : '重绘本帧'}</button>
            <button type="button" className="vc-chip-btn" disabled={frames.every(f => f.edited)} onClick={() => void perform('重绘中', () => redraw(frames.filter(f => !f.edited)))}>重绘未完成帧</button>
          </div>
        </div>
      </details>
    </>}
  </div>
}
