import { workflowLabel } from '../workflow/canvasWorkflowRun'
import { useImperativeHandle, type CSSProperties, type Ref } from 'react'
import { createPortal } from 'react-dom'
import { invoke } from '@tauri-apps/api/core'
import { IconTrash } from '../../../components/NavIcons'
import { suggestions, effortNames, predictionKey, type Props } from './codexSession'
import { useCanvasCodexState } from './useCanvasCodexState'
import codexIcon from './codex.svg'
import './CanvasCodex.css'

function IconPlus() {
  return (
    <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <path d="M12 5v14M5 12h14" />
    </svg>
  )
}

function IconHistory() {
  return (
    <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 4v6h6" />
      <path d="M3.51 15a9 9 0 1 0 2.13-9.36L3 10" />
      <path d="M12 7v5l3 2" />
    </svg>
  )
}

function IconClose() {
  return (
    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <path d="M18 6 6 18M6 6l12 12" />
    </svg>
  )
}

function IconBolt() {
  return (
    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <path d="M13 2 4.5 13.5h6.5L10 22l9.5-11.5H13L13 2Z" />
    </svg>
  )
}

function IconRefresh() {
  return (
    <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21 12a9 9 0 1 1-2.64-6.36" />
      <path d="M21 3v6h-6" />
    </svg>
  )
}

function IconChevronRight() {
  return (
    <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="m9 6 6 6-6 6" />
    </svg>
  )
}

function IconChevronLeft() {
  return (
    <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="m15 6-6 6 6 6" />
    </svg>
  )
}

function IconChevronDown() {
  return (
    <svg aria-hidden="true" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="m6 9 6 6 6-6" />
    </svg>
  )
}

function IconCheck() {
  return (
    <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M20 6 9 17l-5-5" />
    </svg>
  )
}

function IconArrowUp() {
  return (
    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 19V5" />
      <path d="m5 12 7-7 7 7" />
    </svg>
  )
}

function IconStop() {
  return (
    <svg aria-hidden="true" width="13" height="13" viewBox="0 0 24 24" fill="currentColor">
      <rect x="5" y="5" width="14" height="14" rx="3" />
    </svg>
  )
}

function IconArrowRightSmall() {
  return (
    <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <path d="M5 12h14" />
      <path d="m13 6 6 6-6 6" />
    </svg>
  )
}

function IconToolCheck() {
  return (
    <svg aria-hidden="true" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
      <path d="M20 6 9 17l-5-5" />
    </svg>
  )
}

function IconToolAlert() {
  return (
    <svg aria-hidden="true" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 8v5" />
      <circle cx="12" cy="16.5" r="0.6" fill="currentColor" />
    </svg>
  )
}

type ReattachImage = ((path: string) => void) | null

