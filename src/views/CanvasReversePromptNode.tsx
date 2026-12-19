import { useEffect, useMemo, useRef, useState } from 'react'
import { useStore } from '@xyflow/react'
import { api } from '../api'
import { IconGear, IconImage, IconImageTool, IconRefresh, IconTrash } from '../components/NavIcons'
import { ProviderSelectOptions } from '../components/ProviderSelectOptions'
import { canvasChatOptions } from '../providerCapabilities'
import { useWorkbench } from '../store'
import { ArchivedConnectionPorts } from './CanvasImportedMedia'
import { CanvasNodeResize, type CanvasNodeResizeData } from './CanvasNodeResize'
import { NodeError, NodeImage, NodePorts, type ConnectedInputs, type ModelConfig, type NodePatch, type PickCanvasImages } from './CanvasNodeTools'
import { useNodeAction } from './canvasNodeData'
import { fileName } from './canvasNodePorts'
import { reversePromptInputSignature } from './canvasUpstreamRun'

const DEFAULT_REVERSE_INSTRUCTION =
  '根据参考图片反推可直接用于 AI 生图的中文提示词。具体描述主体外观、数量与位置、构图与机位、背景、主辅色、光线与阴影、材质纹理和视觉风格；如有图文设计，补充文字内容、字形特征、层级与排版。只描述实际可见内容，不编造产品参数、品牌、看不清的文字或生成参数。多张图片按顺序说明各自特征与关系，直接输出提示词正文。'

export type ReversePromptNodeData = Record<string, unknown> & CanvasNodeResizeData & {
  title?: string
  connected?: ConnectedInputs
  slotPaths?: ConnectedInputs
  textModel?: ModelConfig
  outputText?: string
  reverseInstruction?: string
  reverseRunSignature?: string
  running?: boolean
  onEnsureUpstream?: () => Promise<{ upstreamText: string; imagePaths: string[]; connected: ConnectedInputs } | null>
  onChange?: (id: string, patch: Record<string, unknown>, undoable?: boolean) => void
  onDelete?: (id: string) => void
  onAddFromResult?: (id: string, x: number, y: number, sourceHandle?: string) => void
  pickCanvasImages?: PickCanvasImages
}

