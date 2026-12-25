import { useState } from 'react'
import { IconImageTool, IconLibrary } from '../../../components/NavIcons'
import { canvasChatOptions } from '../../../providerCapabilities'
import { useWorkbench } from '../../../store'
import type { PromptTemplate } from '../../../types'
import { CanvasTemplatePicker, ModelFields, NodeDialog, NodeError, type ModelConfig } from '../graph/CanvasNodeTools'
import { optimizeCanvasPrompt, useNodeAction } from '../graph/canvasNodeData'

export function CanvasPromptActions({ mode, prompt, upstream, templates, onUse, kind = '绘画' }: {
  mode: 'library' | 'search' | 'optimize'
  prompt: string; upstream?: string; templates: PromptTemplate[]; onUse: (prompt: string) => void
  kind?: '绘画' | '视频'
}) {
  const providers = useWorkbench(state => state.providers)
  const [model, setModel] = useState<ModelConfig>({})
  const [draft, setDraft] = useState('')
  const action = useNodeAction()
  const chat = canvasChatOptions(providers, model)
  const configured = !!(chat.selection.providerId && chat.selection.model)
  const hasPrompt = !!(prompt.trim() || upstream?.trim())
  const label = kind === '视频' ? '视频提示词' : '提示词'

  return mode !== 'optimize' ? (
    <CanvasTemplatePicker label={mode === 'library' ? `${label}模板库` : `查找${label}`}
      iconOnly templates={templates} onUse={onUse}
      triggerClassName={mode === 'library' ? 'composer-tpl-btn composer-icon-btn' : 'composer-icon-btn'}
      icon={mode === 'library' ? <IconLibrary /> : <IconImageTool tool="search" size={19} />} />
  ) : (
    <NodeDialog title={`优化${kind}提示词`} button="优化提示词" iconOnly triggerClassName="composer-icon-btn"
      icon={<IconImageTool tool="edit" size={19} />}>
      <div className="canvas-node-tools">
        <ModelFields label="对话" providers={chat.providers} value={chat.selection} onChange={setModel} />
        <button type="button" className="primary" disabled={!configured || !hasPrompt || action.busy}
          onClick={() => void action.run(async () => {
            setDraft('')
            setDraft(await optimizeCanvasPrompt(kind, chat.selection, prompt, upstream))
          })}>{action.busy ? '优化中…' : '生成优化稿'}</button>
        {!configured && <p>请在 API 设置中添加对话平台。</p>}
        {!hasPrompt && <p>请填写提示词或连接上游文字。</p>}
        {draft && <label>优化稿<textarea rows={7} aria-label="优化稿" value={draft} onChange={event => setDraft(event.target.value)} /></label>}
        {draft.trim() && <form method="dialog"><button type="submit" onClick={event => {
          event.currentTarget.closest('dialog')?.close()
          onUse(draft.trim())
          setDraft('')
        }}>{`应用到${kind}提示词`}</button></form>}
        <NodeError error={action.error} />
      </div>
    </NodeDialog>
  )
}
