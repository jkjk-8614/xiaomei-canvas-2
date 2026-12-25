import { type CSSProperties } from 'react'
import type { VideoCapabilities } from './canvasVideoOptions'
import { providerDisplayName } from '../../../providerCapabilities'
import { type NodePatch } from '../graph/CanvasNodeTools'
import { PaintPopover } from '../paint/CanvasPaintControls'
import { VIDEO_RESOLUTION_SIZES, aspectGridColumns, aspectGlyphSize } from './videoModel'
import { type Provider } from '../../../types'

interface Props {
  aspect: string
  resolution: string
  duration: number
  flow: boolean
  count: number
  caps: VideoCapabilities
  running: boolean
  patch: NodePatch
  restrictedResolutionNote: string | undefined
  changeDuration: (value: number) => void
  durationIndex: number
  setSeconds: (seconds: number) => void
  sliderMin: number
  sliderMax: number
  sliderStyle: CSSProperties
  tickPositions: { tick: number; pct: number; }[]
  active: Provider
  model: string
}

export function VideoParameterMenu({
  aspect,
  resolution,
  duration,
  flow,
  count,
  caps,
  running,
  patch,
  restrictedResolutionNote,
  changeDuration,
  durationIndex,
  setSeconds,
  sliderMin,
  sliderMax,
  sliderStyle,
  tickPositions,
  active,
  model,
}: Props) {
  return (
    <PaintPopover
      kind="parameters"
      label="视频生成参数"
      title="生成参数"
      className="composer-pill-select canvas-video-params-trigger"
      panelClassName="canvas-video-params-panel"
      button={
        <span className="canvas-video-summary-segments">
          <span>{aspect === 'auto' ? '自适应' : aspect}</span>
          <i aria-hidden="true" />
          <span>{resolution}</span>
          <i aria-hidden="true" />
          <span>{duration}s</span>
          {flow && (
            <>
              <i aria-hidden="true" />
              <span>×{count}</span>
            </>
          )}
        </span>
      }
    >
      <div className="canvas-video-params-sheet">
        <div className="canvas-video-param-block">
          <div className="canvas-video-param-head">
            <span className="canvas-video-param-label">画面比例</span>
            <span className="canvas-video-param-current">{aspect === 'auto' ? '自适应' : aspect}</span>
          </div>
          <div
            className="canvas-video-aspect-grid"
            data-cols={aspectGridColumns(caps.aspects.length)}
            role="group"
            aria-label="视频比例"
          >
            {caps.aspects.map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={option === aspect}
                disabled={running}
                onClick={() => {
                  const [w, h] = option.split(':').map(Number)
                  const isVert = Boolean(w && h && h > w)
                  const pair = VIDEO_RESOLUTION_SIZES[resolution] ?? VIDEO_RESOLUTION_SIZES['720P']
                  patch({ videoAspect: option, videoRatio: pair[isVert ? 1 : 0] })
                }}
              >
                <span className="canvas-video-aspect-glyph" style={aspectGlyphSize(option)} aria-hidden="true" />
                <span>{option === 'auto' ? '自适应' : option}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="canvas-video-param-block">
          <div className="canvas-video-param-head">
            <span className="canvas-video-param-label">清晰度</span>
            <span className="canvas-video-param-current">{resolution}</span>
          </div>
          <div className="canvas-video-resolution-row" role="group" aria-label="清晰度">
            {caps.resolutions.map((res) => {
              const reason = caps.resolutionReasons[res]
              return (
                <button
                  key={res}
                  type="button"
                  disabled={running || Boolean(reason)}
                  title={reason}
                  aria-pressed={res === resolution}
                  onClick={() => patch({ videoResolution: res })}
                >
                  {flow ? res.toLowerCase() : res}
                </button>
              )
            })}
          </div>
          {restrictedResolutionNote && (
            <small className="canvas-video-param-hint">{restrictedResolutionNote}</small>
          )}
        </div>

        <div className="canvas-video-param-block">
          <div className="canvas-video-duration-head">
            <div className="canvas-video-param-title-stack">
              <span className="canvas-video-param-label">时长</span>
              <small className="canvas-video-duration-range">
                {caps.minDuration}–{caps.maxDuration} 秒
              </small>
            </div>
            <div className="canvas-video-duration-stepper">
              <button
                type="button"
                aria-label="缩短时长"
                disabled={running || duration <= caps.minDuration}
                onClick={() => changeDuration(durationIndex - 1)}
              >
                −
              </button>
              <label className="video-seconds">
                <input
                  key={duration}
                  type="number"
                  min={caps.minDuration}
                  max={caps.maxDuration}
                  step={1}
                  aria-label="视频时长数值（秒）"
                  disabled={running}
                  defaultValue={duration}
                  onFocus={(event) => event.currentTarget.select()}
                  onBlur={(event) => {
                    const value = event.currentTarget.valueAsNumber
                    event.currentTarget.value = String(duration)
                    if (!running && Number.isFinite(value) && duration !== value) setSeconds(value)
                  }}
                  onKeyDown={(event) => {
                    event.stopPropagation()
                    if (event.key === 'Escape') event.currentTarget.value = String(duration)
                    if (event.key === 'Enter' || event.key === 'Escape') {
                      event.preventDefault()
                      event.currentTarget.blur()
                    }
                  }}
                />
                <span>秒</span>
              </label>
              <button
                type="button"
                aria-label="延长时长"
                disabled={running || duration >= caps.maxDuration}
                onClick={() => changeDuration(durationIndex + 1)}
              >
                +
              </button>
            </div>
          </div>
          <input
            className="canvas-video-duration-slider"
            type="range"
            aria-label="视频时长（秒）"
            disabled={running}
            min={sliderMin}
            max={sliderMax}
            step={1}
            value={durationIndex}
            aria-valuetext={`${duration} 秒`}
            style={sliderStyle}
            onChange={(event) => changeDuration(event.target.valueAsNumber)}
          />
          <div className="canvas-video-duration-ticks" role="group" aria-label="快捷时长">
            {tickPositions.map(({ tick, pct }, idx) => {
              const edge = idx === 0 ? 'start' : idx === tickPositions.length - 1 ? 'end' : 'mid'
              return (
                <button
                  key={tick}
                  disabled={running}
                  type="button"
                  className={`canvas-video-duration-tick is-${edge}${duration === tick ? ' is-current' : ''}`}
                  style={{ left: `${pct}%` }}
                  onClick={() => setSeconds(tick)}
                >
                  {tick}s
                </button>
              )
            })}
          </div>
        </div>

        {flow && (
          <div className="canvas-video-param-block">
            <span className="canvas-video-param-label">生成数量</span>
            <div className="canvas-video-resolution-row" role="group" aria-label="生成数量">
              {[1, 2, 3, 4].map((n) => (
                <button
                  key={n}
                  type="button"
                  aria-pressed={count === n}
                  disabled={running}
                  onClick={() => patch({ flowCount: n })}
                >
                  ×{n}
                </button>
              ))}
            </div>
            <small className="canvas-video-param-hint">生成将使用账号点数，实际费用以 Flow 页面为准。</small>
          </div>
        )}

        <div className="canvas-video-capability-foot">
          <span>{active ? `${providerDisplayName(active)} · ${model}` : '未配置平台'}</span>
          <small>{caps.capabilitySummary}</small>
        </div>
      </div>
    </PaintPopover>
  )
}