export function CanvasReversePromptNode({ id, data, selected }: {
  id: string
  data: ReversePromptNodeData
  selected: boolean
}) {
  const providers = useWorkbench(state => state.providers)
  const pushToast = useWorkbench(state => state.pushToast)
  const action = useNodeAction()
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const settingsRef = useRef<HTMLDivElement>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [defaultFromPrefs, setDefaultFromPrefs] = useState('')

  const patch: NodePatch = (change, undoable) => data.onChange?.(id, change, undoable)
  const connectedImages = data.connected?.image ?? []
  const localImages = data.slotPaths?.image ?? []
  const sources = connectedImages.length ? connectedImages : localImages
  const chatOptions = useMemo(() => canvasChatOptions(providers, data.textModel), [providers, data.textModel])
  const activeProvider = chatOptions.providers.find(item => item.id === chatOptions.selection.providerId)
  const models = activeProvider?.models ?? []
  const instruction = typeof data.reverseInstruction === 'string'
    ? data.reverseInstruction
    : (defaultFromPrefs || DEFAULT_REVERSE_INSTRUCTION)
  const text = data.outputText ?? ''

  useEffect(() => {
    let active = true
    void api.getAppPreferences().then(prefs => {
      if (active && prefs.reversePromptTemplate?.trim()) setDefaultFromPrefs(prefs.reversePromptTemplate.trim())
    }).catch(() => {})
    return () => { active = false }
  }, [])

  useEffect(() => {
    if (!settingsOpen) return
    const onPointerDown = (event: PointerEvent) => {
      if (!settingsRef.current?.contains(event.target as Node)) setSettingsOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSettingsOpen(false)
    }
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [settingsOpen])

  async function runReverse() {
    const refreshed = data.onEnsureUpstream ? await data.onEnsureUpstream() : null
    const freshConnected = refreshed?.connected?.image ?? connectedImages
    const activeSources = freshConnected.length ? freshConnected : localImages
    if (!activeSources.length) throw new Error('请先连接图片或点击「反推设置」从画布选择图片')
    const { providerId, model } = chatOptions.selection
    if (!providerId || !model) throw new Error('请先在 API 设置中配置支持识图的对话平台与模型')
    const systemPrompt = instruction.trim() || DEFAULT_REVERSE_INSTRUCTION
    const reply = await api.runMultimodalChat({
      providerId,
      model,
      systemPrompt,
      userPrompt: '请结合附带图片，直接输出高质量 AI 生图提示词正文，不要输出多余寒暄。',
      imagePaths: activeSources,
    }, { reversePrompt: true })
    if (!reply.reply.trim()) throw new Error('模型未返回反推提示词，请重试或更换识图模型')
    patch({
      outputText: reply.reply.trim(),
      reverseRunSignature: reversePromptInputSignature(data, activeSources),
    }, false)
  }

  function pickImage() {
    const apply = (paths: string[]) => patch({ slotPaths: { ...data.slotPaths, image: paths } })
    if (data.pickCanvasImages) {
      data.pickCanvasImages(localImages, 8, apply, 'image')
    } else {
      void action.run(async () => {
        const picked = await api.pickImageFiles(true)
        if (picked.length) apply(picked)
      })
    }
  }

  const zoom = useStore(state => selected && !settingsOpen ? state.transform[2] : 1)
  const safeZoom = Math.max(0.25, zoom)

  return (
    <div className={`nx-node specialist-node-card canvas-reverse-prompt-card${selected ? ' is-selected' : ''}`}
      aria-label="反推提示词节点">
      <ArchivedConnectionPorts data={data} />
      <NodePorts
        inputs={['image']}
        outputs={['prompt']}
        labels={{ image: '源图片' }}
        onAddImageOutput={selected && data.onAddFromResult ? (x, y, handle) => data.onAddFromResult?.(id, x, y, handle) : undefined}
      />

      <span className="canvas-reverse-top-label">{data.title || '反推提示词'}</span>

      {selected && !settingsOpen && (
        <div
          className="canvas-reverse-floating-bar nodrag nopan"
          role="toolbar"
          aria-label="反推提示词操作"
          style={{
            left: '50%',
            bottom: `calc(100% + ${26 / safeZoom}px)`,
            transform: `translateX(-50%) scale(${1 / safeZoom})`,
            transformOrigin: 'bottom center',
          }}
        >
          <button type="button" onClick={() => { textareaRef.current?.focus(); textareaRef.current?.select() }}>
            <IconImageTool tool="promptCursor" size={13} />编辑文本
          </button>
          <button
            type="button"
            disabled={!text.trim()}
            onClick={() => {
              if (!text.trim()) return
              void navigator.clipboard.writeText(text.trim()).then(() => {
                pushToast({ title: '已复制提示词', body: '反推结果已写入剪贴板', tone: 'success' })
              })
            }}
          >
            <IconImageTool tool="copy" size={13} />复制
          </button>
          <button type="button" className="is-danger" onClick={() => data.onDelete?.(id)}>
            <IconTrash size={13} />删除
          </button>
        </div>
      )}

      <textarea
        ref={textareaRef}
        className="canvas-reverse-textarea nodrag nopan nowheel"
        aria-label="反推提示词"
        placeholder="连接一张图片，点下方「反推」"
        value={text}
        onChange={event => patch({ outputText: event.target.value, reverseRunSignature: undefined })}
      />

      {action.error && <div className="canvas-reverse-error nodrag"><NodeError error={action.error} /></div>}

      <div ref={settingsRef} className="canvas-reverse-dock nodrag nopan">
        {settingsOpen && (
          <div className="canvas-reverse-settings-popover nowheel" role="region" aria-label="反推设置">
            <div className="canvas-reverse-settings-head">
              <strong>反推设置</strong>
              <button
                type="button"
                disabled={instruction === (defaultFromPrefs || DEFAULT_REVERSE_INSTRUCTION)}
                onClick={() => patch({ reverseInstruction: defaultFromPrefs || DEFAULT_REVERSE_INSTRUCTION })}
              >
                恢复默认
              </button>
            </div>
            <label className="canvas-reverse-settings-field">
              <span>处理要求</span>
              <textarea
                rows={5}
                value={instruction}
                onChange={event => patch({ reverseInstruction: event.target.value })}
              />
            </label>
            <div className="canvas-reverse-settings-foot">
              <button type="button" disabled={Boolean(connectedImages.length)} onClick={pickImage}>
                <IconImage size={14} />从画布选择图片
              </button>
              {sources.length > 0 && (
                <div className="canvas-reverse-picked-list">
                  {sources.slice(0, 3).map(path => (
                    <span key={path} className="canvas-reverse-picked-chip" title={fileName(path)}>
                      <NodeImage path={path} label={fileName(path)} />
                    </span>
                  ))}
                  <small>{connectedImages.length ? `已连线 ${connectedImages.length} 张` : `已选 ${localImages.length} 张`}</small>
                  {!connectedImages.length && localImages.length > 0 && (
                    <button type="button" className="canvas-reverse-clear-picked"
                      onClick={() => patch({ slotPaths: { ...data.slotPaths, image: [] } })}>清空</button>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        <select
          aria-label="API 平台"
          value={chatOptions.selection.providerId ?? ''}
          disabled={!chatOptions.providers.length || action.busy}
          onChange={event => {
            const provider = chatOptions.providers.find(item => item.id === event.target.value)
            if (provider) patch({ textModel: { providerId: provider.id, model: provider.models[0] ?? '' } })
          }}
        >
          {!chatOptions.providers.length && <option value="">添加平台…</option>}
          <ProviderSelectOptions providers={chatOptions.providers} />
        </select>

        {models.length > 0 ? (
          <select
            aria-label="识图模型"
            value={chatOptions.selection.model ?? ''}
            disabled={!activeProvider || action.busy}
            onChange={event => patch({ textModel: { providerId: activeProvider?.id, model: event.target.value } })}
          >
            {models.map(item => <option key={item} value={item}>{item}</option>)}
          </select>
        ) : (
          <input
            aria-label="识图模型"
            value={chatOptions.selection.model ?? ''}
            disabled={!activeProvider || action.busy}
            placeholder="模型名称"
            onChange={event => patch({ textModel: { providerId: activeProvider?.id, model: event.target.value } })}
          />
        )}

        <button
          type="button"
          className={`canvas-reverse-settings-btn${settingsOpen ? ' is-open' : ''}`}
          aria-label="反推设置"
          aria-expanded={settingsOpen}
          title="反推指令设置"
          onClick={() => setSettingsOpen(open => !open)}
        >
          <IconGear size={15} />
        </button>

        <button
          type="button"
          className="canvas-reverse-run-btn"
          disabled={action.busy || Boolean(data.running)}
          onClick={() => void action.run(runReverse)}
        >
          <IconRefresh size={13} />{action.busy || data.running ? '反推中…' : '反推'}
        </button>
      </div>

      {selected && data.onFirstResize && data.onSizeChange && (
        <CanvasNodeResize id={id} minimum={[320, 180]} onFirstChange={data.onFirstResize} onSizeChange={data.onSizeChange} />
      )}
    </div>
  )
}
