import { DoubaoDispatchPicker } from '../providers/DoubaoDispatchPicker'
import { useEffect, useMemo, useState } from 'react'
import { api } from '../../api'
import { modelDisplayName, FLOW_IMAGE_RATIOS, canvasImageOptions, imageModelsForProvider, providerDisplayName, supportsNanoBanana3Output } from '../../providerCapabilities'
import { ProviderSelectOptions } from '../../components/ProviderSelectOptions'
import { useWorkbench } from '../../store'
import type { TaskStatus } from '../../types'
import { ImageOutputFormatPicker } from '../canvas/paint/CanvasPaintControls'
import { mergePromptTemplates } from '../prompts/promptLibraryData'
import { sortPromptTemplates, usePromptLibraryPrefs } from '../prompts/promptLibraryPrefs'

const FLOW_RATIOS = new Map<string, string>(FLOW_IMAGE_RATIOS.map(key => {
  const [w, h] = key.split(':').map(Number)
  const scale = Math.ceil(1024 / Math.max(w, h))
  return [`${w * scale}x${h * scale}`, key] as const
}))
const SIZE_OPTIONS = ['1024x1024', '1536x1024', '1024x1536', '512x512']

const isReferenceImage = (path: string) => /\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(path)

const STATUS_LABEL: Record<TaskStatus, string> = {
  queued: '排队中',
  running: '生成中',
  succeeded: '已完成',
  failed: '失败',
  cancelled: '已取消',
}

