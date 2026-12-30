import { useState } from 'react'
import { ImageDirection } from '../images/ImageDirection'
import { adjustmentPrompt, choices, type AdjustmentKind } from '../images/imageAdjustments'
import { ImageSlots, NodeChoices, NodeImage, type NodePatch } from './CanvasNodeTools'
import type { AdvancedData } from './advancedTypes'

export function AdjustmentTool({ id, kind, data, patch }: {
  id: string; kind: AdjustmentKind; data: AdvancedData; patch: NodePatch
}) {
  const [open, setOpen] = useState(false)
  const path = data.connected?.image?.[0] ?? data.slotPaths?.image?.[0]
  const portrait = kind === 'portrait_retouch'
  const strength = data.adjustmentStrength ?? 40
  const edit = (prompt: string) => {
    setOpen(false)
    if (path) data.onOpenSmartEdit?.(id, path, prompt)
  }
  return <>
    <ImageSlots slots={[['image', portrait ? '原图' : '参考图']]} layout="preview" limits={{ image: 1 }}
      connected={data.connected ?? {}} local={data.slotPaths} patch={patch} onPickCanvasImages={data.pickCanvasImages} />
    {portrait ? <>
      {path && path === data.resultSource && data.resultPath &&
        <div className="canvas-tool-thumbs"><NodeImage path={data.resultPath} label="精修结果" canDrag={data.canDragImage} /></div>}
      <button type="button" disabled={!path} onClick={() => path && data.onOpenPortraitRetouch?.(id, path)}>打开人像精修</button>
    </> : <>
      {kind === 'relight' ? <>
        <button type="button" disabled={!path} onClick={() => setOpen(!open)}>调整灯光 · {(data.lightingPreset ?? '三点布光') || '自定义'}</button>
        {open && path && <ImageDirection key={path} id={id} path={path} mode="重打光" close={() => setOpen(false)}
          lighting={data.lighting} lightingPreset={data.lightingPreset} patch={patch} edit={edit} />}
      </> : <>
        <NodeChoices label={data.title} values={choices[kind]} value={data.adjustmentChoice ?? choices[kind][0]}
          onChange={adjustmentChoice => patch({ adjustmentChoice })} />
        <label className="adjustment-strength">强度<input type="range" min={1} max={100} value={strength}
          onChange={event => patch({ adjustmentStrength: event.target.valueAsNumber })} /><output>{strength}%</output></label>
      </>}
      <small>连接绘画节点即可传递参考图和调整参数</small>
      {!open && <button type="button" disabled={!path} onClick={() => edit(adjustmentPrompt(kind, data))}>进入智能改图</button>}
    </>}
  </>
}