export function CanvasCodex({ id, title, handle, run, runWorkflow, selectedImages, reattachImage }: Props & {
  reattachImage: Ref<ReattachImage>
}) {
  const canvasCodexState = useCanvasCodexState({ selectedImages, id, runWorkflow, handle, run })

  const {
    model, levels, choose, effortIndex, effortRatio, maxEffortIndex, host, panelId, close, setHost,
    start, deleting, setHistoryOpen, ready, busy, progress, historyOpen, closePicker, chats, execution,
    setProgress, saveError, persist, deleteError, active, messages, draft, deleteChat, list, trackScroll,
    setDraft, input, error, attachments, suffix, hintId, cached, updateCaret, setAtEnd, setComposing,
    setDismissed, composing, thumbnails, send, triggerRef, isPickerOpen, pickerId, effortLabel,
    setPickerOpen, modelsLoading, pickerRef, pickerMode, isFastestEffort, setPickerMode, loadModels,
    effortSliderId, effortHint, models, effort, session, setError, noSuggestion, setCandidates, waiting,
    predicting, setPredicting, dialog, heading, setPending, whole, pending, approvePending,
    startWorkflow,
  } = canvasCodexState
  useImperativeHandle<ReattachImage, ReattachImage>(reattachImage,
    () => host ? attachments.reattach : null, [host, attachments.reattach])

  function handleEffortChange(nextIndex: number) {
    if (!model || !levels.length) return
    const clamped = Math.max(0, Math.min(levels.length - 1, nextIndex))
    choose(model.model, levels[clamped])
  }

  function handleFastestToggle() {
    if (!model || levels.length <= 1) return
    if (effortIndex === 0) {
      const defaultIdx = Math.max(0, levels.indexOf(model.effort))
      choose(model.model, levels[defaultIdx > 0 ? defaultIdx : 1])
    } else {
      choose(model.model, levels[0])
    }
  }

  const sliderStyle = {
    '--slider-ratio': String(effortRatio),
    '--attr-min': '0',
    '--attr-max': String(Math.max(1, maxEffortIndex)),
    '--control-value': String(effortIndex),
  } as CSSProperties

  return <>
    <button type="button" className={'top-pill-btn' + (host ? ' primary-tint' : '')}
      aria-expanded={!!host} aria-controls={host ? panelId : undefined}
      title={host ? '关闭对话并断开 MCP' : '打开 Codex 并启用当前画布 MCP'}
      onClick={event => {
        if (host) return close()
        setHost(event.currentTarget.closest('.canvas-fullscreen'))
        void start()
      }}>
      <img src={codexIcon} width="17" height="17" alt="" />{host ? 'Codex' : '连接 MCP'}
    </button>
    {host && createPortal(<aside id={panelId} className="xm-codex-panel" aria-label="Codex 对话"
      onKeyDown={event => {
        if (event.key === 'Escape') {
          if (!deleting) setHistoryOpen(false)
        }
        event.stopPropagation()
      }} onPointerDown={event => event.stopPropagation()}>
      <header className="xm-codex-head">
        <span className="xm-codex-avatar">
          <img src={codexIcon} width="26" height="26" alt="" />
        </span>
        <div className="xm-codex-head-meta">
          <div className="xm-codex-head-title">
            <strong>Codex</strong>
            <span className={'xm-codex-status-dot' + (ready ? ' is-ready' : '')} aria-hidden="true" title={ready ? '画布 MCP 已就绪' : '正在连接画布'} />
          </div>
          <small title={title}>{title}</small>
        </div>
        <button type="button" className="xm-codex-icon-btn" aria-label="关闭对话并断开 MCP" title="关闭对话并断开 MCP" onClick={close}>
          <IconClose />
        </button>
      </header>

      <nav className="xm-codex-nav" aria-label="管理对话">
        <button type="button" disabled={busy || !ready || deleting || progress?.status==='running'} onClick={() => void start(undefined, true)}>
          <IconPlus />
          <span>新建对话</span>
        </button>
        <button type="button" disabled={busy || !ready || deleting || progress?.status==='running'} aria-expanded={historyOpen}
          aria-controls={panelId + '-chats'} onClick={() => {
            if (!historyOpen) closePicker()
            setHistoryOpen(open => !open)
          }}>
          <IconHistory />
          <span>历史记录</span>
          {chats.length > 1 && <em className="xm-codex-count">{chats.length}</em>}
        </button>
      </nav>

      {progress && <div className="xm-workflow-progress" role="status" data-status={progress.status}>
        <span>{progress.message}</span>
        {progress.status==='running'
          ? <button type="button" onClick={()=>execution.current?.abort()}>停止工作流</button>
          : <button type="button" aria-label="收起工作流结果" onClick={()=>setProgress(undefined)}>×</button>}
      </div>}
      {saveError && (
        <div className="xm-codex-banner-alert" role="alert">
          <span>{saveError}</span>
          <button type="button" onClick={persist}>重试</button>
        </div>
      )}

      <div hidden={!historyOpen} id={panelId + '-chats'} className="xm-codex-chats">
        {deleteError && <div className="xm-codex-banner-alert" role="alert">{deleteError}</div>}
        {chats.map(chat => {
          const selected = chat.id === active
          const label = selected ? messages.find(m => m.from === 'user')?.text || draft : chat.title
          const title = label?.trim().slice(0, 48) || '新对话'
          return (
            <div className="xm-codex-chat-row" key={chat.id}>
              <button type="button" disabled={deleting} className="xm-codex-chat-item" aria-current={selected ? 'true' : undefined}
                onClick={() => selected ? setHistoryOpen(false) : void start(chat.id)}>
                <div className="xm-codex-chat-item-top">
                  <span className="xm-codex-chat-dot" aria-hidden="true" />
                  <strong>{title}</strong>
                </div>
                <small>{selected ? '当前对话' : new Date(chat.updated).toLocaleString('zh-CN', { dateStyle: 'short', timeStyle: 'short' })}</small>
              </button>
              {(!selected || messages.length > 0 || draft) && (
                <button type="button" className="xm-codex-chat-delete" disabled={deleting || busy || !ready}
                  title="删除对话" aria-label="删除对话" onClick={() => void deleteChat(chat.id, title)}>
                  <IconTrash size={16} />
                </button>
              )}
            </div>
          )
        })}
      </div>

      <div hidden={historyOpen} ref={list} className="xm-codex-history" role="log" aria-label="对话记录" tabIndex={0}
        onScroll={e => { trackScroll(e.currentTarget) }}>
        {!messages.length && (
          <section className="xm-codex-empty">
            <h2>想在画布上做什么？</h2>
            <p>可以先选中右侧节点，再告诉我怎么改。</p>
            <div className="xm-codex-suggestions">
              {suggestions.map(s => (
                <button key={s} type="button" className="xm-codex-suggestion" onClick={() => { setDraft(s); input.current?.focus() }}>
                  <span>{s}</span>
                  <span className="xm-codex-suggestion-arrow" aria-hidden="true"><IconArrowRightSmall /></span>
                </button>
              ))}
            </div>
          </section>
        )}
        {messages.map(m => {
          if (m.from === 'tool') {
            const ok = m.text.startsWith('✓ ')
            const cleanText = ok ? m.text.slice(2) : m.text
            return (
              <div key={m.id} data-from="tool" className={ok ? 'is-ok' : 'is-warn'}>
                <span className="xm-codex-tool-icon" aria-hidden="true">
                  {ok ? <IconToolCheck /> : <IconToolAlert />}
                </span>
                <span>{cleanText}</span>
              </div>
            )
          }
          return <div key={m.id} data-from={m.from}>{m.text}</div>
        })}
        {busy && (
          <div className="xm-codex-thinking" role="status">
            <span className="xm-codex-thinking-dot" aria-hidden="true" />
            <span>Codex 正在处理…</span>
          </div>
        )}
        {error && (
          <div className="xm-codex-inline-alert" role="alert">
            <span>{error}</span>
            {!ready && <button type="button" onClick={() => void start()}>重新连接</button>}
          </div>
        )}
      </div>

      <footer className="xm-codex-footer" hidden={historyOpen}>
        <div className="xm-codex-composer">
          {attachments.tray}
          <div className="xm-codex-editor">
            {suffix && <div className="xm-codex-prediction" id={hintId}>
              <span aria-hidden="true">{draft}</span>{suffix}{!cached?.partial && <kbd title="按 Tab 补全，Esc 忽略">Tab</kbd>}
            </div>}
            <textarea
              onPaste={attachments.paste}
              ref={input}
              rows={2}
              disabled={!ready}
              value={draft}
              maxLength={16000}
              aria-label="发消息给 Codex"
              aria-describedby={suffix ? hintId : undefined}
              placeholder={suffix ? '' : '输入消息、粘贴图片，或选中画布图片和视频…'}
              onFocus={e => updateCaret(e.currentTarget)}
              onBlur={() => { setAtEnd(false); setComposing(false) }}
              onSelect={e => updateCaret(e.currentTarget)}
              onCompositionStart={() => setComposing(true)}
              onCompositionEnd={() => setComposing(false)}
              onChange={e => {
                setDismissed(undefined)
                updateCaret(e.currentTarget)
                setDraft(e.target.value)
              }}
              onKeyDown={e => {
                if (composing || e.nativeEvent.isComposing || e.keyCode === 229) return
                if (suffix && e.key === 'Escape') {
                  e.preventDefault()
                  e.stopPropagation()
                  setDismissed(thumbnails)
                } else if (suffix && !cached?.partial && e.key === 'Tab' && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey
                  && e.currentTarget.selectionStart === draft.length) {
                  e.preventDefault()
                  // A consumed suggestion must not suppress prediction for the new draft.
                  setCandidates([])
                  setDraft(draft + suffix)
                } else if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  void send()
                }
              }}
            />
          </div>
          <div className="xm-codex-composer-bar">
            <button
              ref={triggerRef}
              type="button"
              className={'xm-codex-picker-trigger' + (isPickerOpen ? ' is-open' : '')}
              aria-expanded={isPickerOpen}
              aria-controls={pickerId}
              disabled={busy}
              title={model ? `${model.name} · 推理：${effortLabel}` : '选择 Codex 模型与推理强度'}
              onClick={() => isPickerOpen ? closePicker() : setPickerOpen(true)}
            >
              <span className="xm-codex-picker-model">
                {model?.name || (modelsLoading ? '加载模型…' : '默认模型')}
              </span>
              {model && levels.length > 0 && (
                <span className="xm-codex-picker-effort">{effortLabel}</span>
              )}
              <span className="xm-codex-picker-chevron" aria-hidden="true">
                <IconChevronDown />
              </span>
            </button>

            <div
              ref={pickerRef}
              id={pickerId}
              hidden={!isPickerOpen}
              className="xm-codex-picker-popover"
              aria-label="模型与推理强度设置"
            >
              {pickerMode === 'effort' ? (
                <div className="xm-codex-picker-effort-view">
                  <div className="xm-codex-picker-top">
                    <button
                      type="button"
                      className={'xm-codex-picker-action' + (isFastestEffort ? ' is-active' : '')}
                      disabled={!model || levels.length <= 1 || busy}
                      aria-pressed={isFastestEffort}
                      aria-label={isFastestEffort ? '恢复默认推理档位' : '切到最快档位'}
                      title={isFastestEffort ? '已是最快档，点击恢复默认档位' : '一键切到最快响应（最低推理）'}
                      onClick={handleFastestToggle}
                    >
                      <IconBolt />
                    </button>

                    <div className="xm-codex-picker-summary">
                      <strong className="xm-codex-picker-level">{effortLabel}</strong>
                      <button
                        type="button"
                        className="xm-codex-model-switch"
                        disabled={busy}
                        onClick={() => setPickerMode('model')}
                      >
                        <span>{model?.name || (modelsLoading ? '正在加载模型…' : '选择模型')}</span>
                        <IconChevronRight />
                      </button>
                    </div>

                    <button
                      type="button"
                      className={'xm-codex-picker-action' + (modelsLoading ? ' is-spinning' : '')}
                      disabled={modelsLoading || busy}
                      aria-label="刷新可用模型列表"
                      title="刷新可用模型列表"
                      onClick={() => loadModels()}
                    >
                      <IconRefresh />
                    </button>
                  </div>

                  {levels.length > 1 ? (
                    <div className="xm-codex-slider-block">
                      <label className="xm-codex-sr-only" htmlFor={effortSliderId}>
                        推理强度
                      </label>
                      <div className="xm-codex-slider-shell" style={sliderStyle}>
                        <div className="xm-codex-slider-track" aria-hidden="true">
                          <div className="xm-codex-slider-fill" />
                          <div className="xm-codex-slider-dots">
                            {levels.map((lv, index) => {
                              const pos = maxEffortIndex > 0 ? index / maxEffortIndex : 0
                              const passed = index < effortIndex
                              const currentDot = index === effortIndex
                              return (
                                <span
                                  key={lv}
                                  className={
                                    'xm-codex-slider-dot' +
                                    (passed ? ' is-passed' : '') +
                                    (currentDot ? ' is-current' : '')
                                  }
                                  style={{ '--dot-pos': String(pos) } as CSSProperties}
                                />
                              )
                            })}
                          </div>
                        </div>
                        <input
                          id={effortSliderId}
                          type="range"
                          className="xm-codex-slider-input"
                          min={0}
                          max={maxEffortIndex}
                          step={1}
                          value={effortIndex}
                          disabled={busy}
                          aria-valuetext={`推理强度 ${effortLabel}，${effortHint}`}
                          onChange={e => handleEffortChange(Number(e.target.value))}
                        />
                      </div>
                      <div className="xm-codex-slider-scale">
                        <button
                          type="button"
                          className="xm-codex-scale-end"
                          disabled={busy || effortIndex === 0}
                          onClick={() => handleEffortChange(0)}
                        >
                          {effortNames[levels[0]] ?? levels[0]}
                        </button>
                        <span className="xm-codex-slider-hint">{effortHint}</span>
                        <button
                          type="button"
                          className="xm-codex-scale-end"
                          disabled={busy || effortIndex === maxEffortIndex}
                          onClick={() => handleEffortChange(maxEffortIndex)}
                        >
                          {effortNames[levels[maxEffortIndex]] ?? levels[maxEffortIndex]}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="xm-codex-slider-empty">
                      {modelsLoading
                        ? '正在读取 Codex 可用模型…'
                        : model
                          ? '当前模型使用固定推理强度'
                          : '暂未获取到可用模型，可点击右上角刷新'}
                    </div>
                  )}
                </div>
              ) : (
                <div className="xm-codex-picker-model-view">
                  <div className="xm-codex-model-head">
                    <button
                      type="button"
                      className="xm-codex-picker-action"
                      aria-label="返回推理强度滑块"
                      onClick={() => setPickerMode('effort')}
                    >
                      <IconChevronLeft />
                    </button>
                    <strong>选择模型</strong>
                    <button
                      type="button"
                      className={'xm-codex-picker-action' + (modelsLoading ? ' is-spinning' : '')}
                      disabled={modelsLoading || busy}
                      aria-label="刷新可用模型列表"
                      title="刷新可用模型列表"
                      onClick={() => loadModels()}
                    >
                      <IconRefresh />
                    </button>
                  </div>
                  <div className="xm-codex-model-list">
                    {models.length === 0 ? (
                      <div className="xm-codex-slider-empty">
                        {modelsLoading ? '正在加载可用模型…' : '暂无可用模型，请点击右上角刷新'}
                      </div>
                    ) : (
                      models.map(item => {
                        const selected = item.model === model?.model
                        const nextEffort = effort && item.levels.includes(effort) ? effort : item.effort
                        const defaultEffortName = effortNames[item.effort] ?? item.effort
                        return (
                          <button
                            key={item.model}
                            type="button"
                            className={'xm-codex-model-option' + (selected ? ' is-selected' : '')}
                            aria-pressed={selected}
                            onClick={() => {
                              choose(item.model, nextEffort)
                              closePicker()
                              triggerRef.current?.focus()
                            }}
                          >
                            <div className="xm-codex-model-option-main">
                              <div className="xm-codex-model-option-title">
                                <span>{item.name}</span>
                                {item.default && <em className="xm-codex-model-badge">默认</em>}
                              </div>
                              <small>
                                {item.levels.length > 1
                                  ? `${item.levels.length} 档推理 · 默认 ${defaultEffortName}`
                                  : `默认推理：${defaultEffortName || '标准'}`}
                              </small>
                            </div>
                            <span className="xm-codex-model-check" aria-hidden="true">
                              {selected && <IconCheck />}
                            </span>
                          </button>
                        )
                      })
                    )}
                  </div>
                </div>
              )}
            </div>

            {busy ? (
              <button
                type="button"
                className="xm-codex-send-btn is-stop"
                aria-label="停止回复"
                title="停止回复"
                onClick={() => void invoke('canvas_codex_interrupt', { id: session.current }).catch(e => setError(String(e)))}
              >
                <IconStop />
              </button>
            ) : (
              <button
                type="button"
                className="xm-codex-send-btn"
                aria-label="发送"
                title="发送（Enter）"
                disabled={(!draft.trim() && !attachments.urls.length) || !ready || attachments.blocked}
                onClick={() => void send()}
              >
                <IconArrowUp />
              </button>
            )}
          </div>
        </div>
        <small className="xm-codex-foot-note">
          {noSuggestion ? (
            <button type="button" className="xm-codex-retry" onClick={() => {
              setCandidates([])
              input.current?.focus()
            }}>暂无建议，重新预测</button>
          ) : waiting ? '正在预测下一句…' : ready ? '对话保存在本机，生成前需确认。' : '正在连接画布…'}
          <label title="自动将最近对话、草稿和所选图片的缩略图发送给当前模型预测下一句，可能消耗额度">
            <input type="checkbox" checked={predicting} onChange={e => {
              setPredicting(e.target.checked)
              setCandidates([])
              setDismissed(undefined)
              localStorage.setItem(predictionKey, e.target.checked ? 'on' : 'off')
              input.current?.focus()
            }} />AI 预测
          </label>
        </small>
      </footer>

      <dialog ref={dialog} className="canvas-codex" aria-labelledby={heading}
        onClose={() => { if (!dialog.current?.open) setPending(undefined) }}>
        <h2 id={heading}>{whole ? '确认运行整套工作流' : 'Codex 请求运行节点'}</h2>
        {pending && <>
          {whole ? <p>共 {pending.length} 个节点，按依赖顺序自动执行，可能产生费用。仅授权本次工作流，失败后停止后续步骤。缺少方案时会调用分析模型，专家协作与分镜将跳过逐项审阅。</p> :
          <p>将运行{pending.length === 1 ? '「' + String(pending[0].data.title || pending[0].type) + '」' : pending.length + ' 个生图节点'}及所需的上游节点。确认后，本次对话中的后续节点将自动运行，可能产生费用。切换对话或断开连接后需重新确认。</p>}
          <pre>{pending.map((node, i) => (pending.length > 1 ? (i + 1) + '. ' : '') + (whole ? workflowLabel(node) : String(node.data.userPrompt || node.data.extraPrompt || node.data.title || node.type))).join('\n\n')}</pre>
          <footer>
            <button type="button" className="btn" onClick={() => dialog.current?.close()}>取消</button>
            <button type="button" className="btn primary" onClick={() => {
              if (!approvePending()) return
              setPending(undefined)
              dialog.current?.close()
              if (whole) startWorkflow(pending)
              else pending.forEach(run)
            }}>确认运行</button>
          </footer>
        </>}
      </dialog>
    </aside>, host)}
  </>
}