export function GenerateView() {
  const {
    providers: allProviders,
    tasks,
    prompts,
    assets,
    draft,
    imageCache,
    canvasPreviewCache,
    ensureCanvasPreview,
    patchDraft,
    pushToast,
    submitDraftTask,
    cancelTask,
    retryTask,
    setTab,
    pickImageFiles,
  } = useWorkbench()

  const imageOptions = canvasImageOptions(allProviders, { providerId: draft.providerId, model: draft.model })
  const providers = imageOptions.providers
  const activeAssets = assets.filter((a) => a.deletedAt === null && isReferenceImage(a.path))

  const [refInput, setRefInput] = useState('')
  const [submitting, setSubmitting] = useState(false)

  // A typed model is a selection, not a new catalog entry. Keep the input editable.
  const activeProvider = allProviders.find((p) => p.id === imageOptions.selection.providerId)
  const availableModels = activeProvider ? imageModelsForProvider(activeProvider) : []
  const selectedModel = imageOptions.selection.model
  const sizes = activeProvider?.transport === 'flow' ? [...FLOW_RATIOS.keys()] : SIZE_OPTIONS

  function handleProviderChange(providerId: string) {
    const next = allProviders.find((p) => p.id === providerId)
    const compatibleSize = next?.transport === 'flow' ? FLOW_RATIOS.has(draft.size) : SIZE_OPTIONS.includes(draft.size)
    patchDraft({
      providerId,
      ...(!compatibleSize ? { size: '1024x1024' } : {}),
      model: canvasImageOptions(next ? [next] : []).selection.model,
    })
  }

  function addReferencePath() {
    const trimmed = refInput.trim()
    if (!trimmed) return
    if (!isReferenceImage(trimmed)) {
      pushToast({ title: '无法添加参考图', body: '请选择 PNG、JPEG、WebP、GIF、BMP 或 AVIF 图片。', tone: 'error' })
      return
    }
    if (!draft.referencePaths.includes(trimmed)) {
      patchDraft({ referencePaths: [...draft.referencePaths, trimmed] })
    }
    setRefInput('')
  }

  function removeReferencePath(target: string) {
    patchDraft({
      referencePaths: draft.referencePaths.filter((p) => p !== target),
    })
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setSubmitting(true)
    await submitDraftTask()
    setSubmitting(false)
  }

  const recentTasks = useMemo(() => tasks.filter(t => t.kind !== 'video').slice(0, 8), [tasks])

  useEffect(() => {
    for (const task of recentTasks) {
      for (const path of task.resultPaths) void ensureCanvasPreview(path)
    }
  }, [recentTasks, ensureCanvasPreview])

  const prefs = usePromptLibraryPrefs()
  const availablePrompts = sortPromptTemplates(
    mergePromptTemplates(prompts, 'all', prefs.builtinFavoriteIds),
    prefs.templateOrder,
  )

  return (
    <div className="split-grid">
      <section className="card">
        <div className="row between">
          <h2>新建生图任务</h2>
          <div className="segmented">
            <button
              type="button"
              className={draft.kind === 'text2image' ? 'active' : ''}
              onClick={() => patchDraft({ kind: 'text2image' })}
            >
              文生图
            </button>
            <button
              type="button"
              className={draft.kind === 'image2image' ? 'active' : ''}
              onClick={() => patchDraft({ kind: 'image2image' })}
            >
              图生图
            </button>
          </div>
        </div>

        {providers.length === 0 ? (
          <div className="empty-box">
            <p>还没有可用的 API 平台。</p>
            {draft.kind === 'image2image' && draft.referencePaths.length > 0 && (
              <p role="status">已加入 {draft.referencePaths.length} 张参考图。添加平台后可继续使用这些参考图。</p>
            )}
            <button type="button" className="btn primary" onClick={() => setTab('settings')}>
              前往设置添加平台
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="stack">
            <div className="two-col">
              <label className="field">
                <span>API 平台</span>
                <select
                  value={activeProvider?.id ?? ''}
                  onChange={(e) => handleProviderChange(e.target.value)}
                >
                  <ProviderSelectOptions
                    providers={providers}
                    renderLabel={(p) => `${providerDisplayName(p)}${p.transport !== 'http' || p.hasKey ? '' : '（未设密钥）'}`}
                  />
                </select>
              </label>

              <label className="field">
                <span>模型</span>
                {availableModels.length > 0 ? (
                  <select
                    value={selectedModel}
                    onChange={(e) => patchDraft({ model: e.target.value })}
                  >
                    {availableModels.map((m) => (
                      <option key={m} value={m}>
                        {modelDisplayName(activeProvider?.transport, m)}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    value={draft.model}
                    onChange={(e) => patchDraft({ model: e.target.value })}
                    placeholder="请先在设置页为该平台添加或拉取模型"
                    required
                  />
                )}
              </label>
            </div>

            {activeProvider?.transport === 'doubao_cli' && (
              <DoubaoDispatchPicker value={draft.doubaoDispatchModel} onChange={doubaoDispatchModel => patchDraft({ doubaoDispatchModel })} />
            )}

            {supportsNanoBanana3Output(activeProvider, selectedModel) && (
              <ImageOutputFormatPicker value={draft.outputFormat} onChange={outputFormat => patchDraft({ outputFormat })} />
            )}

            <label className="field">
              <div className="row between">
                <span>提示词</span>
                {availablePrompts.length > 0 && (
                  <select
                    value=""
                    onChange={(e) => {
                      const chosen = availablePrompts.find((p) => p.id === e.target.value)
                      if (chosen) patchDraft({ prompt: chosen.body })
                    }}
                  >
                    <option value="">从提示词库套用模板…</option>
                    {availablePrompts.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.title}
                      </option>
                    ))}
                  </select>
                )}
              </div>
              <textarea
                rows={5}
                value={draft.prompt}
                onChange={(e) => patchDraft({ prompt: e.target.value })}
                placeholder="描述画面主体、光影、材质与构图…"
                required
              />
            </label>

            <div className="two-col">
              <label className="field">
                <span>{activeProvider?.transport === 'flow' ? '画面比例' : '尺寸'}</span>
                <select
                  value={draft.size}
                  onChange={(e) => patchDraft({ size: e.target.value })}
                >
                  {!sizes.includes(draft.size) && <option value={draft.size}>{draft.size}</option>}
                  {sizes.map((s) => (
                    <option key={s} value={s}>
                      {activeProvider?.transport === 'flow' ? FLOW_RATIOS.get(s) : s}
                    </option>
                  ))}
                </select>
              </label>

              <label className="field">
                <span>生成张数</span>
                <input
                  type="number"
                  min={1}
                  max={4}
                  value={draft.n}
                  onChange={(e) =>
                    patchDraft({ n: Math.max(1, Math.min(4, Number(e.target.value) || 1)) })
                  }
                />
              </label>
            </div>

            {draft.kind === 'image2image' && (
              <div className="field">
                <div className="row between">
                  <span>参考图本地路径（至少 1 张，支持中文路径）</span>
                  {activeAssets.length > 0 && (
                    <select
                      value=""
                      onChange={(e) => {
                        const val = e.target.value
                        if (val && !draft.referencePaths.includes(val)) {
                          patchDraft({ referencePaths: [...draft.referencePaths, val] })
                        }
                      }}
                    >
                      <option value="">从素材库选取参考图…</option>
                      {activeAssets.map((a) => (
                        <option key={a.id} value={a.path}>
                          {a.name}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
                <div className="row">
                  <input
                    value={refInput}
                    onChange={(e) => setRefInput(e.target.value)}
                    placeholder="例如：D:\素材\商品原图.png"
                  />
                  <button type="button" className="btn" onClick={addReferencePath}>
                    添加
                  </button>
                  <button
                    type="button"
                    className="btn primary"
                    onClick={async () => {
                      const picked = await pickImageFiles(true)
                      if (picked.length === 0) return
                      const merged = [...draft.referencePaths]
                      for (const p of picked) {
                        if (!merged.includes(p)) merged.push(p)
                      }
                      patchDraft({ referencePaths: merged })
                    }}
                  >
                    选择本地图片…
                  </button>
                </div>
                {draft.referencePaths.length > 0 && (
                  <ul className="ref-list">
                    {draft.referencePaths.map((p) => (
                      <li key={p}>
                        <span className="mono">{p}</span>
                        <button
                          type="button"
                          className="btn small"
                          onClick={() => removeReferencePath(p)}
                        >
                          移除
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            <button type="submit" className="btn primary" disabled={submitting}>
              {submitting ? '提交中…' : '加入生成队列'}
            </button>
          </form>
        )}
      </section>

      <section className="card">
        <div className="row between">
          <h2>最近任务队列</h2>
          <button type="button" className="btn small" onClick={() => setTab('history')}>
            查看全部历史
          </button>
        </div>
        {recentTasks.length === 0 ? (
          <p className="muted">暂无任务，提交后会按 FIFO 顺序在后台执行。</p>
        ) : (
          <ul className="nx-task-list">
            {recentTasks.map((t) => (
              <li key={t.id} className="task-item">
                <div className="row between">
                  <span className={`badge status-${t.status}`}>{STATUS_LABEL[t.status]}</span>
                  <span className="muted mono">
                    {t.model} · 尝试 {t.attempts} 次
                  </span>
                </div>
                <p className="prompt-line">{t.prompt}</p>
                {t.error && <p className="error-line">{t.error}</p>}
                {t.resultPaths.length > 0 && (
                  <div className="thumb-row">
                    {t.resultPaths.map((p) => {
                      const thumbUrl = canvasPreviewCache[p]?.url ?? imageCache[p]
                      return thumbUrl ? (
                        <img key={p} src={thumbUrl} alt={t.prompt} className="thumb" decoding="async" />
                      ) : (
                        <span key={p} className="mono muted">
                          {p}
                        </span>
                      )
                    })}
                  </div>
                )}
                <div className="row">
                  {!!t.svgPaths?.length && (
                    <button type="button" className="btn small" onClick={() => {
                      void api.saveCanvasFiles(t.svgPaths ?? []).catch(error => {
                        pushToast({ title: '保存 SVG 失败', body: String(error), tone: 'error' })
                      })
                    }}>
                      下载分层 SVG
                    </button>
                  )}
                  {(t.status === 'queued' || t.status === 'running') && (
                    <button
                      type="button"
                      className="btn small"
                      onClick={() => cancelTask(t.id)}
                    >
                      取消
                    </button>
                  )}
                  {(t.status === 'failed' || t.status === 'cancelled') && (
                    <button
                      type="button"
                      className="btn small primary"
                      onClick={() => retryTask(t.id)}
                    >
                      重试
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
