import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { type Node, type NodeProps } from '@xyflow/react'
import { IconChat, IconCheck, IconImageTool, IconLibrary, IconTrash } from '../../../components/NavIcons'
import { canvasChatOptions } from '../../../providerCapabilities'
import { useWorkbench } from '../../../store'
import { CanvasChatSkillLibrary } from './CanvasChatSkills'
import { CanvasChatPromptLibrary } from './CanvasChatPromptLibrary'
import {
  ChatHistoryDisclosure, ChatOutputToolbar, ChatParamsPopover, ChatReasoningDisclosure,
  CanvasReferenceStrip,
} from './CanvasChatPanels'
import { CHAT_IMAGE_ONLY, chatReplyText, DEFAULT_CHAT_CONTEXT_TURNS, formatChatElapsed } from './canvasChatUtils'
import { resolveOrderedReferenceImages } from '../paint/canvasReferenceImages'
import { CanvasNodeResize } from '../graph/CanvasNodeResize'
import { ProviderSelectOptions } from '../../../components/ProviderSelectOptions'
import { NodePorts } from '../graph/CanvasNodeTools'
import { areCanvasNodePropsEqual } from '../graph/canvasNodeData'
import { fileName } from '../graph/canvasNodePorts'
import { ArchivedConnectionPorts } from '../media/CanvasImportedMedia'
import { canvasNodeMinimumSize } from '../graph/canvasGraph'
import { type ChatNodeData } from '../graph/nodeTypes'
import { CHAT_SYSTEM_PLACEHOLDER } from '../graph/canvasDefaults'
import { CanvasSkillInstaller } from './CanvasSkills'

import { VideoCreativeCard } from '../video/VideoCreativeCard'

export const ChatNodeCard = memo(function ChatNodeCard(props: NodeProps<Node<ChatNodeData>>) {
  return props.data.creativeKind ? <VideoCreativeCard {...props} /> : <StandardChatCard {...props} />
}, areCanvasNodePropsEqual)

