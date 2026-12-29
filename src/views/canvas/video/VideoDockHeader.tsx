import { IconImageTool, IconPlus } from '../../../components/NavIcons'
import type { VideoCapabilities, VideoModeKey } from './canvasVideoOptions'
import { NodeImage, type NodePatch } from '../graph/CanvasNodeTools'
import { fileName } from '../graph/canvasNodePorts'
import { type VideoNodeData } from './videoModel'
import { VideoReferenceStrip } from './VideoReferenceStrip'
import { type RefObject } from 'react'

interface Props {
  keyframeMode: boolean
  frames: { slots: string[]; fromLink: boolean[]; paths: string[]; frameMode: string | undefined; }
  caps: VideoCapabilities
  linked: string[]
  running: boolean
  keyframes: string[]
  patch: NodePatch
  data: VideoNodeData
  setFrame: (index: number, path: string) => void
  visibleReferences: string[]
  insertMention: (token: string) => void
  removeReference: (path: string, button: HTMLButtonElement) => void
  selectedMode: "image" | "text" | "auto" | "keyframes"
  references: string[]
  switchMode: (nextMode: VideoModeKey) => void
  referencePicker: RefObject<HTMLButtonElement | null>
  selectionLocked: boolean
  pickMedia: () => void
  reference: string | undefined
}

export function VideoDockHeader({
  keyframeMode,
  frames,
  caps,
  linked,
  running,
  keyframes,
  patch,
  data,
  setFrame,
  visibleReferences,
  insertMention,
  removeReference,
  selectedMode,
  references,
  switchMode,
  referencePicker,
  selectionLocked,
  pickMedia,
  reference,
}: Props) {
  return (
    <div className="canvas-video-dock-head">
      {keyframeMode ? (
        <div className="video-frame-pair" role="group" aria-label="首尾帧">
          {frames.slots.map((path, index) => {
            const label = index ? '尾帧' : '首帧'
            const required = caps.frameRequirementKind === 'both_only'
              || (caps.frameRequirementKind === 'last_required' && index === 1)
              || (['flow', 'first_required'].includes(caps.frameRequirementKind) && index === 0)
            const connected = frames.fromLink[index]
            return (
              <div key={label} className="video-frame-slot">
                {index === 1 && (
                  <button
                    type="button"
                    className="video-frame-swap"
                    aria-label="互换首尾帧"
                    title="互换首尾帧"
                    disabled={running || !keyframes.length}
                    onClick={() => patch({ videoFramesReversed: !data.videoFramesReversed })}
                  >
                    ⇄
                  </button>
                )}
                <button
                  type="button"
                  className={`video-frame-pick${path ? ' has-image' : ''}`}
                  disabled={running || connected || !data.pickCanvasImages}
                  aria-label={connected ? `${label}来自连线` : `${path ? '替换' : '添加'}${label}`}
                  title={connected ? '来自上游连线，断开后可替换' : path ? fileName(path) : `从画布选择${label}`}
                  onClick={() => data.pickCanvasImages?.(path ? [path] : [], 1, (paths) => {
                    if (paths[0]) setFrame(index, paths[0])
                  }, 'image')}
                >
                  {path ? <NodeImage path={path} label={label} /> : <IconPlus size={16} />}
                  <small>{label}{connected ? ' · 连线' : required ? '' : ' · 可选'}</small>
                </button>
                {path && !connected && (
                  <button
                    type="button"
                    className="video-frame-clear"
                    aria-label={`移除${label}`}
                    disabled={running}
                    onClick={() => setFrame(index, '')}
                  >
                    ×
                  </button>
                )}
              </div>
            )
          })}
        </div>
      ) : visibleReferences.length > 0 ? (
        <VideoReferenceStrip
          paths={visibleReferences}
          productPath={data.videoProductPath}
          imageBadge={data.workshopManaged ? '图片' : undefined}
          linked={linked}
          onReorder={running ? undefined : imageOrder => patch({ imageOrder })}
          onInsertMention={running ? undefined : insertMention}
          onRemove={running ? undefined : removeReference}
        />
      ) : selectedMode === 'text' && references.length > 0 ? (
        <div className="canvas-video-linked-banner">
          <span>已连接 {references.length} 项素材（文生视频不使用）</span>
          {caps.modes.includes('auto') ? (
            <button type="button" onClick={() => switchMode('auto')}>切到全能参考</button>
          ) : caps.modes.includes('image') ? (
            <button type="button" onClick={() => switchMode('image')}>切到图生视频</button>
          ) : null}
        </div>
      ) : (
        <span className="canvas-video-dock-tip">
          {selectedMode === 'text'
            ? '纯文本驱动，添加素材将自动切入参考模式'
            : selectedMode === 'image'
              ? '选择 1 张图片作为画面起始参考'
              : `点击参考图可插入 @${data.workshopManaged ? '图片' : '图'}1 引用 · 最多 ${caps.maxImages} 图${caps.maxVideos > 0 ? ` / ${caps.maxVideos} 视频` : ''}${caps.maxAudio > 0 ? ` / ${caps.maxAudio} 音频` : ''}`}
        </span>
      )}

      <div className="canvas-video-dock-actions">
        {!keyframeMode && visibleReferences.length > 0 && (
          <span className="canvas-video-quota-pill">
            {visibleReferences.length}/{selectedMode === 'image' ? 1 : caps.maxTotalReferences}
          </span>
        )}
        {keyframeMode ? (
          <button
            type="button"
            className="canvas-video-chip-btn"
            disabled={running || frames.fromLink.every(Boolean) || !data.pickCanvasImages}
            onClick={() => data.pickCanvasImages?.(
              frames.slots.filter((path, i) => path && !frames.fromLink[i]),
              frames.fromLink.includes(true) ? 1 : 2,
              (paths) => {
                if (!paths.length) return
                if (frames.fromLink.includes(true)) setFrame(frames.fromLink.indexOf(false), paths[0])
                else patch({ videoKeyframes: paths, videoFramesReversed: false })
              },
              'image',
            )}
          >
            <IconImageTool tool="compare" size={13} />
            按顺序选帧
          </button>
        ) : (
          <button
            ref={referencePicker}
            type="button"
            className="canvas-video-chip-btn"
            disabled={running || selectionLocked || !data.pickCanvasImages}
            title={selectionLocked ? '参考图来自上游连线，断开连线后可替换' : undefined}
            onClick={pickMedia}
          >
            <IconPlus size={13} />
            {selectedMode === 'image'
              ? reference ? '替换参考图' : '添加参考图'
              : caps.maxVideos > 0 || caps.maxAudio > 0
                ? '画布参考'
                : '添加参考图'}
          </button>
        )}
      </div>
    </div>
  )
}
