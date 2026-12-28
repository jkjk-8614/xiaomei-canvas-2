import { useState } from 'react'
import { StoryboardWorkshop } from './StoryboardWorkshop'
import { useWorkbench } from '../../../store'
import { Handle, Position, useReactFlow } from '@xyflow/react'
import {
  IconCheck, IconChevronDown, IconChevronLeft, IconChevronRight, IconCube, IconDoc, IconImageTool,
  IconLink, IconPalette, IconPlus, IconRefresh, IconSliders, IconSparkle, IconTrash, IconUsers,
} from '../../../components/NavIcons'
import type { AdvancedData } from '../graph/CanvasAdvancedNodes'
import { ModelFields, NodeImage, type NodePatch } from '../graph/CanvasNodeTools'
import { CheckField, ChoiceField, TextField } from './storyboardFields'
import { MODE_PLACEHOLDERS, toggle } from './storyboardForm'
import { useCanvasStoryboardState } from './useCanvasStoryboardState'
import { useStoryboardSubjects } from './useStoryboardSubjects'
import { useStoryboardControls } from './useStoryboardControls'
import * as M from './canvasStoryboardModel'
import './CanvasStoryboard.css'

export function CanvasStoryboard({ id, data, patch }: {
  id: string
  data: AdvancedData
  patch: NodePatch
}) {
  const [wide, setWide] = useState(false)
  const flow = useReactFlow()
  function expandWorkshop(open: boolean) {
    setWide(open)
    if (open !== wide) requestAnimationFrame(() => requestAnimationFrame(() => {
      void flow.fitView({ nodes: [{ id }], padding: 0.17, maxZoom: 1, duration: 180 })
    }))
  }
  const pushToast = useWorkbench(state => state.pushToast)
  const canvasStoryboardState = useCanvasStoryboardState({ id, data, patch })
  const manager = Boolean(canvasStoryboardState.mode === 'film')
  const storyboardSubjects = useStoryboardSubjects({ canvasStoryboardState, data })
  const storyboardControls = useStoryboardControls({ canvasStoryboardState, storyboardSubjects, data, id })

  const {
    mode, busy, c, setEditingItemId, setVideoSelectMode, setShowExportMenu, save, promptWired,
    scriptInputId, showUpstream, setShowUpstream, s, hasPlanItems, subjectWired, product, subjectImages,
    linkedSubjects, setShowSubjects, localOnlySubjects, showSubjects, hasCustomSubjectSpec, styleWired,
    styleImages, linkedStyles, localOnlyStyles, grid, meta, setManualGrid, d, update, activeVideoMode,
    picks, editingItem, change, editingIndex, editingPath, selectedIds, hasOutputScript, allPending,
    totalImages, stalePending,
  } = canvasStoryboardState
  const {
    addSubjectFromLocal, addSubjectFromCanvas, removeSubjectImage, pickLocalFiles, addSubject,
    clearSelection,
  } = storyboardSubjects
  const {
    subjectLabel, renderCountControl, renderModeExtraSettings, statusBanner, boardHint,
    renderItemExtraFields, selectedActionLabel, renderExportAndDeliver,
  } = storyboardControls

  return (
    <div className="sb-root">
      {!manager && <>
      {/* 类型切换 */}
      <div className="sb-modes-wrap">
        <div className="sb-modes" role="group" aria-label="选择分镜类型">
          {M.STORYBOARD_MODES.map(m => (
            <button
              key={m.id}
              type="button"
              title={m.description}
              aria-pressed={mode === m.id}
              disabled={busy}
              onClick={() => {
                if (mode !== m.id) {
                  c.setError('')
                  setEditingItemId(null)
                  setVideoSelectMode(false)
                  setShowExportMenu(false)
                  save({ mode: m.id, ratio: m.defaultRatio })
                }
              }}
            >
              {m.shortLabel}
            </button>
          ))}
        </div>
      </div>

      {/* 第一步：输入想法和参考图 */}
      <fieldset disabled={busy} className="sb-inputs">
        {/* 端口 1：想法描述 (prompt) */}
        <div className="sb-port-block">
          <div className="sb-port-head">
            <Handle
              id="prompt"
              type="target"
              position={Position.Left}
              title="可连线接入左侧的对话或文本节点"
              className={`xm-handle sb-port-handle${promptWired ? ' is-linked' : ''}`}
            />
            <label htmlFor={scriptInputId} className="sb-port-name">
              <IconDoc size={13} />
              <span>写下想法</span>
            </label>
            {data.upstreamText ? (
              <button
                type="button"
                className={`sb-pill-tag${showUpstream ? ' is-active' : ''}`}
                aria-expanded={showUpstream}
                onClick={() => setShowUpstream(v => !v)}
              >
                <IconLink size={11} />
                <span>已连上游</span>
              </button>
            ) : promptWired ? (
              <span className="sb-pill-tag is-passive">
                <IconLink size={11} />
                <span>已连线</span>
              </span>
            ) : null}
            <div className="sb-port-actions">
              {s.polishedDraft && (
                <button
                  type="button"
                  className={`sb-text-btn${s.usePolished ? ' is-accent' : ''}`}
                  title="在你的原话和 AI 扩写之间切换"
                  onClick={() => save({ usePolished: !s.usePolished })}
                >
                  {s.usePolished ? '用原话' : '看扩写'}
                </button>
              )}
              <button
                type="button"
                className="sb-text-btn"
                title="让 AI 把简单想法扩写成更具体的画面描述，不会覆盖你的原话"
                onClick={() => void c.plan(true)}
              >
                <IconSparkle size={12} />
                <span>帮我写细</span>
              </button>
            </div>
          </div>
          <div className="sb-port-body">
            {showUpstream && data.upstreamText && (
              <div className="sb-upstream-box nowheel">
                <p>{data.upstreamText}</p>
              </div>
            )}
            <textarea
              id={scriptInputId}
              className="sb-script-input nowheel"
              rows={hasPlanItems ? 2 : 3}
              placeholder={data.upstreamText
                ? '已连入上游内容，可在这里补充额外要求…'
                : MODE_PLACEHOLDERS[mode]}
              value={s.usePolished && s.polishedDraft ? s.polishedDraft : s.rawDraft}
              onChange={e => {
                if (s.usePolished && s.polishedDraft) save({ polishedDraft: e.target.value })
                else save({ rawDraft: e.target.value, usePolished: false })
              }}
            />
          </div>
        </div>

        {/* 端口 2：主角 / 商品参考图 (image) */}
        <div className="sb-port-block">
          <div className="sb-port-head">
            <Handle
              id="image"
              type="target"
              position={Position.Left}
              title={`连入或上传${subjectLabel}，保持每一张画面里的主体一致`}
              className={`xm-handle sb-port-handle${subjectWired ? ' is-linked' : ''}`}
            />
            <span className="sb-port-name">
              {product ? <IconCube size={13} /> : <IconUsers size={13} />}
              <span>{subjectLabel}</span>
            </span>
            <span className="sb-port-meta">
              {subjectImages.length > 0 ? `${subjectImages.length} 张` : '选填'}
            </span>
            <div className="sb-port-actions">
              <button type="button" className="sb-text-btn" onClick={addSubjectFromLocal}>＋ 传图</button>
              {data.pickCanvasImages && (
                <button type="button" className="sb-text-btn" onClick={addSubjectFromCanvas}>选画布</button>
              )}
            </div>
          </div>

          {subjectImages.length > 0 && (
            <div className="sb-thumb-strip">
              {linkedSubjects.map(p => (
                <button
                  key={`link-${p}`}
                  type="button"
                  className="sb-mini-thumb is-linked"
                  title="来自画布连线的参考图"
                  onClick={() => setShowSubjects(v => !v)}
                >
                  <NodeImage path={p} label={subjectLabel} />
                  <span className="sb-mini-badge">连线</span>
                </button>
              ))}
              {localOnlySubjects.map(entry => (
                <button
                  key={`local-${entry.path}`}
                  type="button"
                  className="sb-mini-thumb is-removable"
                  title="点击移除这张参考图"
                  onClick={() => removeSubjectImage(entry.path)}
                >
                  <NodeImage path={entry.path} label={entry.name} />
                  <span className="sb-mini-remove" aria-hidden="true">×</span>
                </button>
              ))}
              <button
                type="button"
                className={`sb-text-btn sb-inline-tune${showSubjects || hasCustomSubjectSpec ? ' is-accent' : ''}`}
                aria-expanded={showSubjects}
                title="可分别给多个角色或商品命名，并指定必须保持一致的外观细节"
                onClick={() => setShowSubjects(v => !v)}
              >
                {showSubjects ? '收起设定' : '外观设定'}
              </button>
            </div>
          )}

          {showSubjects && (
            <div className="sb-inline-drawer">
              <small className="sb-drawer-tip">
                多角色或多商品时，可以分别起名并勾选要固定不变的细节。
              </small>

              {s.subjects.map(sub => {
                const modify = (values: Partial<M.StoryboardSubject>) =>
                  save({ subjects: s.subjects.map(x => x.id === sub.id ? { ...x, ...values } : x) })
                return (
                  <div className="sb-inline-group" key={sub.id}>
                    <div className="sb-inline-group-head">
                      <input
                        className="sb-inline-name"
                        aria-label={`${product ? '商品' : '主角'}名称`}
                        value={sub.name}
                        placeholder={product ? '商品名称' : '角色名称'}
                        onChange={e => modify({ name: e.target.value })}
                      />
                      <button
                        type="button"
                        className="sb-icon-btn"
                        aria-label={`移除${sub.name}`}
                        onClick={() => save({ subjects: s.subjects.filter(x => x.id !== sub.id) })}
                      >
                        <IconTrash size={12} />
                      </button>
                    </div>
                    <input
                      aria-label={`${sub.name}外观特征`}
                      value={sub.description ?? ''}
                      placeholder={product ? '外观材质、包装等不要改变的细节（选填）' : '发型、衣服、五官等外貌特征（选填）'}
                      onChange={e => modify({ description: e.target.value })}
                    />
                    <div className="sb-thumb-strip is-flush">
                      {sub.imagePaths.map(p => (
                        <button
                          key={p}
                          type="button"
                          className="sb-mini-thumb is-removable"
                          title="点击移除"
                          onClick={() => modify({ imagePaths: sub.imagePaths.filter(v => v !== p) })}
                        >
                          <NodeImage path={p} label={sub.name} />
                          <span className="sb-mini-remove" aria-hidden="true">×</span>
                        </button>
                      ))}
                      <button type="button" className="sb-text-btn"
                        onClick={() => void pickLocalFiles(files => modify({ imagePaths: [...new Set([...sub.imagePaths, ...files])] }))}>
                        ＋ 传图
                      </button>
                      {data.pickCanvasImages && (
                        <button type="button" className="sb-text-btn"
                          onClick={() => data.pickCanvasImages?.(sub.imagePaths, 20, imagePaths => modify({ imagePaths }))}>
                          选画布
                        </button>
                      )}
                    </div>
                    <div className="sb-chip-row">
                      {(product ? M.ECOMMERCE_LOCK_OPTIONS : M.SUBJECT_LOCK_OPTIONS).map(o => (
                        <CheckField
                          key={o.value}
                          label={`固定${o.label}`}
                          value={sub.locks.includes(o.value)}
                          onChange={() => modify({ locks: toggle(sub.locks, o.value) })}
                        />
                      ))}
                    </div>
                  </div>
                )
              })}

              <button type="button" className="sb-ghost-btn" onClick={() => addSubject([])}>
                <IconPlus size={12} />
                <span>新增一个{product ? '商品' : '角色'}</span>
              </button>
            </div>
          )}
        </div>

        {/* 端口 3：画风参考图 (image:style) */}
        <div className="sb-port-block">
          <div className="sb-port-head">
            <Handle
              id="image:style"
              type="target"
              position={Position.Left}
              title="连入或上传画风参考图，让整套图片色调和风格保持一致"
              className={`xm-handle sb-port-handle${styleWired ? ' is-linked' : ''}`}
            />
            <span className="sb-port-name">
              <IconPalette size={13} />
              <span>画风图</span>
            </span>
            <span className="sb-port-meta">
              {styleImages.length > 0 ? `${styleImages.length} 张` : '选填'}
            </span>
            <div className="sb-port-actions">
              <button
                type="button"
                className="sb-text-btn"
                onClick={() => void pickLocalFiles(files => save({ localStylePaths: [...new Set([...s.localStylePaths, ...files])] }))}
              >
                ＋ 传图
              </button>
              {data.pickCanvasImages && (
                <button
                  type="button"
                  className="sb-text-btn"
                  onClick={() => data.pickCanvasImages?.(s.localStylePaths, 20, localStylePaths => save({ localStylePaths }))}
                >
                  选画布
                </button>
              )}
            </div>
          </div>

          {styleImages.length > 0 && (
            <div className="sb-thumb-strip">
              {linkedStyles.map(p => (
                <span key={`ls-${p}`} className="sb-mini-thumb is-linked" title="来自画布连线的画风参考图">
                  <NodeImage path={p} label="连线画风图" />
                  <span className="sb-mini-badge">连线</span>
                </span>
              ))}
              {localOnlyStyles.map(p => (
                <button
                  key={`st-${p}`}
                  type="button"
                  className="sb-mini-thumb is-removable"
                  title="点击移除这张画风图"
                  onClick={() => save({ localStylePaths: s.localStylePaths.filter(v => v !== p) })}
                >
                  <NodeImage path={p} label="画风参考图" />
                  <span className="sb-mini-remove" aria-hidden="true">×</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </fieldset>

      {/* 常用 2 项直出（张数 + 画面比例） + 其余低频项折叠 */}
      <div className="sb-section">
        <fieldset disabled={busy} className="sb-quick-area">
          <div className="sb-quick-row">
            {renderCountControl()}
            <ChoiceField
              label="画面比例"
              value={s.ratio}
              choices={M.STORYBOARD_RATIO_OPTIONS}
              onChange={ratio => save({ ratio })}
            />
          </div>

          <details className="sb-fold">
            <summary>
              <IconSliders size={13} />
              <span className="sb-fold-title">更多设置</span>
              <span className="sb-fold-summary">画质、模型与细节</span>
              <span className="sb-fold-chevron" aria-hidden="true">
                <IconChevronDown size={13} />
              </span>
            </summary>
            <div className="sb-fold-body">
              {renderModeExtraSettings()}

              <div className="sb-divider" />

              <div className="sb-grid-2">
                <ChoiceField label="清晰度" value={c.resolution} choices={c.resolutions}
                  onChange={resolution => save({ resolution: resolution as M.StoryboardState['resolution'] })} />
                {c.caps.supportsQuality && (
                  <ChoiceField
                    label="画质"
                    value={s.quality}
                    choices={[
                      { value: 'auto', label: '自动' },
                      { value: 'low', label: '标准' },
                      { value: 'medium', label: '清晰' },
                      { value: 'high', label: '精细' },
                    ]}
                    onChange={quality => save({ quality: quality as M.StoryboardState['quality'] })}
                  />
                )}
                <ChoiceField
                  label="出图方式"
                  value={s.executionMode}
                  choices={M.EXECUTION_MODES}
                  className={c.caps.supportsQuality ? 'sb-span-2' : undefined}
                  onChange={value => save({ executionMode: value as M.StoryboardExecutionMode })}
                />
              </div>

              <div className="sb-fold-foot">
                <small>{M.EXECUTION_MODES.find(o => o.value === s.executionMode)?.hint}</small>
                <CheckField label="一键画图时跳过已画好的图" value={s.skipExisting} onChange={skipExisting => save({ skipExisting })} />
              </div>

              <div className="sb-divider" />

              <ModelFields
                label="写分镜"
                providers={c.chat.providers}
                value={c.chat.selection}
                onChange={textModel => save({ textModel })}
              />
              <ModelFields
                label="画图"
                providers={c.image.providers}
                value={c.image.selection}
                onChange={imageModel => save({ imageModel })}
              />
            </div>
          </details>
        </fieldset>
      </div>

      </>}
      {/* 单一进度 / 错误反馈条 */}
      {statusBanner && <div className="sb-section sb-status-wrap">{statusBanner}</div>}

      {mode === 'film' && <StoryboardWorkshop id={id} data={data} ui={canvasStoryboardState} open={wide} expand={expandWorkshop} />}

      {/* 尚未有分镜时：清晰的第一步入口 */}
      {!manager && !hasPlanItems && (
        <div className="sb-section sb-start-wrap">
          <div className="sb-primary-bar">
            <button
              type="button"
              className="primary sb-main-btn"
              disabled={busy}
              onClick={() => void c.plan()}
            >
              <IconImageTool tool="generate" size={14} />
              <span>生成分镜方案</span>
            </button>
            <button
              type="button"
              className="sb-sub-btn"
              disabled={busy}
              title={grid ? '跳过 AI，直接自己填写 9 格画面描述' : `跳过 AI，自己手动添加第 1 ${meta.unit}`}
              onClick={() => {
                if (grid) {
                  setManualGrid(true)
                  setEditingItemId(d.items[0]?.id ?? null)
                } else {
                  const next = M.createBlankItem(mode, d.items.length, s.subjects.map(sub => sub.id))
                  update({ items: [...d.items, next], activeItemId: next.id })
                  setEditingItemId(next.id)
                }
              }}
            >
              自己写
            </button>
          </div>
          <small className="sb-start-tip">先帮你拆好每张画什么，确认无误后再开始画图</small>
        </div>
      )}

      {/* 已有分镜内容时：清爽画廊 + 单张编辑 + 互斥的选图做视频模式 */}
      {hasPlanItems && !manager && (
        <div className="sb-section sb-board">
          {activeVideoMode ? (
            <div className="sb-video-banner">
              <span>请点选 2 张图：第 1 张作开头，第 2 张作结尾（{picks.length}/2）</span>
              <button type="button" className="sb-text-btn" onClick={() => setVideoSelectMode(false)}>退出</button>
            </div>
          ) : (
            <div className="sb-board-head">
              <div className="sb-board-hint">
                <span>{boardHint}</span>
              </div>
              <div className="sb-board-actions">
                {!grid && (
                  <button
                    type="button"
                    className="sb-text-btn"
                    disabled={busy || d.items.length >= (product ? 20 : 24)}
                    onClick={() => {
                      const next = M.createBlankItem(mode, d.items.length, s.subjects.map(sub => sub.id))
                      update({ items: [...d.items, next], activeItemId: next.id })
                      setEditingItemId(next.id)
                    }}
                  >
                    <IconPlus size={12} />
                    <span>加一张</span>
                  </button>
                )}
                <button
                  type="button"
                  className="sb-text-btn"
                  disabled={busy || !!d.awaitingConfirmItemId}
                  title="重新生成文字分镜方案（已锁定的卡片会保留）"
                  onClick={() => void c.plan()}
                >
                  <IconRefresh size={12} />
                  <span>重新规划</span>
                </button>
              </div>
            </div>
          )}

          {/* 缩略图 3 列画廊 */}
          <div className={`sb-tiles nowheel${grid ? ' is-grid' : ''}${activeVideoMode ? ' is-video-pick' : ''}`}>
            {d.items.map((it, n) => {
              const src = M.getActiveItemImagePath(it)
              const isOpen = editingItem?.id === it.id
              const pickIdx = activeVideoMode ? d.videoPickIds.indexOf(it.id) : -1
              const videoDisabled = activeVideoMode && !src
              return (
                <div
                  key={it.id}
                  className={`sb-tile${isOpen ? ' is-editing' : ''}${!activeVideoMode && it.selected ? ' is-selected' : ''}${pickIdx >= 0 ? ' is-video-picked' : ''}${videoDisabled ? ' is-muted' : ''}${it.stale || it.error ? ' has-warn' : ''}`}
                  data-story-tile={!activeVideoMode && src ? '' : undefined}
                  data-upload-tile-path={!activeVideoMode ? src : undefined}
                >
                  <button
                    type="button"
                    className="sb-tile-main"
                    title={activeVideoMode
                      ? (src ? '点击选作视频开头或结尾' : '这张还没画图，无法选作视频帧')
                      : (it.error || it.staleReason || `第 ${n + 1} ${meta.unit}（点击查看和修改）`)}
                    aria-expanded={activeVideoMode ? undefined : isOpen}
                    aria-pressed={activeVideoMode ? pickIdx >= 0 : undefined}
                    disabled={busy || videoDisabled}
                    onClick={() => {
                      if (activeVideoMode) {
                        if (!src) return
                        update({ videoPickIds: M.toggleVideoPick(d.videoPickIds, it.id) })
                        return
                      }
                      update({ activeItemId: it.id }, false)
                      setEditingItemId(curr => curr === it.id ? null : it.id)
                    }}
                  >
                    {src
                      ? <NodeImage path={src} label={it.title} />
                      : (
                        <span className="sb-tile-text">
                          <strong>{it.title}</strong>
                          {it.prompt.trim() && <small>{it.prompt.trim()}</small>}
                        </span>
                      )}

                    {pickIdx >= 0 ? (
                      <span className="sb-tile-role">{pickIdx === 0 ? '开头' : '结尾'}</span>
                    ) : (
                      <span className="sb-tile-index">
                        {n + 1}
                        {it.locked ? ' · 锁' : ''}
                        {it.error ? ' · 失败' : it.stale ? ' · 待更新' : ''}
                      </span>
                    )}
                  </button>

                  {!activeVideoMode && (
                    <button
                      type="button"
                      className={`sb-tile-pick${it.selected ? ' is-checked' : ''}`}
                      aria-label={it.selected ? `取消勾选第 ${n + 1} ${meta.unit}` : `勾选第 ${n + 1} ${meta.unit}`}
                      aria-pressed={it.selected}
                      disabled={busy}
                      onClick={e => {
                        e.stopPropagation()
                        change(it.id, { selected: !it.selected })
                      }}
                    >
                      <IconCheck size={10} />
                    </button>
                  )}
                </div>
              )
            })}
          </div>

          {/* 视频首尾帧确认条（仅在主动点击「做视频」后出现） */}
          {activeVideoMode && (
            <div className="sb-video-panel">
              <div className="sb-video-slots">
                <div className="sb-video-slot-col">
                  <div className="sb-video-slot">
                    {picks[0]
                      ? <NodeImage path={picks[0].image} label="开头图" />
                      : <span>点选图</span>}
                  </div>
                  <small>开头</small>
                </div>
                <span className="sb-video-arrow" aria-hidden="true">→</span>
                <div className="sb-video-slot-col">
                  <div className="sb-video-slot">
                    {picks[1]
                      ? <NodeImage path={picks[1].image} label="结尾图" />
                      : <span>点选图</span>}
                  </div>
                  <small>结尾</small>
                </div>
              </div>
              <div className="sb-video-actions">
                <button
                  type="button"
                  className="sb-sub-btn"
                  disabled={busy || picks.length < 2}
                  onClick={() => update({ videoPickIds: M.swapVideoPick(d.videoPickIds) })}
                >
                  互换
                </button>
                <button
                  type="button"
                  className="primary sb-main-btn"
                  disabled={busy || picks.length < 2}
                  onClick={() => {
                    data.onFrameVideo?.(
                      id,
                      picks.map(p => p.image),
                      picks.map(p => p.selected.videoPrompt || p.selected.prompt).join('\n'),
                    )
                    setVideoSelectMode(false)
                  }}
                >
                  创建视频节点
                </button>
              </div>
            </div>
          )}

          {/* 原地单张编辑卡（点击缩略图展开，只露核心内容） */}
          {editingItem && (
            <fieldset disabled={busy} className="sb-item-editor">
              <div className="sb-item-editor-head">
                <strong>
                  第 {editingIndex + 1} {meta.unit}
                  {editingItem.locked && <em>已保留</em>}
                </strong>
                <div className="sb-item-editor-tools">
                  <button
                    type="button"
                    className="sb-icon-btn"
                    aria-label="前移一张"
                    title="往前移"
                    disabled={editingIndex <= 0}
                    onClick={() => update(M.reorderDraftItems(d, editingIndex, editingIndex - 1))}
                  >
                    <IconChevronLeft size={13} />
                  </button>
                  <button
                    type="button"
                    className="sb-icon-btn"
                    aria-label="后移一张"
                    title="往后移"
                    disabled={editingIndex < 0 || editingIndex >= d.items.length - 1}
                    onClick={() => update(M.reorderDraftItems(d, editingIndex, editingIndex + 1))}
                  >
                    <IconChevronRight size={13} />
                  </button>
                  {!grid && d.items.length > 1 && (
                    <button
                      type="button"
                      className="sb-icon-btn is-danger"
                      aria-label={`删除第 ${editingIndex + 1} ${meta.unit}`}
                      title="删除这张"
                      onClick={() => {
                        update(M.removeDraftItem(d, editingItem.id))
                        setEditingItemId(null)
                      }}
                    >
                      <IconTrash size={12} />
                    </button>
                  )}
                  <button
                    type="button"
                    className="sb-text-btn"
                    onClick={() => setEditingItemId(null)}
                  >
                    收起
                  </button>
                </div>
              </div>

              {editingPath && (
                <div className="sb-item-preview">
                  <NodeImage path={editingPath} label={editingItem.title} canDrag={data.canDragImage} />
                </div>
              )}

              {mode === 'film' && (
                <div className="sb-item-editor-tools">
                  <button type="button" className="sb-text-btn" onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(editingItem.videoPrompt?.trim() || editingItem.prompt)
                      pushToast({ title: '已复制视频提示词', body: editingItem.title, tone: 'success' })
                    } catch { c.setError('复制失败，请在动态视频描述中手动复制') }
                  }}>复制视频提示词</button>
                  {editingPath && data.onFrameVideo && (
                    <button type="button" className="sb-text-btn"
                      onClick={() => data.onFrameVideo?.(id, [editingPath], editingItem.videoPrompt?.trim() || editingItem.prompt)}>
                      用这张图做视频
                    </button>
                  )}
                </div>
              )}

              {editingItem.stale && (
                <small className="sb-warn-note">{editingItem.staleReason || '前面的图已改动，可以按需重画这张'}</small>
              )}
              {editingItem.error && !c.error && (
                <div className="sb-alert" role="alert"><span>{editingItem.error}</span></div>
              )}

              <TextField
                label="画面内容"
                value={editingItem.prompt}
                rows={3}
                placeholder="描述这一张里的人物、场景、动作和光线…"
                onChange={prompt => change(editingItem.id, { prompt })}
              />

              {editingPath && (
                <>
                  <TextField
                    label="想怎么改（选填）"
                    value={editingItem.revisionNote}
                    placeholder="例如：镜头拉近一点、光线更暖、笑得更开心"
                    onChange={revisionNote => change(editingItem.id, { revisionNote })}
                  />
                  <CheckField
                    label="参考当前这张图微调"
                    value={editingItem.baseOnCurrent}
                    onChange={baseOnCurrent => change(editingItem.id, { baseOnCurrent })}
                  />
                </>
              )}

              <details className="sb-subfold">
                <summary>
                  <span>更多细节（标题、专业字段、锁定）</span>
                  <span className="sb-fold-chevron" aria-hidden="true">
                    <IconChevronDown size={12} />
                  </span>
                </summary>
                {renderItemExtraFields(editingItem)}
              </details>

              <div className="sb-item-editor-foot">
                {editingItem.imageHistory.length > 1 && (
                  <select
                    aria-label="切换历史版本"
                    className="sb-version-select"
                    value={String(editingItem.activeVersionIndex)}
                    onChange={e => update(M.restoreItemVersion(d, editingItem.id, Number(e.target.value)))}
                  >
                    {editingItem.imageHistory.map((_, n) => (
                      <option key={n} value={String(n)}>第 {n + 1} 版</option>
                    ))}
                  </select>
                )}
                <button
                  type="button"
                  className="primary sb-item-gen-btn"
                  disabled={!!d.awaitingConfirmItemId && d.awaitingConfirmItemId !== editingItem.id}
                  onClick={() => void c.generate([editingItem.id])}
                >
                  {editingPath ? '重画这一张' : '画这一张'}
                </button>
              </div>
            </fieldset>
          )}

          {/* 清晰自适应的主操作区（视频选图模式时不重复打扰） */}
          {!activeVideoMode && (
            <>
              {!busy && d.items.some(i => i.status === 'running') ? (
                <button type="button" className="sb-sub-btn sb-fill" onClick={() => void c.syncPending()}>
                  同步上次画图结果
                </button>
              ) : d.awaitingConfirmItemId ? (
                <div className="sb-run-bar">
                  <button
                    type="button"
                    className="sb-sub-btn"
                    disabled={busy}
                    onClick={() => {
                      update({ activeItemId: d.awaitingConfirmItemId }, false)
                      setEditingItemId(d.awaitingConfirmItemId ?? null)
                    }}
                  >
                    查看这张
                  </button>
                  <button type="button" className="primary sb-main-btn" disabled={busy} onClick={c.confirm}>
                    {d.remainingQueueIds?.length ? '满意，画下一张' : '确认完成'}
                  </button>
                </div>
              ) : selectedIds.length > 0 ? (
                <div className="sb-run-bar">
                  <button type="button" className="sb-sub-btn" disabled={busy} onClick={clearSelection}>
                    取消勾选
                  </button>
                  <button
                    type="button"
                    className="primary sb-main-btn"
                    disabled={busy || !hasOutputScript}
                    onClick={() => void c.generate(selectedIds)}
                  >
                    <IconImageTool tool="generate" size={14} />
                    <span>{selectedActionLabel}</span>
                  </button>
                </div>
              ) : allPending.length > 0 ? (
                <>
                  <div className="sb-run-bar">
                    {!!d.remainingQueueIds?.length && (
                      <button
                        type="button"
                        className="sb-sub-btn"
                        disabled={busy}
                        onClick={() => void c.generate(d.remainingQueueIds!, true)}
                      >
                        继续 {d.remainingQueueIds.length} 张
                      </button>
                    )}
                    <button
                      type="button"
                      className="primary sb-main-btn"
                      disabled={busy || !hasOutputScript}
                      onClick={() => void c.generate(allPending)}
                    >
                      <IconImageTool tool="generate" size={14} />
                      <span>{totalImages > 0 ? `画完剩下的 ${allPending.length} 张` : `开始画图（共 ${allPending.length} 张）`}</span>
                    </button>
                  </div>
                  {totalImages > 0 && renderExportAndDeliver(true)}
                </>
              ) : totalImages > 0 ? (
                <>
                  {!!stalePending.length && (
                    <button
                      type="button"
                      className="sb-ghost-btn is-warn"
                      disabled={busy}
                      onClick={() => void c.generate(stalePending)}
                    >
                      前序图有改动，更新受影响的 {stalePending.length} 张
                    </button>
                  )}
                  {renderExportAndDeliver(false)}
                </>
              ) : null}
            </>
          )}
        </div>
      )}
    </div>
  )
}
