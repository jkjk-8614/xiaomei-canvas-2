import type { CSSProperties } from 'react'
import { Handle, Position } from '@xyflow/react'
import { api } from '../../../api'
import { closeDialogOrPopover } from '../../../components/dialogLightDismiss'
import { IconCheck, IconDownload, IconExternal, IconImageTool, IconRefresh, IconTrash, IconX } from '../../../components/NavIcons'
import { providerDisplayName } from '../../../providerCapabilities'
import { canvasVideoOptions, formatVideoModelSpec, resolveVideoResolution, VIDEO_MODES, type VideoModeKey } from './canvasVideoOptions'
import { ArchivedConnectionPorts } from '../media/CanvasImportedMedia'
import { CanvasNodeResize } from '../graph/CanvasNodeResize'
import { CanvasMagneticAddButton } from '../CanvasMagneticAddButton'
import { NodeError, NodeImage, NodeMedia, NodePorts } from '../graph/CanvasNodeTools'
import { CanvasModelChoices, PaintPopover } from '../paint/CanvasPaintControls'
import { CanvasPromptActions } from '../paint/CanvasPromptActions'
import { CanvasPromptEditor } from '../paint/CanvasPromptEditor'
import { canvasNodeMinimumSize } from '../graph/canvasGraph'
import { canvasFileKind, canvasPorts } from '../graph/canvasNodePorts'
import { VIDEO_PROVIDER_REQUIRED, type VideoNodeData } from './videoModel'
import { VideoComposerOverlay } from './VideoReferenceStrip'
import { VideoRunActions } from './VideoRunActions'
import { VideoParameterMenu } from './VideoParameterMenu'
import { VideoDockHeader } from './VideoDockHeader'
import { useCanvasVideoNodeState } from './useCanvasVideoNodeState'
import { useVideoPrompt } from './useVideoPrompt'
import { useVideoMedia } from './useVideoMedia'
import { useVideoSubmission } from './useVideoSubmission'

