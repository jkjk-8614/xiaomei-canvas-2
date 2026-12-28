import { imageTaskFailureReason } from '../../../imageTaskFailure'
import { canvasImageEditProviders, canvasImageOptions } from '../../../providerCapabilities'
import { useWorkbench } from '../../../store'
import { CANVAS_IMAGE_RESOLUTIONS } from './canvasImageSizing'
import { characterInput, reusableCharacterPaths } from './characterViews'
import { Handle, Position } from '@xyflow/react'
import { RequestField } from './AdvancedFields'
import { ImageSlots, ModelFields, NodeChoices, NodeError, type NodePatch } from './CanvasNodeTools'
import type { AdvancedData } from './advancedTypes'
import { canvasImageSlots } from './canvasNodePorts'

export function CharacterViews({ id, data, patch }: { id: string; data: AdvancedData; patch: NodePatch }) {
  const providers = useWorkbench(state => state.providers)
  const options = canvasImageOptions(canvasImageEditProviders(providers, { includeDreamina: true }), data.imageModel)
  const error = data.characterError
  const paths = data.characterPaths ?? []
  const input = characterInput(data, [data.upstreamText ?? ''], data.connected.image ?? [])
  const resume = reusableCharacterPaths(input, data.characterSignature, paths).length > 0
  const missing = paths[0] ? '三视图' : '特写'
  const busy = Boolean(data.running)
  const status = data.upstreamWaitingLabel || (resume ? '正在生成' + missing + ' · 2/2'
    : input.reference ? '正在生成特写和三视图' : '正在生成特写 · 1/2')
  return <>
    <ImageSlots inputPort slots={canvasImageSlots(data.kind)} connected={data.connected} local={data.slotPaths}
      patch={patch} limits={{ image: 1 }} canDrag={data.canDragImage} />
    {data.connected.image?.length > 1 && <small>使用连接的第一张人物参考图</small>}
    <RequestField data={data} patch={patch} label={<span className="character-description-label">
      <Handle id="prompt" type="target" position={Position.Left} title="输入文本" className="xm-handle" />
      {data.upstreamText ? '补充要求（已连接文本）' : '人物描述'}
    </span>}
      placeholder="例如，短发女侦探，米色风衣，黑色短靴。有参考图时可留空。" />
    <ModelFields label="生图" providers={options.providers} value={options.selection}
      onChange={imageModel => patch({ imageModel })} />
    <div className="canvas-tool-row">
      <span>分辨率</span>
      <NodeChoices label="分辨率" values={CANVAS_IMAGE_RESOLUTIONS} value={input.resolution}
        disabled={busy} onChange={renderResolution => patch({ renderResolution })} />
    </div>
    <label className="canvas-guard-switch-row nodrag">
      <span><strong>三视图人脸抹除</strong><small>仅抹除全身图的五官，保留正面特写</small></span>
      <input type="checkbox" role="switch" aria-label="三视图人脸抹除" {...({ switch: '' } as Record<string, string>)}
        checked={input.eraseViewsFace} disabled={busy} onChange={event => patch({ eraseViewsFace: event.target.checked })} />
    </label>
    <button type="button" className="primary" onClick={() => data.onCharacterRun?.(id, busy)}>
      {busy ? status + ' · 取消' : resume ? '继续生成' + missing : '生成特写和三视图 · 2 张'}
    </button>
    <NodeError error={error ? imageTaskFailureReason(error) : undefined} />
    <div className="character-outputs">
      <small>上口 · 正面特写 9:16</small>
      <small>下口 · 全身三视图 16:9</small>
    </div>
  </>
}
