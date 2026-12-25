import { useWorkflowRunner } from '../workflow/useWorkflowRunner'
import { useState } from 'react'
import { type XYPosition } from '@xyflow/react'
import { api } from '../../../api'
import { IconImageTool } from '../../../components/NavIcons'
import { canvasChatOptions } from '../../../providerCapabilities'
import { useWorkbench } from '../../../store'
import { fileName } from './canvasNodePorts'
import { ModelFields, NodeDialog, NodeError, type NodePatch } from './CanvasNodeTools'
import {
  defaultExpertLinks, expertGraphPosition, expertOrder, EXPERT_INPUT, EXPERT_OUTPUT, useNodeAction,
  type Expert,
} from './canvasNodeData'
import { CanvasExpertGraph } from './CanvasExpertGraph'
import { type AdvancedData } from './advancedTypes'
import { selectedTextModel, options } from './advancedOptions'

export function ExpertTool({ data, patch }: { data: AdvancedData; patch: NodePatch }) {
  const providers = useWorkbench(state => state.providers)
  const skills = useWorkbench(state => state.skills)
  const action = useNodeAction()
  const experts = data.experts ?? []
  const links = data.expertLinks ?? defaultExpertLinks(experts)
  const [open, setOpen] = useState(false)
  const [selectedId, setSelectedId] = useState(() =>
    (data.expertReview && data.expertResults?.[data.expertReview.next - 1]?.id) || EXPERT_INPUT)
  const [runId, setRunId] = useState('')
  const selected = experts.find(expert => expert.id === selectedId)
  const chat = canvasChatOptions(providers, selected?.model ?? data.textModel)
  const [runningExpert, setRunningExpert] = useState<string>()
  const references = [...new Set([...(data.connected.image ?? []), ...(data.referencePaths ?? [])])]
  const files = data.connected.file ?? []
  const viewedRun = data.expertRuns?.find(run => run.id === runId)
  const viewedResults = viewedRun?.results ?? data.expertResults ?? []
  const resultsById = Object.fromEntries(viewedResults.flatMap(result => result.id ? [[result.id, result]] : []))
  const planningLocked = action.busy
  const taskPreview = [data.request, data.upstreamText].filter(Boolean).join('\n')
  const latestOutput = viewedRun ? viewedRun.results.at(-1)?.text : data.outputText
  const pendingReview = data.expertReview && data.expertResults?.at(data.expertReview.next - 1)
  const runStatus = action.busy ? '运行中' : action.error ? '运行失败' : pendingReview ? '待审阅'
    : data.outputText ? '已完成' : '未运行'
  const savedPositions = data.expertPositions ?? {}
  const oldPositions = experts.length > 0 && Object.entries(savedPositions).every(([id, position]) => {
    const index = experts.findIndex(expert => expert.id === id)
    return index >= 0 && position.x === 36 + (index + 1) * 216 && position.y === 130
  })
  const positions = oldPositions ? {} : savedPositions

  function addExpert(source?: string, position?: XYPosition) {
    let number = experts.length + 1
    while (experts.some(expert => expert.name === `专家 ${number}`)) number++
    const expert: Expert = { id: crypto.randomUUID(), name: `专家 ${number}`, instructions: '' }
    const previous = source ? links.find(link => link.source === source) : links.find(link => link.target === EXPERT_OUTPUT)
    const upstream = source ?? previous?.source
    const next = links.filter(link => link !== previous)
    if (upstream) next.push({ source: upstream, target: expert.id })
    if (previous) next.push({ source: expert.id, target: previous.target })
    const output = positions[EXPERT_OUTPUT]
    const newPosition = position ?? (output && { x: output.x - 60, y: output.y + 140 })
    const nextPositions = { ...positions }
    if (position && !output) nextPositions[EXPERT_OUTPUT] = expertGraphPosition(EXPERT_OUTPUT, experts.length)
    if (newPosition) nextPositions[expert.id] = newPosition
    patch({
      experts: [...experts, expert],
      expertLinks: next,
      expertPositions: nextPositions,
    })
    setSelectedId(expert.id)
  }

  function removeExpert(id: string) {
    const incoming = links.find(link => link.target === id)
    const outgoing = links.find(link => link.source === id)
    const remaining = links.filter(link => link.source !== id && link.target !== id)
    if (incoming && outgoing) remaining.push({ source: incoming.source, target: outgoing.target })
    const nextPositions = { ...positions }
    delete nextPositions[id]
    patch({ experts: experts.filter(expert => expert.id !== id), expertLinks: remaining, expertPositions: nextPositions })
    setSelectedId(EXPERT_INPUT)
  }

  function editExpert(id: string, update: Partial<Expert>) {
    patch({ experts: experts.map(expert => expert.id === id ? { ...expert, ...update } : expert) })
  }

  function editReview(text: string) {
    patch({ expertResults: data.expertResults?.map((result, index) =>
      index === (data.expertReview?.next ?? 0) - 1 ? { ...result, text } : result) }, false)
  }

  async function run(continueReviewed = false, signal?:AbortSignal) {
    setRunId('')
    if (!experts.length) throw new Error('请打开编排并添加至少一位专家')
    const route = expertOrder(experts, links)
    const documents = await Promise.all(files.map(async path => `${fileName(path)}\n${await api.readCanvasTableFile(path)}`))
    const task = [data.request, data.upstreamText, ...documents].filter(Boolean).join('\n').trim()
    if (!task && !references.length) throw new Error('请填写任务要求或连接上游素材')
    const plan = route.map(expert => {
      const skill = skills.find(item => item.id === expert.skillId)
      if (expert.skillId && !skill) throw new Error(`${expert.name}关联的 Skill 已移除，请重新选择`)
      const systemPrompt = [skill?.systemPrompt ?? expert.instructions, expert.role, expert.deliverable && `交付要求：${expert.deliverable}`]
        .filter(Boolean).join('\n\n')
      if (!systemPrompt.trim()) throw new Error(`请为${expert.name}填写职责或选择 Skill`)
      return { expert, systemPrompt, model: selectedTextModel(providers, expert.model ?? data.textModel) }
    })
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([plan, task, references])))
    const signature = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('')
    const start = continueReviewed ? data.expertReview?.next : 0
    if (start === undefined || (continueReviewed && data.expertReview?.signature !== signature)) {
      throw new Error('工作流或上游素材已变更，请结束审阅后重新运行')
    }
    const results = continueReviewed ? (data.expertResults ?? []).slice(0, start) : []
    const startedAt = (continueReviewed && data.expertReview?.startedAt) || new Date().toISOString()
    patch({ expertResults: [...results], ...(!continueReviewed && { expertReview: null }) }, false)
    try {
      for (let index = start; index < plan.length; index++) {
        signal?.throwIfAborted()
        const { expert, model, systemPrompt } = plan[index]
        setRunningExpert(expert.id)
        const userPrompt = [task || '分析所连接的参考图。', ...results.map(item => `${item.name}\n${item.text}`)].join('\n\n')
        const reply = await api.runMultimodalChat({ ...model, systemPrompt,
          userPrompt, imagePaths: references })
        if (!reply.reply.trim()) throw new Error(`${expert.name}未返回结果，请检查模型后重试`)
        results.push({ id: expert.id, name: expert.name, text: reply.reply, inputText: userPrompt, model: model.model })
        patch({ expertResults: [...results] }, false)
        if (expert.review && !signal) {
          patch({ expertReview: { next: index + 1, signature, startedAt } }, false)
          setSelectedId(expert.id)
          return
        }
      }
      patch({
        outputText: results.at(-1)?.text ?? '', expertReview: null,
        expertRuns: [{ id: crypto.randomUUID(), completedAt: new Date().toISOString(), results }, ...(data.expertRuns ?? [])].slice(0, 20),
      }, false)
    } finally {
      setRunningExpert(undefined)
    }
  }
  const badges = Object.fromEntries(experts.map(expert => [expert.id,
    runningExpert === expert.id ? '运行中' : resultsById[expert.id] ? '已完成'
      : !viewedRun && (pendingReview || action.busy) ? '等待上游' : '']))
  const descriptions = Object.fromEntries(experts.map(expert => {
    const skill = skills.find(item => item.id === expert.skillId)?.name
    const model = resultsById[expert.id]?.model ?? expert.model?.model
      ?? (badges[expert.id] && canvasChatOptions(providers, data.textModel).selection.model)
    return [expert.id, [skill ?? '未选择 Skill', model || '未选择模型'].join(' · ')]
  }))
  useWorkflowRunner(async job=>{
    if (action.busy) throw Error('专家协作正在运行')
    await action.run(()=>run(false,job.signal),true)
  })
  const name = data.expertName ?? data.title
  const runAction = (label: string) => <button type="button" className="primary canvas-expert-run" disabled={action.busy}
    onClick={() => void action.run(() => run())}>
    <IconImageTool tool="play" size={13} />{action.busy ? '专家协作中…' : data.expertReview ? '从头运行' : label}
  </button>

  return <>
    <label>任务要求<textarea rows={3} value={data.request ?? ''} disabled={planningLocked}
      placeholder="填写任务，或连接上游文字、图片和文件"
      onChange={event => patch({ request: event.target.value })} /></label>
    <div className="canvas-expert-result" role="status">
      {runningExpert ? `${experts.find(expert => expert.id === runningExpert)?.name ?? '专家'}运行中…`
        : data.expertReview ? '待审阅 · ' + (pendingReview?.name ?? '打开编排查看结果') : data.outputText
          || (experts.length ? '打开编排，查看专家和连线。' : '添加专家并连接流程。')}
    </div>
    {(!!references.length || data.downstreamMode === 'text_and_image') &&
      options('下游输出', ['仅文本', '文本与参考图'], data.downstreamMode === 'text_and_image' ? '文本与参考图' : '仅文本',
        label => patch({ downstreamMode: label === '文本与参考图' ? 'text_and_image' : 'text_only' }))}
    <div className="canvas-expert-card-actions">
    <NodeDialog title="专家协作流程" className="canvas-expert-dialog" button="打开编排" onOpenChange={setOpen} closeIcon
      icon={<IconImageTool tool="workflow" size={14} />}
      heading={<><span className="expert-icon"><IconImageTool tool="flow" size={19} /></span>
        <input aria-label="流程名称" value={name} placeholder="专家协作" disabled={planningLocked}
          onChange={event => patch({ expertName: event.target.value })} /></>}
      actions={<><span className="expert-run-status" data-status={runStatus} role="status">{runStatus}</span>
        <button type="button" disabled={planningLocked} onClick={() => addExpert()}><span aria-hidden="true">＋</span>添加专家</button>
        {runAction('运行流程')}</>}>
      {open && <>
        <CanvasExpertGraph experts={experts} links={links} positions={positions} active={selectedId}
          busy={planningLocked} badges={badges} descriptions={descriptions} task={taskPreview} output={latestOutput ?? ''}
          onSelect={setSelectedId} onInsert={addExpert}
          onLinks={expertLinks => patch({ expertLinks })}
          onMove={(id, position) => patch({ expertPositions: { ...positions, [id]: position } })}
          history={<label>运行记录<select value={runId} data-has-history={!!(data.expertRuns?.length || pendingReview)}
            onChange={event => setRunId(event.target.value)}>
            <option value="">{pendingReview && data.expertReview?.startedAt
              ? `${new Date(data.expertReview.startedAt).toLocaleString()} · 待审阅` : '最近运行'}</option>
            {data.expertRuns?.map(run => <option value={run.id} key={run.id}>{new Date(run.completedAt).toLocaleString()} · 已完成</option>)}
          </select></label>}
          inspector={<aside className="canvas-node-tools expert-inspector" aria-label="流程设置">
            {selected ? <>
              <div className="expert-inspector-head"><strong>专家设置</strong>
                <button type="button" disabled={planningLocked} onClick={() => removeExpert(selected.id)}>删除专家</button></div>
              <fieldset disabled={planningLocked} className="canvas-node-tools">
                <label>名称<input value={selected.name} onChange={event => editExpert(selected.id, { name: event.target.value })} /></label>
                <label>Skill<select value={selected.skillId ?? ''} onChange={event => editExpert(selected.id, {
                  skillId: event.target.value || undefined, instructions: '',
                })}>
                  <option value="">{selected.instructions ? '已保存的 Skill 指令' : '选择 Skill'}</option>
                  {skills.map(skill => <option key={skill.id} value={skill.id}>{skill.name}</option>)}
                </select></label>
                <ModelFields label="对话" labels={['API 平台', '聊天模型']} providers={chat.providers} value={chat.selection}
                  onChange={model => editExpert(selected.id, { model })} />
                <label>职责<textarea rows={4} value={selected.role ?? ''} placeholder="这一位专家具体负责什么"
                  onChange={event => editExpert(selected.id, { role: event.target.value })} /></label>
                <label>交付要求<textarea rows={3} value={selected.deliverable ?? ''} placeholder="例如：输出问题清单和修改建议"
                  onChange={event => editExpert(selected.id, { deliverable: event.target.value })} /></label>
                <label className="canvas-tool-check"><input type="checkbox" checked={selected.review ?? false}
                  onChange={event => editExpert(selected.id, { review: event.target.checked })} />完成后暂停，等待我审阅</label>
              </fieldset>
              {badges[selected.id] && <section className="expert-inspector-result">
                <strong>{viewedRun ? '历史结果' : '本次结果'} · {badges[selected.id]}</strong>
                {resultsById[selected.id]?.inputText && <details><summary>查看交给这位专家的文字</summary>
                  <pre>{resultsById[selected.id].inputText}</pre></details>}
                {!viewedRun && pendingReview?.id === selected.id ? <>
                  <textarea aria-label="审阅结果" rows={4} placeholder="完成后可在这里修改结果"
                    value={pendingReview.text} disabled={action.busy} onChange={event => editReview(event.target.value)} />
                  <button type="button" className="primary" disabled={action.busy}
                    onClick={() => void action.run(() => run(true))}>从这里继续</button>
                </> : <textarea aria-label="专家结果" rows={4} readOnly placeholder="完成后在这里查看结果"
                  value={resultsById[selected.id]?.text ?? ''} />}
              </section>}
            </> : selectedId === EXPERT_OUTPUT ? <><strong>输出</strong>
              <pre>{latestOutput || '运行完成后显示最终结果'}</pre></> :
              <><strong>输入</strong><pre>{taskPreview || '在节点中填写任务或连接上游素材'}</pre>
                <span>{references.length} 张参考图 · {files.length} 个文件</span></>}
          </aside>} />
        <NodeError error={action.error} />
      </>}
    </NodeDialog>
      {runAction('运行')}
    </div>
    {data.expertResults?.map(({ name, text }, index) => <details key={index}><summary>{name}</summary><pre>{text}</pre></details>)}
    <NodeError error={action.error} />
  </>
}
