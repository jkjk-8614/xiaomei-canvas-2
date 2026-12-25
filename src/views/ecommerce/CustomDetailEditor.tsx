import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { api } from '../../api'
import { NodeDialogFrame, NodeImage } from '../canvas/graph/CanvasNodeTools'
import { scenes, sceneFields, type Scene } from './customDetailPlan'
import type { BatchScreenItem } from '../canvas/batch/CanvasBatchOverview'
import type { DetailScreen } from './detailPlanner'
import { textPositions } from '../canvas/batch/batchTypography'
import './CustomDetailEditor.css'

export function CustomDetailEditor({ index, initial, references, images, ratios, ratio, local, locked, preview, save, close }: {
  index: number
  initial: BatchScreenItem
  references: string[]
  images: { path: string; label: string }[]
  ratios: string[]
  ratio: string
  local: boolean
  locked: boolean
  preview: (item: BatchScreenItem) => BatchScreenItem
  save: (item: BatchScreenItem, generate: boolean) => void
  close: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [row, setRow] = useState(initial)
  const [error, setError] = useState('')
  const d = row.detail!
  const item = preview(row)
  const bound = d.singleImage || d.reference
  const update = (patch: Partial<DetailScreen>) => setRow({ ...row, detail: { ...d, ...patch } })
  const otherImages = images.filter(image => !references.includes(image.path))
  useEffect(() => { dialog.current?.showModal() }, [])

  async function pick() {
    try {
      const [path] = await api.pickImageFiles(false)
      if (path) update({ singleImage: path, reference: null })
    } catch (e) { setError(String(e)) }
  }

  return createPortal(
    <NodeDialogFrame title={`编辑第 ${index + 1} 屏`} dialog={dialog} className="custom-detail-editor"
      closeIcon onOpenChange={open => { if (!open) close() }}>
      <div className="custom-detail-fields nowheel">
        <div className="custom-detail-ref">
          {bound && <NodeImage path={bound} thumbnail label="本屏参考图预览" />}
          <label>本屏参考图
            <select aria-label="本屏参考图" value={bound ?? ''} onChange={e => {
              const path = e.target.value
              update(references.includes(path) ? { reference: path, singleImage: undefined }
                : { reference: null, singleImage: path || undefined })
            }}>
              <option value="">不使用参考图</option>
              {references.map((path, i) => <option key={i} value={path}>参考图 {i + 1} · {path.split(/[\\/]/).pop()}</option>)}
              {bound && !references.includes(bound) && !otherImages.some(x => x.path === bound) &&
                <option value={bound}>{d.singleImage ? bound.split(/[\\/]/).pop() : '原图已断开，请更换'}</option>}
              {otherImages.map((x, i) => <option key={i} value={x.path}>画布 · {x.label}</option>)}
            </select>
          </label>
          <button type="button" onClick={() => void pick()}>本地图片</button>
        </div>
        {local && <small>本地字体模式只发送商品图，参考图不会传给生图模型。</small>}
        <label>场景类型<select value={d.scene} onChange={e => update({ ...sceneFields(e.target.value as Scene), visible: true })}>
          {Object.keys(scenes).map(name => <option key={name}>{name}</option>)}
        </select></label>
        <label>页面比例<select value={d.pageRatio ?? ''} onChange={e => update({ pageRatio: e.target.value })}>
          <option value="">跟随整组 · {ratio}</option>
          {ratios.map(r => <option key={r}>{r}</option>)}
        </select></label>
        <label>本屏模特<select value={d.modelOverride ?? ''} onChange={e => update({ modelOverride: (e.target.value || undefined) as DetailScreen['modelOverride'] })}>
          <option value="">跟随整组</option><option value="显示">模特出镜</option><option value="隐藏">无模特</option>
        </select></label>
        <label>商品出镜<select value={d.visible ? 'yes' : 'no'} onChange={e => update({
          visible: e.target.value === 'yes', subject: e.target.value === 'yes' ? scenes[d.scene!][1] : '通过环境与信息表达主题',
        })}><option value="yes">展示商品</option><option value="no">不展示商品</option></select></label>
        <label className="wide">主标题<input value={row.headline} placeholder="待补充主标题，可用 | 换行" onChange={e => setRow({ ...row, headline: e.target.value })} /></label>
        {([['subtitle','副标题'],['tags','本屏卖点（顿号分隔）'],['specs','参数（仅标参数模式）'],['subject','画面主体与镜头']] as const).map(([key,label]) =>
          <label className="wide" key={key}>{label}<input value={d[key]} onChange={e => update({ [key]: e.target.value })} /></label>)}
        <label className="wide">策划重点（不上图）<textarea rows={2} value={row.focus ?? ''} onChange={e => setRow({ ...row, focus: e.target.value })} /></label>
        {local && <label>本地排版位置<select value={d.textPosition} onChange={e => update({ textPosition: e.target.value })}>
          {textPositions.map(x => <option key={x}>{x}</option>)}
        </select></label>}
        <label className="wide">本屏提示词<textarea rows={8} value={item.prompt} onChange={e => setRow({
          ...row, prompt: e.target.value, detail: { ...d, manual: true },
        })} /></label>
        {d.manual ? <div className="wide"><small>手写提示词已锁定，字段修改不会覆盖正文。</small>
          <button type="button" onClick={() => update({ manual: false })}>恢复自动组合</button></div>
          : <small>文案按整组文字设置组合。直接改写提示词后，本屏保留手写内容。</small>}
        {error && <small role="alert">{error}</small>}
      </div>
      <footer>
        <button type="button" disabled={locked} onClick={() => save(item, false)}>仅保存参数</button>
        <button type="button" className="custom-detail-run" disabled={locked || !item.prompt.trim()}
          onClick={() => save(item, true)}>{item.taskId ? '重新生成' : '生成本屏'}</button>
      </footer>
    </NodeDialogFrame>, document.body)
}