function StandardChatCard({ id, data, selected }: NodeProps<Node<ChatNodeData>>) {
  const allProviders = useWorkbench(state => state.providers)
  const skills = useWorkbench(state => state.skills)
  const [skillOpen, setSkillOpen] = useState(false)
  const [nowTick, setNowTick] = useState(() => Date.now())
  const outputRef = useRef<HTMLTextAreaElement>(null)
  const activeSkill = skills.find(skill => skill.id === data.skillId)
  const selectSkill = (skillId?: string) => data.onChange?.(id, { skillId })
  const outputText = chatReplyText(data.outputText ?? '')
  const imageOnly = !outputText.trim() && Boolean(data.outputText?.trim())
  const chatStatus = data.running ? 'running' : imageOnly ? 'failed' : data.chatRun?.status
  const { providers, selection } = canvasChatOptions(allProviders, data)
  const activeProvider = providers.find(provider => provider.id === selection.providerId)
  const models = activeProvider?.models ?? []
  const orderedImages = useMemo(
    () =>
      resolveOrderedReferenceImages(
        data.linkedImagePaths,
        data.referencePaths,
        data.imageOrder,
        data.excludedLinkedPaths,
      ),
    [data.linkedImagePaths, data.referencePaths, data.imageOrder, data.excludedLinkedPaths],
  )
  const mode = data.downstreamMode ?? 'text_and_image'
  const files = data.connected?.file ?? []
  const connectedVideos = data.connected?.video ?? []
  const minimum = canvasNodeMinimumSize('chatNode')
  const multiTurn = Boolean(data.multiTurn)
  const maxContextTurns = data.maxContextTurns ?? DEFAULT_CHAT_CONTEXT_TURNS
  const turns = useMemo(() => (data.turns ?? []).map(turn => ({
    ...turn, reply: chatReplyText(turn.reply), reasoning: turn.reasoning && chatReplyText(turn.reasoning),
  })), [data.turns])
  const reasoningText = chatReplyText(data.reasoningText ?? '')
  const thinkingActive = Boolean(data.thinkingActive && data.running)

  useEffect(() => {
    if (!data.running) return
    const timer = window.setInterval(() => setNowTick(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [data.running])
  const elapsedSeconds =
    data.running && data.chatStartedAt ? Math.max(0, Math.floor((nowTick - data.chatStartedAt) / 1000)) : 0

  useEffect(() => {
    if (!data.running) return
    const el = outputRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [data.running, data.outputText])

  const handleRemoveImage = (targetPath: string) => {
    const nextRefs = (data.referencePaths ?? []).filter((path) => path !== targetPath)
    const isLinked = (data.linkedImagePaths ?? []).includes(targetPath)
    const nextExcluded = isLinked
      ? [...new Set([...(data.excludedLinkedPaths ?? []), targetPath])]
      : data.excludedLinkedPaths
    const nextOrder = orderedImages.filter((path) => path !== targetPath)
    data.onChange?.(id, {
      referencePaths: nextRefs,
      excludedLinkedPaths: nextExcluded,
      imageOrder: nextOrder,
    })
  }

  const handlePickCanvasImages = () => {
    data.pickCanvasImages?.(data.referencePaths ?? [], 20, (referencePaths) => {
      const pickedSet = new Set(referencePaths)
      const nextExcluded = (data.excludedLinkedPaths ?? []).filter((p) => !pickedSet.has(p))
      data.onChange?.(id, {
        referencePaths,
        excludedLinkedPaths: nextExcluded,
      })
    })
  }

  const handleClearOutput = () => {
    data.onChange?.(id, {
      outputText: '',
      reasoningText: '',
      thinkingActive: false,
      chatRunSignature: undefined,
    })
  }

  const handleClearHistory = () => {
    data.onChange?.(id, {
      turns: [],
      chatRunSignature: undefined,
    })
  }

  return (
    <div
      className={`nx-node chat-node-card${skillOpen ? ' is-skill-open' : ''}${activeSkill ? ' has-active-skill' : ''}`}
      data-chat-status={chatStatus}
    >
      {data.running && <span className="canvas-activity-border" aria-hidden="true" />}
      <ArchivedConnectionPorts data={data} />
      <NodePorts
        inputs={['chat-input']}
        outputs={['mixed']}
        separateOutputShortcut="mixed"
        onAddImageOutput={
          selected && data.onAddFromResult ? (x, y, handle) => data.onAddFromResult?.(id, x, y, handle) : undefined
        }
      />

      <div className="nx-node-header">
        <div className="row chat-header-left">
          <span className="canvas-chat-heading" title={data.title || '智能对话'}>
            <IconChat size={15} />
            <span className="canvas-chat-title">{data.title || '智能对话'}</span>
          </span>
          {multiTurn && (
            <span className="chat-mode-tag" title={`已开启连续对话（记住最近 ${maxContextTurns} 轮）`}>
              {turns.length > 0 ? `连续 · ${turns.length} 轮` : '连续对话'}
            </span>
          )}
        </div>
        <div className="row chat-header-right">
          {data.running ? (
            <div
              className="canvas-chat-run-status is-live"
              role="status"
              aria-live="polite"
              title={
                data.upstreamWaitingLabel
                  ? `${data.upstreamWaitingLabel} · ${formatChatElapsed(elapsedSeconds)}`
                  : `运行中 · ${formatChatElapsed(elapsedSeconds)}`
              }
            >
              <i className="chat-live-dot" aria-hidden="true" />
              <span>
                {data.upstreamWaitingLabel
                  ? `${data.upstreamWaitingLabel} · ${formatChatElapsed(elapsedSeconds)}`
                  : `运行中 · ${formatChatElapsed(elapsedSeconds)}`}
              </span>
              <button
                type="button"
                className="chat-inline-stop nodrag"
                title="停止当前对话"
                aria-label="停止当前对话"
                onClick={() => data.onCancelChat?.(id)}
              >
                停止
              </button>
            </div>
          ) : (
            <>
              {chatStatus && (
                <span className="canvas-chat-run-status" role="status">
                  {chatStatus === 'succeeded' ? <IconCheck size={12} /> : <IconImageTool tool="info" size={12} />}
                  <span>
                    {chatStatus === 'succeeded'
                      ? `已完成 · ${formatChatElapsed(data.chatRun?.seconds ?? 0)}`
                      : chatStatus === 'cancelled'
                        ? `已停止 · ${formatChatElapsed(data.chatRun?.seconds ?? 0)}`
                        : `失败 · ${formatChatElapsed(data.chatRun?.seconds ?? 0)}`}
                  </span>
                </span>
              )}
              <button
                type="button"
                className="tool-pill-btn nodrag"
                aria-label="从画布选择参考图"
                onClick={handlePickCanvasImages}
              >
                从画布选择
              </button>
              <ChatParamsPopover
                multiTurn={multiTurn}
                maxContextTurns={maxContextTurns}
                temperature={data.temperature}
                maxTokens={data.maxTokens}
                onChange={(patch) => data.onChange?.(id, patch)}
              />
            </>
          )}
          <button
            type="button"
            className="node-close nodrag"
            aria-label="删除智能对话节点"
            title="删除智能对话节点"
            onClick={() => data.onDelete?.(id)}
          >
            <IconTrash size={12} />
          </button>
        </div>
      </div>

      <div className={`canvas-chat-fields${data.cardSized || skillOpen || activeSkill ? ' nowheel nopan nodrag' : ''}`}>
        {orderedImages.length > 0 && (
          <CanvasReferenceStrip
            images={orderedImages}
            onReorder={(imageOrder) => data.onChange?.(id, { imageOrder })}
            onRemove={handleRemoveImage}
          />
        )}
        {(files.length > 0 || connectedVideos.length > 0) && (
          <div className="canvas-tool-row chat-file-strip" aria-label="已连接文件与视频">
            {connectedVideos.map((path) => (
              <span key={path} title={`视频（运行时按时间抽帧分析）：${path}`}>
                视频 · {fileName(path)}
              </span>
            ))}
            {files.map((path) => (
              <span key={path} title={path}>
                {fileName(path)}
              </span>
            ))}
          </div>
        )}

        <div className="chat-tool-pills nodrag">
          <CanvasChatPromptLibrary
            current={data.systemPrompt === CHAT_SYSTEM_PLACEHOLDER ? '' : data.systemPrompt ?? ''}
            onApply={(systemPrompt) => data.onChange?.(id, { systemPrompt })}
          />

          <button
            type="button"
            className="tool-pill-btn"
            aria-expanded={skillOpen}
            onClick={() => setSkillOpen((open) => !open)}
          >
            <IconLibrary size={14} />Skill 库
          </button>

          <CanvasSkillInstaller onInstalled={(_systemPrompt, skillId) => selectSkill(skillId)} />
        </div>

        {skillOpen && <CanvasChatSkillLibrary activeId={data.skillId} onUse={selectSkill} />}
        {activeSkill && (
          <div className="canvas-chat-active-skill">
            <IconImageTool tool="flow" size={13} />
            <span>{activeSkill.name}</span>
            <button type="button" aria-label={`取消调用 ${activeSkill.name}`} onClick={() => selectSkill()}>
              ×
            </button>
          </div>
        )}

        {multiTurn && turns.length > 0 && (
          <ChatHistoryDisclosure
            turns={turns}
            onClear={handleClearHistory}
            onReusePrompt={(prompt) => data.onChange?.(id, { userPrompt: prompt })}
          />
        )}

        <label className="xm-field chat-meta-field">
          <span>元提示词</span>
          <textarea
            className="nodrag gray-box"
            rows={2}
            value={data.systemPrompt === CHAT_SYSTEM_PLACEHOLDER ? '' : data.systemPrompt ?? ''}
            onChange={(e) => data.onChange?.(id, { systemPrompt: e.target.value })}
            placeholder={CHAT_SYSTEM_PLACEHOLDER}
          />
        </label>

        <label className="xm-field chat-request-field">
          <span>{multiTurn && turns.length > 0 ? '继续追问 / 用户要求' : '用户要求'}</span>
          <textarea
            className="nodrag gray-box"
            rows={2}
            value={data.userPrompt ?? ''}
            onChange={(e) => data.onChange?.(id, { userPrompt: e.target.value })}
            placeholder={
              multiTurn && turns.length > 0
                ? '输入追问内容，将自动结合上文继续对话…'
                : '输入要求，或连接文件 / 提示词 / 智能对话节点'
            }
          />
        </label>

        {(reasoningText.trim() || thinkingActive) && (
          <ChatReasoningDisclosure reasoning={reasoningText} thinkingActive={thinkingActive} />
        )}

        <div className="xm-field chat-result-field">
          <div className="chat-field-header">
            <label htmlFor={`chat-output-${id}`}>输出内容</label>
            <ChatOutputToolbar
              outputText={outputText}
              reasoning={reasoningText}
              running={Boolean(data.running)}
              onClear={handleClearOutput}
              onSpawnPaint={data.onSpawnPaintFromChat ? () => data.onSpawnPaintFromChat?.(id) : undefined}
            />
          </div>
          <textarea
            ref={outputRef}
            id={`chat-output-${id}`}
            className="nodrag white-box"
            rows={6}
            value={imageOnly ? '' : outputText}
            onChange={(e) => data.onChange?.(id, {
              outputText: e.target.value,
              chatRunSignature: undefined,
              chatRun: data.chatRun?.status === 'succeeded' ? data.chatRun : undefined,
            })}
            placeholder={data.running ? '正在流式生成中…' : imageOnly ? CHAT_IMAGE_ONLY : '运行后输出到这里'}
          />
        </div>

        <div className="row between canvas-chat-output">
          <div className="row">
            <span className="muted">下游输出</span>
            <div className="mode-toggle nodrag">
              <button
                type="button"
                className={mode === 'text_and_image' ? 'active' : ''}
                aria-pressed={mode === 'text_and_image'}
                onClick={() => data.onChange?.(id, { downstreamMode: 'text_and_image' })}
              >
                文本 + 图片
              </button>
              <button
                type="button"
                className={mode === 'text_only' ? 'active' : ''}
                aria-pressed={mode === 'text_only'}
                onClick={() => data.onChange?.(id, { downstreamMode: 'text_only' })}
              >
                T 仅文本
              </button>
            </div>
          </div>
          <span className="muted">
            {orderedImages.length > 0 ? `参考图 ${orderedImages.length} 张` : '当前无可传图片'}
          </span>
        </div>

        <div className="chat-bottom-bar nodrag">
          <select
            aria-label="对话平台"
            value={activeProvider?.id ?? ''}
            disabled={!providers.length || data.running}
            onChange={(e) => {
              const p = providers.find((item) => item.id === e.target.value)
              data.onChange?.(id, {
                providerId: e.target.value,
                model: p?.models[0] ?? '',
              })
            }}
          >
            {providers.length === 0 && <option value="">选择平台…</option>}
            <ProviderSelectOptions providers={providers} />
          </select>

          {models.length > 0 ? (
            <select
              aria-label="对话模型"
              value={selection.model}
              disabled={data.running}
              onChange={(e) => data.onChange?.(id, { model: e.target.value })}
            >
              {models.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          ) : (
            <input
              aria-label="对话模型"
              value={selection.model}
              disabled={!activeProvider || data.running}
              onChange={(e) => data.onChange?.(id, { model: e.target.value })}
              placeholder="模型名称"
            />
          )}

          {data.running ? (
            <button
              type="button"
              className="btn chat-stop-btn"
              title="停止当前运行"
              onClick={() => data.onCancelChat?.(id)}
            >
              ■ 停止
            </button>
          ) : (
            <button
              type="button"
              className="btn dark-run"
              title="运行智能对话（Ctrl+Enter）"
              onClick={() => data.onRunChat?.(id)}
            >
              ▷ 运行
            </button>
          )}
        </div>
      </div>

      {minimum && data.onFirstResize && data.onSizeChange && (
        <CanvasNodeResize id={id} minimum={minimum} onFirstChange={data.onFirstResize} onSizeChange={data.onSizeChange} />
      )}
    </div>
  )
}