export function CanvasVideoNode({
  id,
  data,
  selected,
  dragging,
}: {
  id: string
  data: VideoNodeData
  selected: boolean
  dragging?: boolean
}) {
  const showComposer = selected && !data.inMultiSelection
  const canvasVideoNodeState = useCanvasVideoNodeState({ data, id, selected: showComposer })
  const videoPrompt = useVideoPrompt({ canvasVideoNodeState, id, data })
  const videoMedia = useVideoMedia({ canvasVideoNodeState, data })
  const videoSubmission = useVideoSubmission({ canvasVideoNodeState, videoPrompt, data })

  const {
    prompts, patch, caps, storageChoice, sliderMax, sliderMin, discreteDurations, durationIndex,
    keyframeMode, frames, visibleReferences, model, active, action, files, modeLabel, selectedMode,
    aspect, resolution, duration, flow, runway, prepareFrames, composerRef, findOpen,
    setExpandedPromptId, linked, keyframes, references, switchMode, referencePicker,
    selectionLocked, reference, mediaIssue, storageNeedsAction, uploadToMediaStorage, needsMediaStorage,
    savedProfileReady, mediaStorage, promptInputRef, setFindIndex, findQuery, setFindQuery, setFindOpen,
    findIndex, providers, modelsByProvider, count, changeDuration, setSeconds, baseStorageInfo,
    effectivePublicPrefix,
  } = canvasVideoNodeState
  const {
    taskCard, placeholder, failed, running, elapsed, queryError, retrying, status, attempt, parsedFault,
    rawFault, setCopiedError, copiedError, modelChangedSinceFailure, polling, remote, fetchingResult,
    cancelled, inputHint, missingKey, insertMention, promptExpanded, combinedPromptLength,
    promptOverLimit, findInputRef, jumpFind, findMatches,
  } = videoPrompt
  const { setFrame, removeReference, pickMedia, applyStorageChoice } = videoMedia
  const { cancelActiveTask, resumeQuery, run } = videoSubmission

  const promptProps = {
    prompt: data.request ?? '',
    upstream: data.upstreamText,
    templates: prompts,
    onUse: (request: string) => patch({ request }),
    kind: '视频' as const,
  }
  const ports = canvasPorts({ type: 'specialistNode', data })
  const addVideoOutput = taskCard || Boolean(data.resultPath)
  const minimum = canvasNodeMinimumSize('video')
  const hasAdvancedActive = Boolean(
    data.videoEnhancePrompt
    || data.videoLockCamera
    || (caps.supportsReferenceStorage && storageChoice !== 'saved'),
  )
  const restrictedResolutionNote = Object.values(caps.resolutionReasons).find(Boolean)

  // 计算刻度在原生 range 滑块上的真实百分比位置，确保圆点与刻度 100% 对齐
  const sliderSpan = Math.max(1, sliderMax - sliderMin)
  const tickPositions = caps.ticks.map((tick) => {
    const idx = discreteDurations ? discreteDurations.indexOf(tick) : tick
    const ratio = idx < 0 ? 0 : Math.min(1, Math.max(0, (idx - sliderMin) / sliderSpan))
    return { tick, pct: ratio * 100 }
  })

  const sliderStyle = {
    '--attr-min': String(sliderMin),
    '--attr-max': String(sliderMax),
    '--control-value': String(durationIndex),
  } as CSSProperties

  const stageImages = keyframeMode
    ? frames.slots.filter(Boolean)
    : visibleReferences.filter((path) => canvasFileKind(path) === 'image').slice(0, 3)

  return (
    <div
      className={[
        'nx-node specialist-node-card canvas-advanced-node canvas-kind-video',
        placeholder && 'is-placeholder',
        taskCard && 'canvas-render-task-card',
        failed && 'has-failed',
        running && 'is-waiting',
      ].filter(Boolean).join(' ')}
      aria-label="视频节点"
    >
      <ArchivedConnectionPorts data={data} />
      <NodePorts inputs={ports.inputs} outputs={[]} />
      {/* 旧连线保留参考素材和首尾帧的端口语义，统一锚定在中央。 */}
      {['video', 'audio', 'image:first', 'image:last'].map(port => (
        <Handle key={port} id={port} type="target" position={Position.Left} className="xm-handle"
          isConnectable={false} style={{ top: '50%', visibility: 'hidden', pointerEvents: 'none' }} />
      ))}
      <Handle
        type="source"
        position={Position.Right}
        id="video"
        title="输出视频"
        className={addVideoOutput ? 'xm-handle canvas-output-shortcut' : 'xm-handle canvas-comfy-unfilled-output'}
      >
        {addVideoOutput && data.onAddFromResult && (
          <CanvasMagneticAddButton
            ariaLabel="从视频添加下游节点"
            onClick={(event) => {
              event.stopPropagation()
              const point = event.currentTarget.getBoundingClientRect()
              data.onAddFromResult?.(id, point.right + 24, point.top + point.height / 2, 'video')
            }}
          />
        )}
      </Handle>

      {taskCard ? (
        <>
          <button
            type="button"
            aria-label="删除视频节点"
            title="删除视频节点"
            className="node-close nodrag"
            onClick={() => data.onDelete?.(id)}
          >
            <IconTrash size={12} />
          </button>
          {failed && (
            <span className="canvas-render-task-state" aria-hidden="true">
              <IconImageTool tool="info" size={12} />
              运行失败{elapsed === undefined ? '' : ` · ${elapsed}秒`}
            </span>
          )}
          {running && (!queryError || retrying) ? (
            <div className="canvas-comfy-elapsed">
              <progress aria-label={status} />
              <span aria-hidden="true">{elapsed === undefined ? '' : `${elapsed}s`}</span>
            </div>
          ) : (
            <span className="canvas-render-task-icon">
              <IconX size={18} />
            </span>
          )}
          <strong role="status">{status}</strong>
          <span className="canvas-render-task-model" title={attempt?.model ?? model}>
            {attempt?.model ?? data.imageModel?.model ?? model}
          </span>
          {parsedFault && (
            <div role="status" className="canvas-node-error canvas-video-fault-box nowheel" tabIndex={0}>
              <p className="canvas-video-fault-summary">{parsedFault.summary}</p>
              {parsedFault.detail && (
                <details className="canvas-video-fault-detail">
                  <summary>查看接口原始响应</summary>
                  <pre>{parsedFault.detail}</pre>
                </details>
              )}
              <button
                type="button"
                className="canvas-video-fault-copy nodrag"
                onClick={() => {
                  void navigator.clipboard?.writeText(rawFault ?? '').then(() => {
                    setCopiedError(true)
                    window.setTimeout(() => setCopiedError(false), 1600)
                  }).catch(() => {})
                }}
              >
                {copiedError ? <><IconCheck size={12} />已复制</> : <><IconImageTool tool="copy" size={12} />复制错误</>}
              </button>
            </div>
          )}
          {modelChangedSinceFailure && active && (
            <div className="canvas-video-model-switched" role="status">
              <span>已切换为 {providerDisplayName(active)} · {model}</span>
            </div>
          )}
          {running && (
            <button
              type="button"
              className="canvas-render-task-retry nodrag"
              title="停止本地任务。平台已收到的请求可能继续生成并计费"
              onClick={() => void cancelActiveTask()}
            >
              {polling && !remote?.workbench ? '停止本地任务' : fetchingResult ? '停止取回' : '取消任务'}
            </button>
          )}
          {polling && queryError && (
            <button type="button" className="canvas-render-task-retry nodrag" onClick={resumeQuery}>
              <IconRefresh size={15} />
              {retrying ? '立即查询' : '继续查询'}
            </button>
          )}
          {(failed || cancelled) && (
            <div className="canvas-video-task-actions nodrag">
              <button
                type="button"
                className="canvas-render-task-retry is-primary"
                disabled={action.busy || Boolean(inputHint)}
                title={inputHint || '使用当前下方参数重新生成'}
                onClick={run}
              >
                <IconRefresh size={15} />
                {modelChangedSinceFailure ? `用 ${model} 重新生成` : '重新生成'}
              </button>
              <button
                type="button"
                className="canvas-render-task-retry"
                onClick={() => patch({
                  videoStatus: undefined, videoError: null, videoTask: null,
                  // Legacy jobs wrote the pending signature over the previous successful one.
                  ...(data.resultPath && (!data.mediaSignature || (data.videoTask && !data.videoTask.signature && String(data.mediaSignature).startsWith('[[')))
                    && { mediaSignature: 'unverified' }),
                }, false)}
              >
                返回编辑
              </button>
            </div>
          )}
          {data.resultPath && (
            <button
              type="button"
              className="canvas-render-task-retry nodrag"
              disabled={files.busy}
              onClick={() => void files.run(() => api.openCanvasFile(data.resultPath!))}
            >
              <IconExternal size={14} />
              打开上次成片
            </button>
          )}
          <NodeError error={files.error || (!showComposer ? action.error : undefined)} />
        </>
      ) : (
        <>
          <div className="nx-node-header canvas-video-card-head">
            <span className="canvas-video-card-title">
              <IconImageTool tool="videoPlay" size={14} />
              <span>{data.title}</span>
            </span>
            {active && (
              <span
                className={`canvas-video-card-chip${missingKey ? ' is-warn' : ''}`}
                title={`${providerDisplayName(active)} · ${model}`}
              >
                {model}
              </span>
            )}
            <button
              type="button"
              aria-label="删除视频节点"
              title="删除视频节点"
              className="node-close nodrag"
              onClick={() => data.onDelete?.(id)}
            >
              <IconTrash size={12} />
            </button>
          </div>

          <div className={`canvas-video-body nodrag nopan${data.cardSized ? ' nowheel' : ''}`}>
            {data.resultPath ? (
              <div className="canvas-video-result-wrap">
                <NodeMedia key={data.resultPath} path={data.resultPath} inline />
                {data.flowVideos && data.flowVideos.length > 1 && (
                  <div className="canvas-video-resolution-row" role="group" aria-label="切换视频结果">
                    {data.flowVideos.map((path, index) => (
                      <button
                        type="button"
                        key={path}
                        aria-pressed={path === data.resultPath}
                        onClick={() => patch({ resultPath: path })}
                      >
                        成片 {index + 1}
                      </button>
                    ))}
                  </div>
                )}
                <div className="canvas-video-result-bar">
                  <button
                    type="button"
                    className="canvas-video-result-btn"
                    disabled={files.busy}
                    onClick={() => void files.run(async () => { await api.saveCanvasFiles([data.resultPath!]) })}
                  >
                    <IconDownload size={14} />
                    保存 MP4
                  </button>
                  <button
                    type="button"
                    className="canvas-video-result-btn"
                    disabled={files.busy}
                    onClick={() => void files.run(() => api.openCanvasFile(data.resultPath!))}
                  >
                    <IconExternal size={14} />
                    系统打开
                  </button>
                  <button
                    type="button"
                    className="canvas-video-result-btn"
                    disabled={action.busy || Boolean(inputHint)}
                    title={inputHint || '基于当前参数重新生成'}
                    onClick={run}
                  >
                    <IconRefresh size={14} />
                    重生成
                  </button>
                </div>
                <NodeError error={files.error} />
              </div>
            ) : (
              <div className="paint-stage-box canvas-video-preview">
                {stageImages.length > 0 ? (
                  <div className="canvas-video-stage-ready">
                    <div className={`canvas-video-stage-thumbs count-${stageImages.length}`}>
                      {stageImages.map((path, idx) => (
                        <figure key={`${path}-${idx}`} className="canvas-video-stage-thumb">
                          <NodeImage path={path} label={keyframeMode ? (idx === 0 ? '首帧' : '尾帧') : `参考图 ${idx + 1}`} />
                          <figcaption>
                            {keyframeMode ? (idx === 0 && frames.slots[0] ? '首帧' : '尾帧') : `图${idx + 1}`}
                          </figcaption>
                        </figure>
                      ))}
                    </div>
                    <div className="canvas-video-stage-meta">
                      <span>{modeLabel(selectedMode)}</span>
                      <span>{aspect === 'auto' ? '自适应' : aspect}</span>
                      <span>{resolution}</span>
                      <span>{duration}s</span>
                    </div>
                  </div>
                ) : (
                  <div className="canvas-video-stage-empty">
                    <span className="canvas-video-play-badge" aria-hidden="true">
                      <IconImageTool tool="play" size={22} />
                    </span>
                    <div className="video-start-list nodrag nopan" role="group" aria-label="选择视频创作方式">
                      <span className="video-start-caption">尝试</span>
                      {[true, false].map(both => {
                        const key = both || flow ? 'keyframes' : 'image'
                        const referenceOnly = !both && !flow && !runway && !['first_required', 'single_or_both'].includes(caps.frameRequirementKind)
                        const unavailable = !active || !caps.modes.includes(key) || referenceOnly
                        return <button key={String(both)} type="button" className="video-start-item"
                          disabled={unavailable || running}
                          title={!active ? VIDEO_PROVIDER_REQUIRED : referenceOnly ? '当前通道仅提供普通图像参考，不能指定单首帧' : unavailable ? caps.modeReasons[key] || '当前型号不支持此模式'
                            : both ? '连接首帧和尾帧图片节点' : '连接首帧图片节点'}
                          onClick={() => prepareFrames(both)}>
                          <IconImageTool tool={both ? 'compare' : 'generate'} size={14} />
                          <span>{both ? '首尾帧生成视频' : '首帧生成视频'}</span>
                        </button>
                      })}
                    </div>
                    {!active && <p className="canvas-video-empty-note">{VIDEO_PROVIDER_REQUIRED}</p>}
                  </div>
                )}
              </div>
            )}
          </div>

          {placeholder && (
            <div className={`nx-node-foot canvas-video-card-foot${inputHint ? ' is-hint' : ' is-ready'}`}>
              <span className="canvas-video-status-dot" aria-hidden="true" />
              <span>
                {inputHint
                  ? inputHint
                  : `${aspect === 'auto' ? '自适应' : aspect} · ${resolution} · ${duration}s · 已就绪`}
              </span>
            </div>
          )}
        </>
      )}

      {showComposer && (
        <VideoComposerOverlay
          id={id}
          dragging={dragging}
          composerRef={composerRef}
          onBlur={(event) => {
            const next = event.relatedTarget as HTMLElement | null
            if (next && composerRef.current?.contains(next)) return
            if (composerRef.current?.querySelector(':is(dialog[open], [popover]:popover-open)')) return
            if (findOpen) return
            setExpandedPromptId(null)
          }}
        >
          <VideoDockHeader
            keyframeMode={keyframeMode}
            frames={frames}
            caps={caps}
            linked={linked}
            running={running}
            keyframes={keyframes}
            patch={patch}
            data={data}
            setFrame={setFrame}
            visibleReferences={visibleReferences}
            insertMention={insertMention}
            removeReference={removeReference}
            selectedMode={selectedMode}
            references={references}
            switchMode={switchMode}
            referencePicker={referencePicker}
            selectionLocked={selectionLocked}
            pickMedia={pickMedia}
            reference={reference}
          />

          {(canvasVideoNodeState.productOptions.length > 0 || data.videoProductPath) && (
            <div className="canvas-video-product">
              <label title="自动添加产品保真提示，生成结果仍需核对">
                <input type="checkbox" checked={Boolean(data.videoProductPath)} disabled={running}
                  onChange={event => patch({ videoProductPath: event.target.checked
                    ? canvasVideoNodeState.productOptions[0]?.path : null })} />
                锁定产品
              </label>
              {data.videoProductPath && <>
                <select aria-label="产品图" disabled={running || !canvasVideoNodeState.productOptions.length}
                  value={canvasVideoNodeState.productPrompt ? data.videoProductPath : ''}
                  onChange={event => patch({ videoProductPath: event.target.value })}>
                  {!canvasVideoNodeState.productPrompt && <option value="" disabled>请选择产品图</option>}
                  {canvasVideoNodeState.productOptions.map(({ path, label }) =>
                    <option key={label} value={path}>产品图 · {label}</option>)}
                </select>
                {canvasVideoNodeState.productPrompt && <span title={canvasVideoNodeState.productPrompt}>
                  {!keyframeMode && canvasVideoNodeState.productOptions.length > 1 && '其余图片仅作场景参考 · '}
                  自动添加保真提示，文字和细节仍需核对
                </span>}
              </>}
            </div>
          )}

          {mediaIssue && (
            <div className="canvas-video-inline-alert is-error" role="alert">
              <IconImageTool tool="info" size={14} />
              <span>{mediaIssue}</span>
            </div>
          )}

          {storageNeedsAction && (
            <div className="canvas-video-inline-alert is-warn" role="status">
              <IconImageTool tool="info" size={14} />
              <span>{uploadToMediaStorage
                ? '请先在「资产管理 → 图床 / 媒体存储」配置并保存' + (needsMediaStorage ? '支持音视频的存储服务' : '图床')
                : needsMediaStorage ? '请设置支持音视频的图床或自有 HTTPS 公网地址' : '请配置图床或提供可访问的 HTTPS 参考图直链'}</span>
              <div className="canvas-video-inline-alert-actions">
                {!needsMediaStorage && <button type="button" onClick={() => applyStorageChoice('temp6789')}>
                  用 6789 临时图床
                </button>}
                {savedProfileReady && !(needsMediaStorage && mediaStorage?.provider === 'temp6789') && (
                  <button type="button" onClick={() => applyStorageChoice('saved')}>
                    用已存图床
                  </button>
                )}
              </div>
            </div>
          )}

          {data.upstreamText?.trim() && (
            <details className="paint-upstream">
              <summary>查看上游提示词（{data.upstreamText.trim().length} 字）</summary>
              <pre className="nowheel">{data.upstreamText}</pre>
            </details>
          )}

          {(data.upstreamWaitingLabel || (data.pendingUpstreamNames && data.pendingUpstreamNames.length > 0)) && (
            <div className="paint-upstream-pending" role="status">
              <IconImageTool tool="flow" size={13} />
              <span>
                {data.upstreamWaitingLabel
                  ? data.upstreamWaitingLabel
                  : `上游「${data.pendingUpstreamNames!.join(' → ')}」尚未运行，点击运行将自动先执行上游`}
              </span>
            </div>
          )}

          <div className="canvas-video-prompt-area">
            <CanvasPromptEditor
              textareaRef={promptInputRef}
              ariaLabel="视频提示词"
              placeholder={data.workshopManaged ? '补充运镜或动作，可点击缩略图插入 @图片1 引用…' : '描述画面主体、运镜方式与光影节奏，可点击上方缩略图插入 @图1 引用…'}
              value={data.request ?? ''}
              expanded={promptExpanded}
              forceExpanded={findOpen}
              onExpand={() => setExpandedPromptId(id)}
              onCollapse={() => setExpandedPromptId(null)}
              onChange={(request) => { patch({ request }); setFindIndex(-1) }}
              onSubmit={run}
              actions={<CanvasPromptActions mode="library" {...promptProps} />}
            />
            {caps.promptLimit && combinedPromptLength > 0 && (
              <div className={`canvas-video-char-meter${promptOverLimit ? ' is-over' : ''}`}>
                {combinedPromptLength.toLocaleString()} / {caps.promptLimit.toLocaleString()} 字
              </div>
            )}
          </div>

          {findOpen && (
            <div className="paint-find-bar" role="search" aria-label="查找提示词内容">
              <IconImageTool tool="search" size={13} />
              <input
                ref={findInputRef}
                type="search"
                aria-label="查找提示词内容"
                placeholder="查找提示词内容…"
                autoFocus
                value={findQuery}
                onChange={(event) => { setFindQuery(event.target.value); setFindIndex(-1) }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    if (event.nativeEvent.isComposing || event.keyCode === 229) return
                    jumpFind(event.shiftKey ? -1 : 1)
                  }
                  if (event.key === 'Escape') { event.stopPropagation(); setFindOpen(false) }
                }}
              />
              {findQuery.trim() && (
                <output className="paint-find-count" aria-live="polite">
                  {findMatches.length ? `${findIndex >= 0 ? findIndex + 1 : 0}/${findMatches.length}` : '0/0'}
                </output>
              )}
              <button type="button" aria-label="上一个匹配" title="上一个匹配" disabled={!findMatches.length} onClick={() => jumpFind(-1)}>↑</button>
              <button type="button" aria-label="下一个匹配" title="下一个匹配" disabled={!findMatches.length} onClick={() => jumpFind(1)}>↓</button>
              <button
                type="button"
                aria-label="清空查找"
                title="清空查找"
                disabled={!findQuery}
                onClick={() => { setFindQuery(''); setFindIndex(-1); findInputRef.current?.focus() }}
              >
                <IconImageTool tool="eraser" size={12} />
              </button>
              <button type="button" aria-label="关闭查找" title="关闭查找" onClick={() => setFindOpen(false)}>×</button>
            </div>
          )}

          <div className="canvas-video-controls">
            <PaintPopover
              kind="model"
              label={active ? `视频模型：${providerDisplayName(active)} · ${model}` : '视频模型与平台'}
              title="视频模型"
              className={`composer-pill-select canvas-video-model-trigger${missingKey ? ' is-warn' : ''}`}
              panelClassName="canvas-video-model-panel"
              button={
                <>
                  <IconImageTool tool="video" size={13} />
                  <span title={active ? `${providerDisplayName(active)} · ${model}` : '视频模型'}>
                    {active ? model : '选择视频模型'}
                  </span>
                  {missingKey && <i className="canvas-video-key-dot" aria-hidden="true" title="该平台尚未配置 API Key" />}
                </>
              }
            >
              <CanvasModelChoices
                selectionDisabled={running}
                providers={providers}
                activeProvider={active}
                model={model}
                modelsFor={(provider) => modelsByProvider.get(provider.id) ?? []}
                modelMeta={(provider, itemModel) => formatVideoModelSpec(provider, itemModel)}
                providerBadge={(provider) => (provider.transport === 'http' && !provider.hasKey ? '未配 Key' : undefined)}
                platformLabel="视频平台"
                modelLabel="视频模型"
                onSelect={(providerId, nextModel) => {
                  const provider = providers.find((item) => item.id === providerId)
                  const enterFlow = !flow && provider?.transport === 'flow'
                  const baseNext = canvasVideoOptions(provider, nextModel, enterFlow ? 8 : duration)
                  const limits = baseNext.caps
                  const fallbackMode: VideoModeKey = references.length > 0 && limits.modes.includes('auto')
                    ? 'auto'
                    : references.length > 0 && limits.modes.includes('image')
                      ? 'image'
                      : limits.modes[0]
                  const nextMode: VideoModeKey = enterFlow
                    ? 'auto'
                    : limits.modes.includes(selectedMode) ? selectedMode : fallbackMode
                  const nextDuration = baseNext.duration
                  const finalCaps = canvasVideoOptions(provider, nextModel, nextDuration, nextMode).caps
                  patch({
                    imageModel: { providerId, model: nextModel },
                    videoMode: nextMode,
                    videoDuration: nextDuration,
                    videoAspect: finalCaps.aspects.includes(aspect) ? aspect : finalCaps.aspects[0],
                    videoResolution: enterFlow ? '720P' : resolveVideoResolution(finalCaps, resolution),
                    ...(enterFlow && { flowCount: 1 }),
                  })
                }}
              />
            </PaintPopover>

            <PaintPopover
              kind="count"
              label="视频生成模式"
              title="生成模式"
              className="composer-pill-select"
              panelClassName="canvas-video-mode-panel"
              button={
                <>
                  <IconImageTool tool={VIDEO_MODES[selectedMode][1]} size={13} />
                  <span>{modeLabel(selectedMode)}</span>
                </>
              }
            >
              <div className="canvas-video-mode-list" role="group" aria-label="视频生成模式">
                {(flow ? caps.modes : (Object.keys(VIDEO_MODES) as VideoModeKey[])).map((modeKey) => {
                  const unavailable = !caps.modes.includes(modeKey)
                  const [, icon, description] = VIDEO_MODES[modeKey]
                  const desc = caps.frameRequirementKind === 'last_required' && modeKey === 'keyframes'
                    ? '尾帧必填，首帧可选，仅支持 2–8 秒'
                    : caps.frameRequirementKind === 'first_required'
                    ? ({ keyframes: '首帧必填，尾帧可选，单独提交', image: '用一张图片指定首帧', auto: caps.adapterKind === 'api_6789' ? '参考图片和音频，合计最多 50 项' : description, text: description })[modeKey]
                    : description
                  const reason = caps.modeReasons[modeKey] ?? '当前平台或模型不支持此模式'
                  return (
                    <button
                      type="button"
                      key={modeKey}
                      disabled={running || unavailable}
                      title={unavailable ? reason : desc}
                      aria-pressed={modeKey === selectedMode}
                      onClick={(event) => {
                        switchMode(modeKey)
                        const dlg = event.currentTarget.closest<HTMLDialogElement>('dialog.paint-popover')
                        if (dlg) closeDialogOrPopover(dlg)
                      }}
                    >
                      <span className="canvas-video-mode-icon">
                        <IconImageTool tool={icon} size={14} />
                      </span>
                      <span className="canvas-video-mode-copy">
                        <span className="canvas-video-mode-title-row">
                          <strong>{modeLabel(modeKey)}</strong>
                          {unavailable && <span className="canvas-video-mode-badge">不支持</span>}
                        </span>
                        <small>{unavailable ? reason : desc}</small>
                      </span>
                      {modeKey === selectedMode && (
                        <span className="canvas-video-mode-check" aria-hidden="true">
                          <IconCheck size={13} />
                        </span>
                      )}
                    </button>
                  )
                })}
              </div>
            </PaintPopover>

            <VideoParameterMenu
              aspect={aspect}
              resolution={resolution}
              duration={duration}
              flow={flow}
              count={count}
              caps={caps}
              running={running}
              patch={patch}
              restrictedResolutionNote={restrictedResolutionNote}
              changeDuration={changeDuration}
              durationIndex={durationIndex}
              setSeconds={setSeconds}
              sliderMin={sliderMin}
              sliderMax={sliderMax}
              sliderStyle={sliderStyle}
              tickPositions={tickPositions}
              active={active}
              model={model}
            />

            <VideoRunActions
              findOpen={findOpen}
              setFindOpen={setFindOpen}
              setExpandedPromptId={setExpandedPromptId}
              id={id}
              findInputRef={findInputRef}
              promptProps={promptProps}
              hasAdvancedActive={hasAdvancedActive}
              running={running}
              data={data}
              patch={patch}
              caps={caps}
              baseStorageInfo={baseStorageInfo}
              savedProfileReady={savedProfileReady}
              effectivePublicPrefix={effectivePublicPrefix}
              needsMediaStorage={needsMediaStorage}
              mediaStorage={mediaStorage}
              storageChoice={storageChoice}
              applyStorageChoice={applyStorageChoice}
              inputHint={inputHint}
              action={action}
              run={run}
            />
          </div>

          <NodeError error={action.error} />
        </VideoComposerOverlay>
      )}

      {!placeholder && minimum && selected && data.onFirstResize && data.onSizeChange && (
        <CanvasNodeResize
          id={id}
          horizontal={Boolean(data.resultPath) && !taskCard}
          minimum={minimum}
          onFirstChange={data.onFirstResize}
          onSizeChange={data.onSizeChange}
        />
      )}
    </div>
  )
}
