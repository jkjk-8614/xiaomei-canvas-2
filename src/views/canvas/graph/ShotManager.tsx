import { useEffect, useRef, useState } from 'react'
import { canvasImageOptions, imageModelsForProvider } from '../../../providerCapabilities'
import { useWorkbench } from '../../../store'
import { paintCapabilities } from '../paint/canvasPaintParams'
import { ModelFields, NodeImage, type NodePatch } from './CanvasNodeTools'
import type { AdvancedData } from './advancedTypes'
import { selectShotTargets, planManagedShots, type ShotBinding } from './shotManagerModel'
import './ShotManager.css'

const labels: Record<string, string> = {
  ready: '待出图', running: '生成中', queued: '排队中', succeeded: '已完成',
  failed: '失败', cancelled: '已取消', unknown: '状态未知',
}

export function ShotManager({ data, patch }: { data: AdvancedData; patch: NodePatch }) {
  const providers = useWorkbench(s => s.providers)
  const image = canvasImageOptions(providers, data.imageModel)
  const provider = image.providers.find(p => p.id === image.selection.providerId)
  const caps = paintCapabilities(provider, image.selection.model)
  const ratios = caps.ratios.map(r => r.key).filter(k => k !== 'custom' && k !== 'match_input')
  const resolutions = caps.canvasModel?.resolutions ?? ['1K', '2K', '4K']
  const resolution = resolutions.find(r => r === data.shotResolution) ?? resolutions[0]
  const tables = data.shotTables ?? []
  const table = tables.length === 1 ? tables[0] : undefined
  const bindings = data.shotBindings ?? {}
  const { assets, drafts, shots, missing } = planManagedShots(table ?? { columns: [], rows: [] }, data.connected.image ?? [], bindings)
  const children = data.shotChildren ?? []
  const excluded = data.shotExcluded ?? []
  const active = children.filter(c => ['running', 'queued'].includes(c.status))
  const [mode, setMode] = useState('pending')
  const [review, setReview] = useState('')
  const [busy, setBusy] = useState(false)
  const [paused, setPaused] = useState(false)
  const queue = useRef<string[]>([])
  const submitting = useRef(false)
  const hold = useRef(false)
  useEffect(() => () => { queue.current = [] }, [])

  const targets = selectShotTargets(children, excluded, mode)
  const signature = JSON.stringify(targets)
  const update = (path: string, value: ShotBinding) => patch({ shotBindings: { ...bindings, [path]: value } })
  async function submit() {
    if (submitting.current) return
    submitting.current = true
    setBusy(true)
    try {
      while (!hold.current && queue.current.length) {
        const id = queue.current.shift()!
        await data.runShot?.(id)
      }
    } finally {
      submitting.current = false
      if (!queue.current.length) {
        setBusy(false)
        setPaused(false)
      }
    }
  }
  if (children.length) return <div className="shot-manager">
    <strong>已完成 {children.filter(c => c.status === 'succeeded').length} / {children.length} 镜</strong>
    <span>在右侧绘画节点修改提示词和参考图，勾选本次要生成的镜头。</span>
    <div className="shot-scroll nowheel">
      {children.map(c => <label key={c.id} className="shot-line">
        <input type="checkbox" checked={!excluded.includes(c.id)} disabled={busy} onChange={e => {
          setReview('')
          patch({ shotExcluded: e.target.checked ? excluded.filter(id => id !== c.id) : [...excluded, c.id] })
        }} />
        <span>{c.title}</span><small>{c.count} 张 · {labels[c.status]}</small>
      </label>)}
    </div>
    {!busy && <>
      <select aria-label="生成范围" value={mode} onChange={e => { setMode(e.target.value); setReview('') }}>
        <option value="pending">仅生成未出图镜头</option><option value="failed">仅重试失败镜头</option>
        <option value="all">全部勾选镜头（含已完成）</option>
      </select>
      {review === signature ? <>
        <strong>将提交 {targets.length} 镜，共 {targets.reduce((sum, c) => sum + c.count, 0)} 张，可能消耗额度。</strong>
        <div className="canvas-tool-fields">
          <button onClick={() => setReview('')}>返回检查</button>
          <button className="primary" onClick={() => {
            if (submitting.current) return
            setReview('')
            queue.current = targets.map(c => c.id)
            hold.current = false
            void submit()
          }}>确认批量出图</button>
        </div>
      </> : <button className="primary" disabled={!targets.length || !image.selection.model}
        onClick={() => setReview(signature)}>{image.selection.model ? '批量出图 · ' + targets.length + ' 镜' : '请先配置生图模型'}</button>}
    </>}
    {busy && <button onClick={() => {
      hold.current = !paused
      setPaused(!paused)
      if (paused) void submit()
    }}>{paused ? '继续提交' : '暂停后续提交'}</button>}
    {(busy || active.length > 0) ? <button onClick={() => {
      queue.current = []
      setPaused(false)
      if (!submitting.current) setBusy(false)
      for (const c of active) if (c.taskId) void useWorkbench.getState().cancelTask(c.taskId)
    }}>停止提交并取消进行中的镜头</button> :
      <button title="保留画布上的绘画节点，解除本批关联" onClick={() => patch({ shotBatch: undefined, shotExcluded: [] })}>保留节点，开始新一批</button>}
  </div>

  return <div className="shot-manager">
    <strong>{!table ? tables.length > 1 ? '请只连接一张分镜表' : '请连接分镜表的「全部」输出口'
      : drafts.length ? drafts.length + ' 个有效镜头 · ' + assets.length + ' 张参考图' : '请在分镜表中填写画面内容'}</strong>
    <span>将角色、场景或风格图连到图片入口。同一角色的多张图请填相同名字。</span>
    <div className="shot-scroll nowheel">
      {assets.map(({ path, binding, rows }) => <details key={path}>
        <summary><NodeImage path={path} label={binding.name} thumbnail /> {binding.role} · {binding.name}　{rows.length ? rows.length + ' 镜' : '未匹配'}</summary>
        <div className="shot-asset">
          <select aria-label="参考类型" value={binding.role} onChange={e => update(path, { ...binding, role: e.target.value, rows: undefined })}>
            {['人物', '场景', '道具', '风格', '通用'].map(role => <option key={role}>{role}</option>)}
          </select>
          <input aria-label="匹配名称" placeholder="脚本中的名称" value={binding.name}
            onChange={e => update(path, { ...binding, name: e.target.value })} />
        </div>
        <div className="canvas-tool-fields">
          <button onClick={() => update(path, { ...binding, rows: undefined })}>自动匹配</button>
          <button onClick={() => update(path, { ...binding, rows: shots.map(s => s.index) })}>全选</button>
          <button onClick={() => update(path, { ...binding, rows: [] })}>清空</button>
        </div>
        {shots.map(s => <label className="shot-line" key={s.index} title={s.prompt}>
          <input type="checkbox" checked={rows.includes(s.index)} onChange={e => update(path, { ...binding,
            rows: e.target.checked ? [...rows, s.index] : rows.filter(i => i !== s.index) })} />
          <span>{s.title} · {s.prompt}</span>
        </label>)}
      </details>)}
      {missing.length > 0 && <p>请核对未匹配的参考图：{missing.map(r => r.name).join('、')}</p>}
    </div>
    <ModelFields label="生图" providers={image.providers} modelsFor={imageModelsForProvider}
      value={image.selection} onChange={imageModel => patch({ imageModel, shotRatio: undefined, shotResolution: undefined })} />
    <div className="canvas-tool-fields">
      <label>比例<select value={data.shotRatio ?? ''} onChange={e => patch({ shotRatio: e.target.value })}>
        <option value="">跟随脚本</option>{ratios.map(r => <option key={r}>{r}</option>)}
      </select></label>
      {!caps.isFlow && <label>分辨率<select value={resolution} onChange={e => patch({ shotResolution: e.target.value })}>
        {resolutions.map(r => <option key={r}>{r}</option>)}
      </select></label>}
      <label>每镜张数<select value={data.count ?? 1} onChange={e => patch({ count: Number(e.target.value) })}>
        {[1, 2, 3, 4].map(n => <option key={n}>{n}</option>)}
      </select></label>
    </div>
    <button className="primary" disabled={!drafts.length} onClick={() => data.onTablePaint?.({
      drafts: drafts.map(d => ({ ...d, ratio: data.shotRatio || d.ratio })),
      selection: image.selection, generate: false, count: data.count,
      resolution: resolution === '4K' || resolution === '2K' ? resolution : '1K',
    })}>{drafts.length ? '创建 ' + drafts.length + ' 个分镜绘画节点' : '创建分镜绘画节点'}</button>
    <small>仅创建节点。检查后再确认批量出图。</small>
  </div>
}
