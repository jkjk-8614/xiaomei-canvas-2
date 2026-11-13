import { useMemo, useState } from 'react'
import { useWorkbench } from '../store'
import type { PromptTemplate } from '../types'

function parseTags(raw: string): string[] {
  return raw
    .split(/[\n,，]/)
    .map((s) => s.trim())
    .filter(Boolean)
}

export function PromptsView() {
  const {
    prompts,
    createPromptTemplate,
    updatePromptTemplate,
    deletePromptTemplate,
    applyPromptTemplate,
  } = useWorkbench()

  const [editingId, setEditingId] = useState<string | null>(null)
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [tagsText, setTagsText] = useState('')
  const [query, setQuery] = useState('')
  const [activeTag, setActiveTag] = useState<string>('all')

  const allTags = useMemo(() => {
    const set = new Set<string>()
    for (const p of prompts) {
      for (const t of p.tags) set.add(t)
    }
    return [...set]
  }, [prompts])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return prompts.filter((p) => {
      if (activeTag !== 'all' && !p.tags.includes(activeTag)) return false
      if (!q) return true
      return (
        p.title.toLowerCase().includes(q) ||
        p.body.toLowerCase().includes(q) ||
        p.tags.some((t) => t.toLowerCase().includes(q))
      )
    })
  }, [prompts, query, activeTag])

  function beginEdit(tpl: PromptTemplate) {
    setEditingId(tpl.id)
    setTitle(tpl.title)
    setBody(tpl.body)
    setTagsText(tpl.tags.join(', '))
  }

  function resetForm() {
    setEditingId(null)
    setTitle('')
    setBody('')
    setTagsText('')
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    const payload = {
      title,
      body,
      tags: parseTags(tagsText),
    }
    const ok = editingId
      ? await updatePromptTemplate(editingId, payload)
      : await createPromptTemplate(payload)
    if (ok) resetForm()
  }

  return (
    <div className="split-grid">
      <section className="card">
        <h2>{editingId ? '编辑提示词模板' : '新建提示词模板'}</h2>
        <form onSubmit={handleSubmit} className="stack">
          <label className="field">
            <span>模板标题</span>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="例如：护肤品柔光棚拍主图"
              required
            />
          </label>
          <label className="field">
            <span>提示词正文</span>
            <textarea
              rows={6}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder="填写完整提示词…"
              required
            />
          </label>
          <label className="field">
            <span>标签（逗号或换行分隔）</span>
            <input
              value={tagsText}
              onChange={(e) => setTagsText(e.target.value)}
              placeholder="电商, 护肤, 白底"
            />
          </label>
          <div className="row">
            <button type="submit" className="btn primary">
              {editingId ? '保存修改' : '保存模板'}
            </button>
            {editingId && (
              <button type="button" className="btn" onClick={resetForm}>
                取消编辑
              </button>
            )}
          </div>
        </form>
      </section>

      <section className="card">
        <div className="row between">
          <h2>提示词库（{filtered.length}）</h2>
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索标题、正文或标签…"
          />
        </div>

        {allTags.length > 0 && (
          <div className="chips">
            <button
              type="button"
              className={`btn small ${activeTag === 'all' ? 'primary' : ''}`}
              onClick={() => setActiveTag('all')}
            >
              全部
            </button>
            {allTags.map((t) => (
              <button
                key={t}
                type="button"
                className={`btn small ${activeTag === t ? 'primary' : ''}`}
                onClick={() => setActiveTag(t)}
              >
                {t}
              </button>
            ))}
          </div>
        )}

        {filtered.length === 0 ? (
          <p className="muted">还没有匹配的提示词模板。</p>
        ) : (
          <ul className="task-list">
            {filtered.map((tpl) => (
              <li key={tpl.id} className="task-item">
                <div className="row between">
                  <strong>{tpl.title}</strong>
                  <div className="row">
                    <button
                      type="button"
                      className="btn small primary"
                      onClick={() => applyPromptTemplate(tpl)}
                    >
                      填入生图页
                    </button>
                    <button
                      type="button"
                      className="btn small"
                      onClick={() => beginEdit(tpl)}
                    >
                      编辑
                    </button>
                    <button
                      type="button"
                      className="btn small danger"
                      onClick={() => deletePromptTemplate(tpl.id)}
                    >
                      删除
                    </button>
                  </div>
                </div>
                <p className="prompt-line">{tpl.body}</p>
                {tpl.tags.length > 0 && (
                  <div className="chips">
                    {tpl.tags.map((t) => (
                      <span key={t} className="chip">
                        {t}
                      </span>
                    ))}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
