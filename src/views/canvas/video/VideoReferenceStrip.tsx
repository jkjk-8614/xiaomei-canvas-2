import { type CSSProperties, type FocusEventHandler, type ReactNode, type RefObject } from 'react'
import { IconImageTool, IconX } from '../../../components/NavIcons'
import { NodeImage } from '../graph/CanvasNodeTools'
import { useFloatingNodeMetrics } from '../graph/canvasNodeData'
import { canvasFileKind, fileName } from '../graph/canvasNodePorts'
import { move } from '../graph/advancedOptions'
import { REFERENCE_BADGES } from './videoModel'

export function VideoReferenceStrip({
  paths,
  productPath,
  linked,
  imageBadge = REFERENCE_BADGES.image,
  onInsertMention,
  onRemove,
  onReorder,
}: {
  paths: string[]
  productPath?: string | null
  linked: string[]
  imageBadge?: string
  onInsertMention?: (token: string) => void
  onReorder?: (paths: string[]) => void
  onRemove?: (path: string, button: HTMLButtonElement) => void
}) {
  const counts = { image: 0, video: 0, audio: 0 }
  return (
    <ul className="canvas-video-references nowheel" aria-label="视频参考素材">
      {paths.map((path, index) => {
        const kind = canvasFileKind(path)
        if (kind === 'file') return null
        const number = ++counts[kind]
        const badge = (kind === 'image' ? imageBadge : REFERENCE_BADGES[kind]) + number
        const name = fileName(path)
        const isLinked = linked.includes(path)
        return (
          <li key={path} className={`canvas-video-reference${isLinked ? ' is-linked' : ''}`} title={`${badge} · ${name}`}>
            <button
              type="button"
              className="canvas-video-reference-thumb"
              title={onInsertMention ? `点击插入 @${badge} 到提示词（${name}）` : name}
              aria-label={onInsertMention ? `插入 @${badge}（${name}）` : name}
              onClick={() => onInsertMention?.(`@${badge}`)}
            >
              {kind === 'image' ? (
                <NodeImage path={path} label={`视频参考图 ${badge}`} />
              ) : kind === 'video' ? (
                <IconImageTool tool="video" size={18} />
              ) : (
                <span className="canvas-upload-audio-symbol" />
              )}
              {kind === 'image' && productPath === path && <span className="canvas-video-product-tag">产品</span>}
              <span className="canvas-video-reference-kind">{badge}</span>
            </button>
            <span className="canvas-video-reference-name">{name}</span>
            {onReorder && paths.length > 1 && <span className="vc-reference-order">
              <button type="button" disabled={!index} aria-label={'前移 ' + name}
                onClick={() => onReorder(move(paths, index, -1))}>←</button>
              <button type="button" disabled={index === paths.length - 1} aria-label={'后移 ' + name}
                onClick={() => onReorder(move(paths, index, 1))}>→</button>
            </span>}
            {onRemove && (!isLinked || kind === 'image') && (
              <button
                type="button"
                className="canvas-video-reference-remove"
                aria-label={`移除 ${name}`}
                title={`移除 ${name}`}
                onClick={(event) => onRemove(path, event.currentTarget)}
              >
                <IconX size={11} />
              </button>
            )}
          </li>
        )
      })}
    </ul>
  )
}

export function VideoComposerOverlay({
  id,
  dragging,
  composerRef,
  onBlur,
  children,
}: {
  id: string
  dragging?: boolean
  composerRef: RefObject<HTMLDivElement | null>
  onBlur: FocusEventHandler<HTMLDivElement>
  children: ReactNode
}) {
  const { zoom } = useFloatingNodeMetrics(id, dragging)
  const safeZoom = Math.max(0.25, zoom)
  const composerStyle: CSSProperties = {
    left: '50%',
    // 从卡片内边缘算起，越过 1px 边框后保留固定的屏幕间距。
    top: `calc(100% + 1px + ${20 / zoom}px)`,
    width: 664,
    transform: `translate(-50%, 0) scale(${1 / safeZoom})`,
    transformOrigin: 'top center',
  }

  return (
    <div
      ref={composerRef}
      onBlur={onBlur}
      className="paint-composer canvas-video-composer nodrag nopan nowheel"
      style={composerStyle}
    >
      {children}
    </div>
  )
}
