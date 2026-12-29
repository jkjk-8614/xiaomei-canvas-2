import { IconImageTool, IconSliders } from '../../../components/NavIcons'
import { videoStorageStatus } from '../../video/videoStorage'
import { type NodePatch } from '../graph/CanvasNodeTools'
import { PaintPopover } from '../paint/CanvasPaintControls'
import { CanvasPromptActions } from '../paint/CanvasPromptActions'
import { type VideoNodeData, type StorageChoice } from './videoModel'
import { type Dispatch, type SetStateAction, type RefObject } from 'react'
import type { MediaStorageSettings } from '../../../api'
import type { PromptTemplate } from '../../../types'
import type { VideoCapabilities } from './canvasVideoOptions'

interface Props {
  findOpen: boolean
  setFindOpen: Dispatch<SetStateAction<boolean>>
  setExpandedPromptId: Dispatch<SetStateAction<string | null>>
  id: string
  findInputRef: RefObject<HTMLInputElement | null>
  promptProps: { prompt: string; upstream: string | undefined; templates: PromptTemplate[]; onUse: (request: string) => void; kind: "视频"; }
  hasAdvancedActive: boolean
  running: boolean
  data: VideoNodeData
  patch: NodePatch
  caps: VideoCapabilities
  baseStorageInfo: ReturnType<typeof videoStorageStatus>
  savedProfileReady: boolean
  effectivePublicPrefix: string
  needsMediaStorage: boolean
  mediaStorage: MediaStorageSettings | null | undefined
  storageChoice: StorageChoice
  applyStorageChoice: (value: StorageChoice) => void
  inputHint: string
  action: { busy: boolean; error: string; run: (action: () => Promise<void>, propagate?: boolean) => Promise<void>; }
  run: () => void
}

export function VideoRunActions({
  findOpen,
  setFindOpen,
  setExpandedPromptId,
  id,
  findInputRef,
  promptProps,
  hasAdvancedActive,
  running,
  data,
  patch,
  caps,
  baseStorageInfo,
  savedProfileReady,
  effectivePublicPrefix,
  needsMediaStorage,
  mediaStorage,
  storageChoice,
  applyStorageChoice,
  inputHint,
  action,
  run,
}: Props) {
  return (
    <div className="row composer-actions">
      <button
        type="button"
        className={`composer-icon-btn${findOpen ? ' is-active' : ''}`}
        aria-label="查找提示词内容"
        aria-expanded={findOpen}
        title="查找提示词内容"
        onClick={() => {
          setFindOpen((open) => {
            const next = !open
            if (next) {
              setExpandedPromptId(id)
              window.setTimeout(() => findInputRef.current?.focus(), 0)
            }
            return next
          })
        }}
      >
        <IconImageTool tool="search" size={16} />
      </button>

      <CanvasPromptActions mode="optimize" {...promptProps} />

      <PaintPopover
        kind="parameters"
        label="高级设置"
        title="高级设置"
        showChevron={false}
        className={`composer-icon-btn canvas-video-adv-trigger${hasAdvancedActive ? ' has-active' : ''}`}
        panelClassName="canvas-video-options-panel"
        disabled={running}
        button={
          <>
            <IconSliders size={16} />
            {hasAdvancedActive && <i className="canvas-video-adv-dot" aria-hidden="true" />}
          </>
        }
      >
        <div className="canvas-video-adv-sheet">
          <label className="canvas-video-switch-row">
            <span className="canvas-video-switch-copy">
              <strong>提示词增强</strong>
              <small>提交前用对话模型润色镜头与动作描述</small>
            </span>
            <input
              type="checkbox"
              role="switch"
              className="canvas-video-switch"
              checked={data.videoEnhancePrompt ?? false}
              onChange={(event) => patch({ videoEnhancePrompt: event.target.checked })}
            />
          </label>

          <label className="canvas-video-switch-row">
            <span className="canvas-video-switch-copy">
              <strong>固定镜头</strong>
              <small>自动追加固定机位、焦距与构图指令</small>
            </span>
            <input
              type="checkbox"
              role="switch"
              className="canvas-video-switch"
              checked={data.videoLockCamera ?? false}
              onChange={(event) => patch({ videoLockCamera: event.target.checked })}
            />
          </label>

          {caps.supportsReferenceStorage && (
            <div className="canvas-video-storage-block">
              <div className="canvas-video-storage-head">
                <span>参考素材发送方式</span>
                <small>{caps.requiresHttpsReference ? '需 HTTPS 直链' : '直传或图床'}</small>
              </div>
              <div className="canvas-video-storage-grid" role="group" aria-label="视频参考图发送方式">
                {([
                  ['auto', '跟随全局图床', baseStorageInfo.label || '按系统图床配置'],
                  ['saved', '上传到已存图床', savedProfileReady ? '默认 · 提交时上传到公网' : '默认 · 需先在资产设置配置'],
                  ['temp6789', '6789 临时图床', '仅图片 · 约 72 小时有效'],
                  ['publicUrl', '自有公网前缀', effectivePublicPrefix || '请在资产管理设置中填写公网地址前缀'],
                ] as const).map(([value, label, sub]) => (
                  <button
                    key={value}
                    type="button"
                    className="canvas-video-storage-option"
                    disabled={needsMediaStorage && (value === 'temp6789' || (value === 'saved' && mediaStorage?.provider === 'temp6789'))}
                    aria-pressed={storageChoice === value}
                    onClick={() => applyStorageChoice(value)}
                  >
                    <strong>{label}</strong>
                    <small>{sub}</small>
                  </button>
                ))}
              </div>
              {storageChoice === 'temp6789' && (
                <small className="canvas-video-param-hint">
                  原图会上传到 6789 临时图床，持链接者可查看，通常有效 72 小时。
                </small>
              )}
              {storageChoice === 'publicUrl' && (
                <small className="canvas-video-param-hint">
                  使用资产管理设置中的公网地址前缀，请提前上传同名参考素材。
                </small>
              )}
            </div>
          )}
        </div>
      </PaintPopover>

      <button
        type="button"
        className="composer-go-btn canvas-video-run"
        aria-label={running ? '视频生成中' : '运行（Ctrl/Cmd + Enter）'}
        title={running ? '视频生成中' : inputHint || '开始生成（Ctrl/Cmd + Enter）'}
        disabled={action.busy || running || Boolean(inputHint)}
        onClick={run}
      >
        <IconImageTool tool="generate" size={20} />
      </button>
    </div>
  )
}
