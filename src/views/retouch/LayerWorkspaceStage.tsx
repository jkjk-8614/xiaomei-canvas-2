import type { LayerWorkspaceProps } from './LayerWorkspace'
import type { useLayerWorkspaceState } from './useLayerWorkspaceState'
import { LayerStage } from './LayerStage'
import { makePlane } from './layerWorkspaceModel'

type Props = Pick<LayerWorkspaceProps, 'source' | 'variant' | 'stageTopLeft'> & {
  state: ReturnType<typeof useLayerWorkspaceState>
}

export function LayerWorkspaceStage({ state, source, variant, stageTopLeft }: Props) {
  const {
    mode, layers, ids, background, setMode, images, size, select, patch, modify, begin,
    exploded, fallback, busy, setTab, textEditorRef, message, dirty, saved, setMessage,
  } = state

  return (
    <div className="ls-stage-wrap">
      <LayerStage
        layers={
          mode === 'original'
            ? [{ ...makePlane('原图', source.sourcePath, 'original', 'background'), locked: true }]
            : layers
        }
        selected={mode === 'original' ? [] : ids}
        background={background}
        mode={mode}
        setMode={setMode}
        images={images}
        size={size}
        compact={variant === 'embedded'}
        select={(id, toggle) => {
          if (mode !== 'original') select(id, toggle)
        }}
        change={(id, props) => {
          const lead = layers.find(p => p.uid === id)
          if (!lead) return
          if (props.scale != null || !ids.includes(id)) patch(id, props, false)
          else
            modify(
              p => ({
                x: p.x + (props.x ?? lead.x) - lead.x,
                y: p.y + (props.y ?? lead.y) - lead.y,
              }),
              false,
            )
        }}
        begin={begin}
        exploded={exploded}
        fallback={fallback}
        busy={!!busy}
        topLeftSlot={stageTopLeft}
        onTextDoubleClick={uid => {
          select(uid)
          setTab('props')
          window.setTimeout(() => textEditorRef.current?.focus(), 40)
        }}
      />
      {(busy || message || (dirty && !saved)) && (
        <button
          type="button"
          className="ls-notice"
          role="status"
          onClick={() => setMessage('')}
        >
          {busy || message || '正在保存草稿…'}
        </button>
      )}
    </div>
  )
}
