import { useState } from 'react'
import { canvasChatOptions } from '../../providerCapabilities'
import { ProviderSelectOptions } from '../../components/ProviderSelectOptions'
import { useWorkbench } from '../../store'
import { DeepSeekWorkbench } from './DeepSeekWorkbench'

export function DeepSeekView() {
  const [mode, setMode] = useState<'workbench' | 'standard'>('workbench')
  const pendingSession = useWorkbench(s => s.pendingChatSessionId)
  if (pendingSession && mode === 'standard') setMode('workbench')
  if (mode === 'workbench') {
    return <DeepSeekWorkbench onStandardMode={() => setMode('standard')} />
  }
  return <StandardChatPanel onWorkbench={() => setMode('workbench')} />
}

function StandardChatPanel({ onWorkbench }: { onWorkbench: () => void }) {
  const {
    providers: allProviders,
    skills,
    imageCache,
    pickImageFiles,
    ensureImageUrl,
    createSkill,
    deleteSkill,
    pushToast,
    runMultimodalChat,
  } = useWorkbench()

  const [choice, setChoice] = useState({ providerId: '', model: '' })
  const { providers, selection } = canvasChatOptions(allProviders, { providerId: choice.providerId })
  const [systemPrompt, setSystemPrompt] = useState(
    skills[0]?.systemPrompt ?? '你是资深电商视觉与提示词策划专家。',
  )
  const [userPrompt, setUserPrompt] = useState('')
  const [imagePaths, setImagePaths] = useState<string[]>([])
  const [reply, setReply] = useState('')
  const [busy, setBusy] = useState(false)
  const [showSkills, setShowSkills] = useState(false)

  const [skillName, setSkillName] = useState('')
  const [skillDesc, setSkillDesc] = useState('')
  const [skillPrompt, setSkillPrompt] = useState('')

  const selectedProvider =
    providers.find((p) => p.id === selection.providerId)
  const availableModels = selectedProvider?.models ?? []

  const model = choice.providerId === selection.providerId && (!availableModels.length || availableModels.includes(choice.model))
    ? choice.model
    : selection.model
  const setModel = (value: string) => setChoice({ providerId: selection.providerId ?? '', model: value })

  async function handleSend(e: React.FormEvent) {
    e.preventDefault()
    if (!selectedProvider) return
    const resolved = canvasChatOptions([selectedProvider], { providerId: selectedProvider.id, model }).selection
    if (!resolved.model) {
      pushToast({ title: '模型不可用', body: '请输入对话或视觉模型名。', tone: 'error' })
      return
    }
    setBusy(true)
    const res = await runMultimodalChat({
      providerId: selectedProvider.id,
      model: resolved.model,
      systemPrompt,
      userPrompt,
      imagePaths,
    })
    setBusy(false)
    if (res) {
      setReply(res.reply)
    }
  }

  async function handleCreateSkill(e: React.FormEvent) {
    e.preventDefault()
    const created = await createSkill({
      name: skillName,
      description: skillDesc,
      systemPrompt: skillPrompt,
    })
    if (created) {
      setSkillName('')
      setSkillDesc('')
      setSkillPrompt('')
    }
  }

  return (
    <div className="desktop-chat">
      <header className="desktop-page-heading">
        <div><h1>DeepSeek</h1><p className="muted">智能对话 · 标准模式</p></div>
        <div className="row">
          <button type="button" className="btn" onClick={onWorkbench}>返回工作台</button>
          <button type="button" className="btn" aria-expanded={showSkills} onClick={() => setShowSkills((open) => !open)}>Skill 技能包库</button>
        </div>
      </header>
      <div className={`split-grid desktop-chat-panels ${showSkills ? 'show-skills' : ''}`}>
      <section className="card">
        <h2>智能对话</h2>

        <form onSubmit={handleSend} className="stack">
          <div className="two-col">
            <label className="field">
              <span>API 平台</span>
              <select
                value={selectedProvider?.id ?? ''}
                onChange={(e) => setChoice({ providerId: e.target.value, model: '' })}
              >
                <ProviderSelectOptions providers={providers} />
              </select>
            </label>

            <label className="field">
              <span>模型</span>
              {availableModels.length > 0 ? (
                <select value={model} onChange={(e) => setModel(e.target.value)}>
                  {availableModels.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  placeholder="输入对话或视觉模型名"
                  required
                />
              )}
            </label>
          </div>

          <label className="field">
            <div className="row between">
              <span>系统提示词（设定身份、规则和输出格式）</span>
              <select
                value=""
                onChange={(e) => {
                  const s = skills.find((item) => item.id === e.target.value)
                  if (s) setSystemPrompt(s.systemPrompt)
                }}
              >
                <option value="">套用 Skill 库…</option>
                {skills.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <textarea
              rows={3}
              value={systemPrompt}
              onChange={(e) => setSystemPrompt(e.target.value)}
            />
          </label>

          <div className="field">
            <div className="row between">
              <span>参考图片（{imagePaths.length} 张）</span>
              <div className="row">
                <button
                  type="button"
                  className="btn small primary"
                  onClick={async () => {
                    const picked = await pickImageFiles(true)
                    for (const p of picked) {
                      void ensureImageUrl(p)
                    }
                    setImagePaths((curr) => [
                      ...curr,
                      ...picked.filter((p) => !curr.includes(p)),
                    ])
                  }}
                >
                  ＋ 选择本地参考图…
                </button>
                {imagePaths.length > 0 && (
                  <button
                    type="button"
                    className="btn small"
                    onClick={() => setImagePaths([])}
                  >
                    清空图片
                  </button>
                )}
              </div>
            </div>
            {imagePaths.length > 0 && (
              <div className="thumb-row">
                {imagePaths.map((p, idx) => (
                  <div key={p} className="chat-ref-thumb" title={p}>
                    {imageCache[p] ? (
                      <img src={imageCache[p]} alt={`图${idx + 1}`} />
                    ) : (
                      <span className="mono">图{idx + 1}</span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <label className="field">
            <span>用户要求</span>
            <textarea
              rows={3}
              value={userPrompt}
              onChange={(e) => setUserPrompt(e.target.value)}
              placeholder="例如：把图1的相框换成图2的相框，其他不变"
              required
            />
          </label>

          <button type="submit" className="btn dark-run" disabled={busy || !selectedProvider || !userPrompt.trim()}>
            {busy ? '正在运行分析…' : '▷ 运行对话'}
          </button>
        </form>

        {reply && (
          <div className="field" style={{ marginTop: 12 }}>
            <span>输出内容</span>
            <textarea
              rows={10}
              value={reply}
              onChange={(e) => setReply(e.target.value)}
            />
          </div>
        )}
      </section>

      {showSkills && <section className="card">
        <h2>Skill 技能包库（{skills.length}）</h2>
        <form onSubmit={handleCreateSkill} className="stack">
          <div className="two-col">
            <label className="field">
              <span>Skill 名称</span>
              <input
                value={skillName}
                onChange={(e) => setSkillName(e.target.value)}
                placeholder="例如：木质相框材质替换专家"
                required
              />
            </label>
            <label className="field">
              <span>用途简述</span>
              <input
                value={skillDesc}
                onChange={(e) => setSkillDesc(e.target.value)}
                placeholder="对比参考图并输出替换提示词"
              />
            </label>
          </div>
          <label className="field">
            <span>Skill 系统指令</span>
            <textarea
              rows={3}
              value={skillPrompt}
              onChange={(e) => setSkillPrompt(e.target.value)}
              placeholder="设定身份、规则和输出格式…"
              required
            />
          </label>
          <button type="submit" className="btn primary">
            安装 / 保存新 Skill
          </button>
        </form>

        <ul className="nx-task-list">
          {skills.map((s) => (
            <li key={s.id} className="task-item">
              <div className="row between">
                <strong>{s.name}</strong>
                <div className="row">
                  <button
                    type="button"
                    className="btn small primary"
                    onClick={() => setSystemPrompt(s.systemPrompt)}
                  >
                    套用
                  </button>
                  <button
                    type="button"
                    className="btn small danger"
                    onClick={() => deleteSkill(s.id)}
                  >
                    删除
                  </button>
                </div>
              </div>
              {s.description && <p className="muted">{s.description}</p>}
              <p className="prompt-line">{s.systemPrompt}</p>
            </li>
          ))}
        </ul>
      </section>}
      </div>
    </div>
  )
}
