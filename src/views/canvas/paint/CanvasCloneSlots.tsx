import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Handle, Position, useUpdateNodeInternals } from '@xyflow/react'
import { api } from '../../../api'
import { IconCanvas, IconChevronLeft, IconCube, IconImageTool, IconPlus, IconTrash } from '../../../components/NavIcons'
import { NodeDialogFrame, NodeError, NodeImage, type ConnectedInputs, type NodePatch } from '../graph/CanvasNodeTools'
import { useNodeAction } from '../graph/canvasNodeData'
import { fileName } from '../graph/canvasNodePorts'

type CloneSlotId = 'image' | 'image:template' | 'image:other'
export type CloneExcluded = Partial<Record<CloneSlotId, string[]>>
export type CloneProductRoles = Record<string, 'secondary' | 'gift'>

export function CanvasCloneSlots({ id, connected, local, excluded, roles, composite, disabled, canDrag, patch }: {
  id: string
  connected: ConnectedInputs
  local?: ConnectedInputs
  excluded?: CloneExcluded
  roles?: CloneProductRoles
  composite: boolean
  disabled: boolean
  canDrag?: boolean
  patch: NodePatch
}) {
  const [preview, setPreview] = useState<{ path: string }>()
  const frame = useRef<HTMLDialogElement>(null)
  const updateNodeInternals = useUpdateNodeInternals()
  const action = useNodeAction()
  const slots: [CloneSlotId, string][] = [['image', composite ? '主产品图' : '产品图'], ['image:template', '版式模板']]
  if (composite) slots.push(['image:other', '其他产品参考'])
  const hiddenOtherPort = !composite
  const slotGeometry = slots.map(([key]) => (connected[key]?.length || local?.[key]?.length || 0) > 0).join(',')

  useEffect(() => { updateNodeInternals(id) }, [id, slotGeometry, hiddenOtherPort, updateNodeInternals])
  useLayoutEffect(() => { if (preview) frame.current?.showModal() }, [preview])

  function changeFiles(slot: CloneSlotId, paths: string[], omitted = excluded?.[slot] ?? []) {
    const next = new Set(paths)
    patch({ slotPaths: { ...local, [slot]: paths }, cloneExcluded: {
      ...excluded, [slot]: omitted.filter(path => next.has(path)),
    } })
  }

  function choose(slot: CloneSlotId, paths: string[]) {
    void action.run(async () => {
      const picked = await api.pickImageFiles(true)
      if (!picked.length) return
      changeFiles(slot, [...new Set([...paths, ...picked])], (excluded?.[slot] ?? []).filter(path => !picked.includes(path)))
    })
  }

  return <div className="canvas-image-slots is-clone">
    {hiddenOtherPort && <Handle id="image:other" type="target" position={Position.Left}
      className="xm-handle canvas-clone-hidden-port" isConnectable={false} />}
    {slots.map(([key, label]) => {
      const links = connected[key] ?? []
      const paths = [...new Set(links.length ? links : local?.[key] ?? [])]
      const omitted = excluded?.[key] ?? []
      const active = paths.filter(path => !omitted.includes(path))
      const product = key === 'image'
      const other = key === 'image:other'
      return <div className="canvas-image-slot" key={key}>
        <div className="canvas-tool-row canvas-clone-slot-heading">
          <Handle id={key} type="target" position={Position.Left} title={`输入${label}`} className="xm-handle canvas-role-port" />
          <span className="canvas-slot-symbol">{product ? <IconCube size={16} /> : other ? <IconImageTool tool="copy" size={15} /> : <IconCanvas size={16} />}</span>
          <strong>{label}</strong>
          {!!paths.length && <small>{active.length} / {paths.length}</small>}
          {!links.length && <button type="button" className={`canvas-slot-pick${paths.length ? ' is-icon' : ''}`}
            aria-label={`上传${label}`} title={`上传${label}`} disabled={disabled || action.busy} onClick={() => choose(key, paths)}>
            <IconPlus size={15} />{!paths.length && '连线或上传'}
          </button>}
        </div>
        {!!paths.length && <div className="canvas-clone-images nowheel">
          {paths.map((path, index) => {
            const picked = active.indexOf(path)
            const name = fileName(path)
            const role = product && picked >= 0 ? picked === 0 ? '主图' : '细节' : String(index + 1)
            const thumbnailLabel = `${label} ${index + 1}${product && picked >= 0 ? picked === 0 ? ' 产品主图' : ' 细节补充' : ''} ${name}`
            return <div className="canvas-clone-image" key={path}>
              <button className="canvas-clone-image-pick" type="button" aria-label={thumbnailLabel} aria-pressed={picked >= 0}
                title={thumbnailLabel} disabled={disabled} onClick={() => patch({ cloneExcluded: {
                  ...excluded, [key]: picked >= 0 ? [...omitted, path] : omitted.filter(item => item !== path),
                } })}>
                <NodeImage path={path} label={name} canDrag={canDrag} />
                <span>{role}</span>
              </button>
              <div className="canvas-clone-image-actions">
                <button type="button" aria-label={`预览 ${name}`} title="预览" aria-haspopup="dialog"
                  onClick={() => setPreview({ path })}><IconImageTool tool="expand" size={11} /></button>
                {!links.length && <>
                  <button type="button" aria-label={`向前移动 ${name}`} title="向前移动" disabled={!index || disabled}
                    onClick={() => {
                      const ordered = [...paths]
                      ordered[index] = paths[index - 1]
                      ordered[index - 1] = path
                      changeFiles(key, ordered)
                    }}><IconChevronLeft size={12} /></button>
                  <button type="button" aria-label={`移除 ${name}`} title="移除" disabled={disabled}
                    onClick={() => changeFiles(key, paths.filter(item => item !== path))}><IconTrash size={11} /></button>
                </>}
              </div>
              {other && <select value={roles?.[path] ?? 'secondary'} aria-label={`${name}的角色`} disabled={disabled}
                onChange={event => patch({ cloneProductRoles: { ...roles, [path]: event.target.value } })}>
                <option value="secondary">次要</option><option value="gift">赠品</option>
              </select>}
            </div>
          })}
        </div>}
        {product && <small className="canvas-clone-slot-hint">同一产品：已选图 1 为主图，其余为细节补充</small>}
        {other && <small className="canvas-clone-slot-hint">次要产品或赠品按真实比例与主产品同图展示</small>}
      </div>
    })}
    <NodeError error={action.error} />
    {preview && <NodeDialogFrame key={preview.path} dialog={frame} title={fileName(preview.path)} closeIcon className="canvas-clone-preview"
      onOpenChange={() => { if (!frame.current?.open) setPreview(undefined) }}>
      <NodeImage path={preview.path} label={fileName(preview.path)} />
    </NodeDialogFrame>}
  </div>
}
