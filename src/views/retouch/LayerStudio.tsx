import { useEffect, useRef } from 'react'
import { type CanvasLayerJob } from '../../api'
import { Glyph } from './LayerControls'
import { LayerWorkspace, type LayerWorkspaceProps } from './LayerWorkspace'
import './LayerStudio.css'
export type { LayerWorkspaceProps } from './LayerWorkspace'
export { LayerWorkspace } from './LayerWorkspace'

type FullscreenProps = LayerWorkspaceProps & {
  onClose: () => void
  onSettings?: (revision: number, draft: CanvasLayerJob['draft']) => void
}

export function LayerStudio(props: FullscreenProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const latestRef = useRef<{ revision: number; draft: CanvasLayerJob['draft'] }>({
    revision: props.job.revision ?? 0,
    draft: props.job.draft,
  })

  useEffect(() => {
    const node = dialog.current
    if (node && !node.open) node.showModal()
  }, [])

  const closeAndSync = () => {
    props.onSettings?.(latestRef.current.revision, latestRef.current.draft)
    props.onClose()
  }

  return (
    <dialog
      ref={dialog}
      className="layer-studio nodrag nopan nowheel"
      aria-label="图层分解全屏精修"
      onCancel={e => {
        e.preventDefault()
        closeAndSync()
      }}
    >
      <div className="ls-dialog-topbar">
        <div className="ls-dialog-title">
          <Glyph name="layers" size={16} />
          <h1>图层分解 · {props.job.draft?.length ?? props.job.layers.filter(l => l.path).length} 层</h1>
          {props.job.size && (
            <span>
              {props.job.size[0]} × {props.job.size[1]}
            </span>
          )}
        </div>
        <button type="button" className="ls-dialog-close" aria-label="关闭全屏精修" onClick={closeAndSync}>
          <Glyph name="close" size={16} />
          <span>返回画布</span>
        </button>
      </div>
      <div className="ls-dialog-body">
        <LayerWorkspace
          {...props}
          variant="fullscreen"
          onClose={closeAndSync}
          onDraftSaved={(rev, draft) => {
            latestRef.current = { revision: rev, draft }
            props.onDraftSaved?.(rev, draft)
          }}
          onPublished={(rev, draft) => {
            latestRef.current = { revision: rev, draft }
            props.onPublished?.(rev, draft)
          }}
        />
      </div>
    </dialog>
  )
}
