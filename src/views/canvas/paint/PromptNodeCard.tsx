import { memo, useId, useRef, useState } from 'react'
import { type Node, type NodeProps } from '@xyflow/react'
import { IconImageTool, IconLayers, IconLibrary, IconTrash } from '../../../components/NavIcons'
import { canvasChatOptions } from '../../../providerCapabilities'
import { useWorkbench } from '../../../store'
import { CanvasNodeResize } from '../graph/CanvasNodeResize'
import { CanvasTemplatePicker, ModelFields, NodeError, NodeImage, NodePorts } from '../graph/CanvasNodeTools'
import { areCanvasNodePropsEqual, useNodeAction } from '../graph/canvasNodeData'
import { ArchivedConnectionPorts } from '../media/CanvasImportedMedia'
import { canvasNodeMinimumSize } from '../graph/canvasGraph'
import { type PromptNodeData } from '../graph/nodeTypes'
import { PROMPT_LLM_MINIMUM } from '../graph/canvasDefaults'
import { CanvasSkillPicker, CanvasSkillInstaller } from '../chat/CanvasSkills'

export const PromptNodeCard = memo(function PromptNodeCard({ id, data, selected }: NodeProps<Node<PromptNodeData>>) {
  const prompts = useWorkbench(state => state.prompts)
  const providers = useWorkbench(state => state.providers)
  const skills = useWorkbench(state => state.skills)
  const [showLlm, setShowLlm] = useState(() => !!(data.request || data.systemPrompt))
  const [showSystem, setShowSystem] = useState(false)
  const [showSearch, setShowSearch] = useState(false)
  const [search, setSearch] = useState('')
  const [searchIndex, setSearchIndex] = useState(-1)
  const searchInput = useRef<HTMLInputElement>(null)
  const textArea = useRef<HTMLTextAreaElement>(null)
  const textId = useId()
  const action = useNodeAction()
  const chat = canvasChatOptions(providers, data.textModel)
  const running = action.busy || data.running
  const cancelButton = <button type="button" className="btn small" title="取消生成" aria-label="取消生成"
    onClick={() => data.onCancelPrompt?.(id)}>取消</button>
  const minimum = showLlm ? PROMPT_LLM_MINIMUM : canvasNodeMinimumSize('promptNode')
  const change = (patch: Partial<PromptNodeData>) => data.onChange?.(id, patch)
  const references = [...new Set([...(data.linkedImagePaths ?? []), ...(data.referencePaths ?? [])])]
  const skillName = skills.find(skill => skill.systemPrompt === data.systemPrompt)?.name
  const lower = (data.text ?? '').toLocaleLowerCase()
  const query = search.toLocaleLowerCase()
  const matches: number[] = []
  for (let at = query ? lower.indexOf(query) : -1; at >= 0; at = lower.indexOf(query, at + query.length)) matches.push(at)

  function moveMatch(step: number) {
    if (!matches.length || !textArea.current) return
    const next = searchIndex < 0 ? (step < 0 ? matches.length - 1 : 0) : (searchIndex + step + matches.length) % matches.length
    setSearchIndex(next)
    textArea.current.focus({ preventScroll: true })
    textArea.current.setSelectionRange(matches[next], matches[next] + search.length)
  }

  return <div className={`nx-node nx-prompt-node-card${showLlm && !data.collapsed ? ' is-llm' : ''}`}>
    <ArchivedConnectionPorts data={data} />
    <NodePorts inputs={['prompt-input']} outputs={['prompt']}
      separateOutputShortcut
      onAddImageOutput={selected && data.onAddFromResult ? (x, y, handle) => data.onAddFromResult?.(id, x, y, handle) : undefined} />
    <div className="canvas-prompt-fold-bar nodrag nopan" data-visible={selected || undefined}>
      <button type="button" className="canvas-prompt-fold" aria-expanded={!data.collapsed}
        onClick={() => change({ collapsed: !data.collapsed })}>
        <IconLayers size={14} />{data.collapsed ? '展开' : '收起'}
      </button>
      {data.collapsed && <button type="button" className="canvas-prompt-fold is-danger" aria-label="删除提示词节点"
        onClick={() => data.onDelete?.(id)}>
        <IconTrash size={13} />删除
      </button>}
    </div>
    <div className="nx-node-header">
      <span>提示词</span>
      <div className="canvas-tool-row nodrag">
        {running && (data.collapsed || !showLlm) && cancelButton}
        {!data.collapsed && <button type="button" className="btn small" aria-label="从画布选择参考图" onClick={() =>
          data.pickCanvasImages?.(data.referencePaths ?? [], 20, referencePaths => change({ referencePaths }))}>从画布选择</button>}
        <button type="button" className="node-close canvas-prompt-delete nodrag" aria-label="删除提示词节点" title="删除提示词节点"
          onClick={() => data.onDelete?.(id)}><IconTrash size={12} /></button>
      </div>
    </div>
    {data.collapsed ? <div className="canvas-prompt-summary">{data.text?.trim() || '提示词已收起'}</div>
      : <div className={`canvas-node-tools nodrag nopan${data.cardSized ? ' nowheel' : ''}`}>
      <div className="canvas-tool-row canvas-text-tools">
        <CanvasTemplatePicker label="模板库" templates={prompts} onUse={text => change({ text })} icon={<IconLibrary size={14} />} />
        <CanvasSkillPicker button={skillName || 'Skill 库'} onUse={systemPrompt => { change({ systemPrompt }); setShowLlm(true) }} />
        <CanvasSkillInstaller onInstalled={systemPrompt => { change({ systemPrompt }); setShowLlm(true) }} />
        <div className="canvas-tool-row canvas-prompt-actions">
          <button type="button" aria-expanded={showLlm} onClick={() => setShowLlm(value => !value)}>
            <IconImageTool tool="generate" size={13} />LLM
          </button>
          {showLlm && <button type="button" aria-expanded={showSystem} onClick={() => setShowSystem(value => !value)}>系统提示词</button>}
          <button type="button" aria-expanded={showSearch} onClick={() => setShowSearch(value => !value)}>
            <IconImageTool tool="search" size={13} />查找
          </button>
        </div>
      </div>
      {!!references.length && <div className="paint-ref-strip" aria-label="提示词参考图">
        {references.map((path, index) => <span key={path}><NodeImage path={path} label={`参考图 ${index + 1}`} />
          {data.referencePaths?.includes(path) && <button type="button" aria-label={`移除参考图 ${index + 1}`}
            onClick={() => change({ referencePaths: data.referencePaths?.filter(item => item !== path) })}>×</button>}</span>)}
      </div>}
      {showLlm && showSystem && <label>系统提示词<textarea value={data.systemPrompt ?? ''} rows={2}
        onChange={event => change({ systemPrompt: event.target.value })} /></label>}
      {showLlm && <label>处理要求<textarea value={data.request ?? ''} rows={2} placeholder="说明如何处理上游文本"
        onChange={event => change({ request: event.target.value })} /></label>}
      <div className="canvas-prompt-output">
        <label htmlFor={textId}>输出提示词</label>
        {showSearch && <div className="canvas-prompt-search">
          <IconImageTool tool="search" size={13} />
          <input ref={searchInput} type="search" aria-label="查找提示词内容" placeholder="查找提示词内容" autoFocus value={search}
            onChange={event => { setSearch(event.target.value); setSearchIndex(-1) }}
            onKeyDown={event => {
              if (event.key === 'Enter') { event.preventDefault(); moveMatch(event.shiftKey ? -1 : 1) }
              if (event.key === 'Escape') { event.stopPropagation(); setShowSearch(false) }
            }} />
          {query && <output aria-live="polite">{searchIndex >= 0 ? `${searchIndex + 1}/` : ''}{matches.length}</output>}
          <button type="button" aria-label="上一个匹配" title="上一个匹配" disabled={!matches.length} onClick={() => moveMatch(-1)}>↑</button>
          <button type="button" aria-label="下一个匹配" title="下一个匹配" disabled={!matches.length} onClick={() => moveMatch(1)}>↓</button>
          <button type="button" aria-label="清空查找" title="清空查找" onClick={() => {
            setSearch(''); setSearchIndex(-1); searchInput.current?.focus()
          }}><IconImageTool tool="eraser" size={12} /></button>
          <button type="button" aria-label="关闭查找" title="关闭查找" onClick={() => setShowSearch(false)}>×</button>
        </div>}
        <textarea id={textId} ref={textArea} rows={showLlm ? 7 : 3} value={data.text ?? ''}
          onChange={event => { change({ text: event.target.value, promptRunSignature: undefined }); setSearchIndex(-1) }} placeholder="输入提示词…" />
      </div>
      {showLlm && <div className="canvas-prompt-run">
        <ModelFields label="文本" layout="compact" providers={chat.providers} value={chat.selection} onChange={textModel => change({ textModel })} />
        {running ? cancelButton : <button type="button" className="primary"
          onClick={() => void action.run(async () => { await data.onRunPrompt?.(id) })}>运行</button>}
      </div>}
      <NodeError error={action.error} />
    </div>}
    {!data.collapsed && minimum && selected && data.onFirstResize && data.onSizeChange &&
      <CanvasNodeResize id={id} minimum={minimum} onFirstChange={data.onFirstResize} onSizeChange={data.onSizeChange} />}
  </div>
}, areCanvasNodePropsEqual)
