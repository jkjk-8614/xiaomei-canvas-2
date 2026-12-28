import { memo, useLayoutEffect, useState, type CSSProperties, type RefObject } from 'react'
import { MiniMap, ReactFlowProvider, useReactFlow, useStore, useStoreApi, type Node } from '@xyflow/react'
import {
  IconAlignGuides,
  IconAutoAvoid,
  IconFitView,
  IconFollowArrow,
  IconImageTool,
  IconLink,
  IconWifi,
} from '../../components/NavIcons'
import type { AlignmentGuideLine, CanvasNavPrefs } from './canvasNavHelpers'
import './CanvasNavDock.css'

export const CanvasAlignmentGuides = memo(function CanvasAlignmentGuides({
  lines,
}: {
  lines: AlignmentGuideLine[]
}) {
  const transform = useStore(s => lines.length ? s.transform : null)
  if (!transform) return null
  const [tx, ty, zoom] = transform

  return (
    <svg className="canvas-align-guides-layer" aria-hidden="true">
      {lines.map((line, index) => {
        if (line.orientation === 'vertical') {
          const x = line.position * zoom + tx
          const y1 = line.start * zoom + ty
          const y2 = line.end * zoom + ty
          return (
            <g key={`v-${index}-${line.position}`}>
              <line x1={x} y1={y1} x2={x} y2={y2} className="canvas-align-guide-line" />
              <circle cx={x} cy={y1} r={2.5} className="canvas-align-guide-dot" />
              <circle cx={x} cy={y2} r={2.5} className="canvas-align-guide-dot" />
            </g>
          )
        }
        const y = line.position * zoom + ty
        const x1 = line.start * zoom + tx
        const x2 = line.end * zoom + tx
        return (
          <g key={`h-${index}-${line.position}`}>
            <line x1={x1} y1={y} x2={x2} y2={y} className="canvas-align-guide-line" />
            <circle cx={x1} cy={y} r={2.5} className="canvas-align-guide-dot" />
            <circle cx={x2} cy={y} r={2.5} className="canvas-align-guide-dot" />
          </g>
        )
      })}
    </svg>
  )
})

const NavZoomSlider = memo(function NavZoomSlider({
  minZoom,
  maxZoom,
}: {
  minZoom: number
  maxZoom: number
}) {
  const reactFlow = useReactFlow()
  const rawPercent = useStore(state => Math.round(state.transform[2] * 100))
  const [dragging, setDragging] = useState(false)

  const minPct = Math.max(10, Math.round(minZoom * 100))
  const maxPct = Math.min(200, Math.round(maxZoom * 100))
  const sliderPercent = Math.max(minPct, Math.min(maxPct, rawPercent))
  const fillRatio = maxPct > minPct ? ((sliderPercent - minPct) / (maxPct - minPct)) * 100 : 50

  return (
    <div className="canvas-nav-zoom" role="group" aria-label="画布缩放">
      <button
        type="button"
        className="canvas-nav-zoom-step"
        title="缩小画布"
        aria-label="缩小画布"
        disabled={rawPercent <= Math.round(minZoom * 100)}
        onClick={() => void reactFlow.zoomOut({ duration: 150 })}
      >
        −
      </button>
      <div className="canvas-nav-slider-wrap">
        {dragging && (
          <span className="canvas-nav-zoom-bubble" role="status">
            {rawPercent}%
          </span>
        )}
        <input
          type="range"
          className="canvas-nav-slider"
          aria-label="画布缩放"
          aria-valuetext={`${rawPercent}%`}
          title={`画布缩放 ${rawPercent}%（双击重置为 100%）`}
          min={minPct}
          max={maxPct}
          value={sliderPercent}
          style={{ '--zoom-fill': `${fillRatio.toFixed(1)}%` } as CSSProperties}
          onPointerDown={() => setDragging(true)}
          onPointerUp={() => setDragging(false)}
          onBlur={() => setDragging(false)}
          onDoubleClick={() => void reactFlow.zoomTo(1, { duration: 180 })}
          onChange={(event) => void reactFlow.zoomTo(event.currentTarget.valueAsNumber / 100)}
        />
      </div>
      <button
        type="button"
        className="canvas-nav-zoom-step"
        title="放大画布"
        aria-label="放大画布"
        disabled={rawPercent >= Math.round(maxZoom * 100)}
        onClick={() => void reactFlow.zoomIn({ duration: 150 })}
      >
        +
      </button>
    </div>
  )
})

function miniMapNodeColor(node: Node): string {
  if (node.selected) return 'color-mix(in oklab, var(--desktop-accent, #0e7490) 72%, transparent)'
  if (node.type === 'group') return 'rgba(148, 163, 184, 0.24)'
  return 'rgba(148, 163, 184, 0.62)'
}

function miniMapNodeStroke(node: Node): string {
  if (node.selected) return 'var(--desktop-accent, #0e7490)'
  if (node.type === 'group') return 'rgba(100, 116, 139, 0.55)'
  return 'transparent'
}

// MiniMap subscribes directly to its provider. Sample the graph and viewport
// together but keep the main panZoom controller for navigation gestures.
const CanvasMiniMap = memo(function CanvasMiniMap() {
  const source = useStoreApi()
  return <ReactFlowProvider><MiniMapView source={source} /></ReactFlowProvider>
})

function MiniMapView({ source }: { source: ReturnType<typeof useStoreApi> }) {
  const target = useStoreApi()
  useLayoutEffect(() => {
    let timer: number | undefined
    function sync() {
      timer = undefined
      const { nodes, nodeLookup, transform, width, height, panZoom, translateExtent, rfId, ariaLabelConfig } = source.getState()
      target.setState({ nodes, nodeLookup, transform, width, height, panZoom, translateExtent, rfId, ariaLabelConfig })
    }
    sync()
    const unsubscribe = source.subscribe(() => {
      if (timer === undefined) timer = window.setTimeout(sync, 66)
    })
    return () => {
      unsubscribe()
      window.clearTimeout(timer)
    }
  }, [source, target])
  return <MiniMap
    className="canvas-inline-minimap"
    zoomable
    pannable
    position="bottom-left"
    nodeColor={miniMapNodeColor}
    nodeStrokeColor={miniMapNodeStroke}
    nodeStrokeWidth={2}
    nodeBorderRadius={8}
    maskColor="rgba(148, 163, 184, 0.12)"
    maskStrokeColor="transparent"
    maskStrokeWidth={0}
  />
}

export function CanvasNavDock({
  dockRef,
  prefs,
  minZoom,
  maxZoom,
  selectedCount,
  networkOpen,
  networkTone,
  networkTitle,
  onTogglePref,
  onFitView,
  onTidySelected,
  onToggleNetwork,
}: {
  dockRef: RefObject<HTMLDivElement | null>
  prefs: CanvasNavPrefs
  minZoom: number
  maxZoom: number
  selectedCount: number
  networkOpen: boolean
  networkTone: 'ok' | 'warn' | 'idle'
  networkTitle: string
  onTogglePref: (key: keyof CanvasNavPrefs) => void
  onFitView: () => void
  onTidySelected: () => void
  onToggleNetwork: () => void
}) {
  return (
    <section
      ref={dockRef}
      className={`canvas-nav-dock nodrag nopan ${prefs.showMap ? 'has-map' : 'is-compact'}`}
      aria-label="画布导航"
    >
      {prefs.showMap && (
        <div className="canvas-nav-minimap-box" aria-label="画布小地图">
          <CanvasMiniMap />
          {selectedCount >= 2 && (
            <button
              type="button"
              className="canvas-nav-tidy-btn"
              title="将选中的节点按网格整齐排列"
              onClick={() => onTidySelected()}
            >
              <IconImageTool tool="grid" size={13} />
              <span>整理选中</span>
            </button>
          )}
        </div>
      )}

      <div className="canvas-nav-toolbar" role="toolbar" aria-label="画布快捷设置">
        <button
          type="button"
          className={`canvas-nav-btn ${prefs.followDownstream ? 'is-on' : ''}`}
          aria-label="跟随：拖动节点时，下游节点一起位移"
          aria-pressed={prefs.followDownstream}
          title="跟随：拖动节点时，下游节点一起位移"
          onClick={() => onTogglePref('followDownstream')}
        >
          <IconFollowArrow size={15} />
        </button>

        <button
          type="button"
          className={`canvas-nav-btn ${prefs.alignGuides ? 'is-on' : ''}`}
          aria-label="对齐辅助线：拖动节点时显示对齐线"
          aria-pressed={prefs.alignGuides}
          title="对齐辅助线：拖动节点时显示对齐线"
          onClick={() => onTogglePref('alignGuides')}
        >
          <IconAlignGuides size={15} />
        </button>

        <button
          type="button"
          className={`canvas-nav-btn ${prefs.snapGrid ? 'is-on' : ''}`}
          aria-label="吸附：拖动节点时对齐到网格"
          aria-pressed={prefs.snapGrid}
          title="吸附：拖动节点时对齐到网格"
          onClick={() => onTogglePref('snapGrid')}
        >
          <IconLink size={14} />
        </button>

        <button
          type="button"
          className={`canvas-nav-btn ${prefs.autoAvoid ? 'is-on' : ''}`}
          aria-label="自动避让：新建节点自动寻找空位"
          aria-pressed={prefs.autoAvoid}
          title="自动避让：新建节点自动寻找空位"
          onClick={() => onTogglePref('autoAvoid')}
        >
          <IconAutoAvoid size={14} />
        </button>

        <button
          type="button"
          className="canvas-nav-btn"
          aria-label="适配全部节点"
          title="适配全部节点（Ctrl+5）"
          onClick={onFitView}
        >
          <IconFitView size={14} />
        </button>

        <NavZoomSlider minZoom={minZoom} maxZoom={maxZoom} />

        <button
          type="button"
          className={`canvas-nav-btn ${prefs.showMap ? 'is-on' : ''}`}
          aria-label="导航：显示或隐藏小地图"
          aria-pressed={prefs.showMap}
          title="导航：显示或隐藏小地图"
          onClick={() => onTogglePref('showMap')}
        >
          <IconImageTool tool="eye" size={15} />
        </button>

        <button
          type="button"
          className={`canvas-nav-btn canvas-nav-net-btn is-tone-${networkTone} ${networkOpen ? 'is-open' : ''}`}
          aria-label={networkTitle}
          aria-expanded={networkOpen}
          title={networkTitle}
          onClick={onToggleNetwork}
        >
          <IconWifi size={15} />
        </button>
      </div>
    </section>
  )
}
