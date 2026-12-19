import { useEffect, useId, useState } from 'react'
import { Handle, Position, useNodeConnections, useUpdateNodeInternals } from '@xyflow/react'
import { api } from '../api'
import {
  IconCheck,
  IconChevronDown,
  IconChevronLeft,
  IconChevronRight,
  IconCube,
  IconDoc,
  IconDownload,
  IconImageTool,
  IconLink,
  IconPalette,
  IconPlus,
  IconRefresh,
  IconSliders,
  IconSparkle,
  IconTrash,
  IconUsers,
  IconVideoCam,
  IconX,
} from '../components/NavIcons'
import type { AdvancedData } from './CanvasAdvancedNodes'
import { CanvasMagneticAddButton } from './CanvasMagneticAddButton'
import { ModelFields, NodeImage, NumberField, type NodePatch } from './CanvasNodeTools'
import * as M from './canvasStoryboardModel'
import { useStoryboard } from './useStoryboard'
import './CanvasStoryboard.css'

type Option = string | { value: string; label: string }

function ChoiceField({ label, value, choices, onChange, className }: {
  label: string
  value: string | undefined
  choices: readonly Option[]
  onChange: (v: string) => void
  className?: string
}) {
  return (
    <label className={className}>
      <span>{label}</span>
      <select value={value ?? ''} onChange={e => onChange(e.target.value)}>
        {choices.map(option => typeof option === 'string'
          ? <option key={option}>{option}</option>
          : <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    </label>
  )
}

function CheckField({ label, value, onChange, className }: {
  label: string
  value: boolean | undefined
  onChange: (v: boolean) => void
  className?: string
}) {
  return (
    <label className={`sb-check${className ? ` ${className}` : ''}`}>
      <input type="checkbox" checked={!!value} onChange={e => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  )
}

function TextField({ label, value, onChange, rows = 0, placeholder, className }: {
  label: string
  value: string | undefined
  onChange: (v: string) => void
  rows?: number
  placeholder?: string
  className?: string
}) {
  return (
    <label className={className}>
      <span>{label}</span>
      {rows
        ? <textarea className="nowheel" rows={rows} value={value ?? ''} placeholder={placeholder} onChange={e => onChange(e.target.value)} />
        : <input value={value ?? ''} placeholder={placeholder} onChange={e => onChange(e.target.value)} />}
    </label>
  )
}

function toggle<T>(arr: T[], value: T) {
  return arr.includes(value) ? arr.filter(v => v !== value) : [...arr, value]
}

function formatModeSummary(s: M.StoryboardState): string {
  const exec = M.EXECUTION_MODES.find(o => o.value === s.executionMode)?.label ?? '连贯'
  if (s.mode === 'comic') {
    const a = s.modes.comic.settings
    return `${a.pageCount} 页 · ${a.defaultLayout} · ${s.ratio} · ${s.resolution} · ${exec}`
  }
  if (s.mode === 'film') {
    const a = s.modes.film.settings
    return `${a.shotCount} 镜 · ${a.targetDuration}s · ${s.ratio} · ${s.resolution} · ${exec}`
  }
  if (s.mode === 'picture_book') {
    const a = s.modes.picture_book.settings
    return `${a.pageCount} 页 · ${a.ageRange} · ${s.ratio} · ${s.resolution} · ${exec}`
  }
  if (s.mode === 'ecommerce') {
    const a = s.modes.ecommerce.settings
    const deliverable = M.ECOMMERCE_DELIVERABLES.find(o => o.value === a.deliverableType)?.label ?? '详情页'
    return `${a.itemCount} 屏 · ${deliverable} · ${s.ratio} · ${s.resolution} · ${exec}`
  }
  const a = s.modes.grid9.settings
  return `9 帧 · ${a.lockCameraAndBg ? '锁机位' : '自由机位'} · ${s.ratio} · ${s.resolution} · ${exec}`
}

export function CanvasStoryboard({ id, data, patch, onAddOutput }: {
  id: string
  data: AdvancedData
  patch: NodePatch
  onAddOutput?: (x: number, y: number, sourceHandle?: string) => void
}) {
  const c = useStoryboard(data, patch)
  const updateNodeInternals = useUpdateNodeInternals()
  const targetConnections = useNodeConnections({ id, handleType: 'target' })
  const sourceConnections = useNodeConnections({ id, handleType: 'source' })
  const scriptInputId = useId()
  const { state: s, draft: d, change, save, update, progress } = c
  const { mode, modes } = s
  const meta = M.STORYBOARD_MODE_MAP[mode]
  const busy = !!progress
  const grid = mode === 'grid9'
  const product = mode === 'ecommerce'

  const [showUpstream, setShowUpstream] = useState(false)
  const [showSubjects, setShowSubjects] = useState(false)
  const [editingItemId, setEditingItemId] = useState<string | null>(null)
  const [manualGrid, setManualGrid] = useState(false)

  const linkedSubjects = data.connected?.image ?? []
  const linkedStyles = data.connected?.['image:style'] ?? []
  const promptWired = targetConnections.some(conn => conn.targetHandle === 'prompt') || Boolean(data.upstreamText)
  const subjectWired = targetConnections.some(conn => conn.targetHandle === 'image') || linkedSubjects.length > 0
  const styleWired = targetConnections.some(conn => conn.targetHandle === 'image:style') || linkedStyles.length > 0
  const promptOutWired = sourceConnections.some(conn => conn.sourceHandle === 'prompt')
  const imageOutWired = sourceConnections.some(conn => conn.sourceHandle === 'image')
  const boundSubjectPathSet = new Set(s.subjects.flatMap(sub => sub.imagePaths))
  const unlinkedLinkedSubjects = linkedSubjects.filter(p => !boundSubjectPathSet.has(p))
  const boundSubjectEntries = (() => {
    const seen = new Set<string>()
    const entries: { key: string; path: string; name: string; isLinked: boolean }[] = []
    for (const sub of s.subjects) {
      for (const p of sub.imagePaths) {
        if (seen.has(p)) continue
        seen.add(p)
        entries.push({ key: `${sub.id}-${p}`, path: p, name: sub.name, isLinked: linkedSubjects.includes(p) })
      }
    }
    return entries
  })()
  const subjectImages = [...new Set([...linkedSubjects, ...s.subjects.flatMap(sub => sub.imagePaths)])]
  const styleImages = [...new Set([...linkedStyles, ...s.localStylePaths])]
  const localOnlyStyles = s.localStylePaths.filter(p => !linkedStyles.includes(p))

  const hasPlanItems = grid
    ? Boolean(d.lastPlannedAt || manualGrid || d.items.some(i => i.prompt.trim() || i.imageHistory.length > 0))
    : d.items.length > 0

  const editingItem = editingItemId ? d.items.find(i => i.id === editingItemId) : undefined
  const editingIndex = editingItem ? d.items.findIndex(i => i.id === editingItem.id) : -1
  const editingPath = M.getActiveItemImagePath(editingItem)

  const totalImages = M.getOrderedOutputImages(d).length
  const hasOutputScript = d.items.some(i => i.prompt.trim())
  const picks = d.videoPickIds.flatMap(key => {
    const selected = d.items.find(i => i.id === key)
    const image = M.getActiveItemImagePath(selected)
    return image && selected ? [{ image, selected }] : []
  })
  const pending = (scope: 'all' | 'selected' | 'stale') => M.computePendingItemIds(d, scope, s.skipExisting).targetIds
  const allPending = pending('all')
  const selectedPending = pending('selected')
  const stalePending = pending('stale')
  const gridPath = grid && d.gridPreviewSignature === M.getGrid9SlotSignature(d.items) ? d.gridPreviewPath : undefined

  useEffect(() => {
    const raf = requestAnimationFrame(() => updateNodeInternals(id))
    return () => cancelAnimationFrame(raf)
  }, [id, mode, showUpstream, showSubjects, editingItemId, hasPlanItems, d.items.length, totalImages, updateNodeInternals])

  const setSettings = (values: Partial<M.StoryboardModeSettings>) => update({ settings: { ...d.settings, ...values } })

  function addSubject(paths: string[]) {
    const sub = M.createStoryboardSubject((product ? '商品' : '主体') + (s.subjects.length + 1), mode, paths)
    save({
      subjects: [...s.subjects, sub],
      modes: Object.fromEntries(M.STORYBOARD_MODES.map(({ id: key }) => [key, {
        ...modes[key],
        items: modes[key].items.map(i => ({ ...i, subjectIds: [...i.subjectIds, sub.id] })),
      }])) as M.StoryboardState['modes'],
    })
    setShowSubjects(true)
  }

  async function pickLocalFiles(onPicked: (files: string[]) => void) {
    try {
      const files = await api.pickImageFiles(true)
      if (files.length) onPicked(files)
    } catch (e) {
      c.setError(String(e))
    }
  }

  function addSubjectFromLocal() {
    void pickLocalFiles(files => {
      if (s.subjects.length === 0) {
        addSubject(files)
      } else {
        const first = s.subjects[0]
        const nextPaths = [...new Set([...first.imagePaths, ...files])]
        save({ subjects: s.subjects.map((sub, idx) => idx === 0 ? { ...sub, imagePaths: nextPaths } : sub) })
      }
    })
  }

  function addSubjectFromCanvas() {
    const current = s.subjects[0]?.imagePaths ?? []
    data.pickCanvasImages?.(current, 20, result => {
      if (!result.length && s.subjects.length === 0) return
      if (s.subjects.length === 0) {
        addSubject(result)
      } else {
        save({ subjects: s.subjects.map((sub, idx) => idx === 0 ? { ...sub, imagePaths: result } : sub) })
      }
    })
  }

  function renderModeSettings() {
    if (mode === 'comic') {
      const a = modes.comic.settings
      return (
        <div className="sb-grid-2">
          <NumberField label="页数" value={a.pageCount} min={1} max={24} onChange={pageCount => setSettings({ pageCount })} />
          <ChoiceField label="分格布局" value={a.defaultLayout} choices={M.COMIC_LAYOUTS} onChange={defaultLayout => setSettings({ defaultLayout })} />
          <ChoiceField label="阅读顺序" value={a.readingOrder} choices={M.COMIC_READING_ORDERS}
            onChange={readingOrder => setSettings({ readingOrder } as M.ComicSettings)} className="sb-span-2" />
          <CheckField label="接续上一话剧情" value={a.continuePrevious}
            onChange={continuePrevious => setSettings({ continuePrevious })} className="sb-span-2" />
          {a.continuePrevious && (
            <TextField label="前情摘要" value={a.previousSummary} rows={2} className="sb-span-2"
              placeholder="简述上一话结尾与人物状态"
              onChange={previousSummary => setSettings({ previousSummary })} />
          )}
        </div>
      )
    }
    if (mode === 'film') {
      const a = modes.film.settings
      return (
        <div className="sb-grid-2">
          <NumberField label="镜头数" value={a.shotCount} min={1} max={24} onChange={shotCount => setSettings({ shotCount })} />
          <NumberField label="目标时长（秒）" value={a.targetDuration} min={2} max={600} onChange={targetDuration => setSettings({ targetDuration })} />
        </div>
      )
    }
    if (mode === 'picture_book') {
      const a = modes.picture_book.settings
      return (
        <div className="sb-grid-2">
          <NumberField label="页数" value={a.pageCount} min={1} max={24} onChange={pageCount => setSettings({ pageCount })} />
          <ChoiceField label="阅读年龄" value={a.ageRange} choices={M.BOOK_AGE_RANGES} onChange={ageRange => setSettings({ ageRange })} />
          <ChoiceField label="旁白长度" value={a.narrationLength} choices={M.BOOK_NARRATION_LENGTHS}
            onChange={narrationLength => setSettings({ narrationLength } as M.PictureBookSettings)} className="sb-span-2" />
          <CheckField label="生成无字插画" value={a.wordless} onChange={wordless => setSettings({ wordless })} className="sb-span-2" />
        </div>
      )
    }
    if (product) {
      const a = modes.ecommerce.settings
      return (
        <div className="sb-grid-2">
          <NumberField label="画面数" value={a.itemCount} min={1} max={20} onChange={itemCount => setSettings({ itemCount })} />
          <ChoiceField label="用途" value={a.deliverableType} choices={M.ECOMMERCE_DELIVERABLES}
            onChange={deliverableType => setSettings({ deliverableType } as M.EcommerceSettings)} />
          <TextField label="目标人群" value={a.targetAudience} placeholder="例如：25–35 岁通勤女性" className="sb-span-2"
            onChange={targetAudience => setSettings({ targetAudience })} />
          <TextField label="已确认卖点" value={a.confirmedPoints} rows={2} placeholder="仅填写已核实的参数与卖点" className="sb-span-2"
            onChange={confirmedPoints => setSettings({ confirmedPoints })} />
        </div>
      )
    }
    const a = modes.grid9.settings
    return (
      <div className="sb-grid-2">
        <TextField label="起始状态" value={a.startState} placeholder="第 1 帧画面" onChange={startState => setSettings({ startState })} />
        <TextField label="结束状态" value={a.endState} placeholder="第 9 帧画面" onChange={endState => setSettings({ endState })} />
        <TextField label="动作变化" value={a.motionChange} placeholder="描述连贯变化过程" className="sb-span-2"
          onChange={motionChange => setSettings({ motionChange })} />
        <CheckField label="固定机位与背景" value={a.lockCameraAndBg}
          onChange={lockCameraAndBg => setSettings({ lockCameraAndBg })} className="sb-span-2" />
      </div>
    )
  }

  function renderItemExtraFields(item: M.StoryboardItem) {
    const edit = (values: Partial<M.StoryboardItem>) => change(item.id, values)
    return (
      <div className="sb-subfold-body">
        <div className="sb-chip-row">
          <CheckField label="引用画风" value={item.useStyleRef} onChange={useStyleRef => edit({ useStyleRef })} />
          {s.subjects.map(sub => (
            <CheckField key={sub.id} label={sub.name} value={item.subjectIds.includes(sub.id)}
              onChange={() => edit({ subjectIds: toggle(item.subjectIds, sub.id) })} />
          ))}
        </div>

        {mode === 'comic' && (
          <div className="sb-stack-sm">
            <ChoiceField label="本页布局" value={item.panelLayout} choices={M.COMIC_LAYOUTS}
              onChange={panelLayout => edit({ panelLayout })} />
            {item.panels?.map((panel, n) => {
              const modify = (values: Partial<M.StoryboardComicPanel>) =>
                edit({ panels: item.panels?.map(p => p.id === panel.id ? { ...p, ...values } : p) })
              return (
                <div key={panel.id} className="sb-inline-group">
                  <div className="sb-inline-group-head">
                    <span>第 {n + 1} 格</span>
                    <button type="button" className="sb-icon-btn" aria-label={`删除第 ${n + 1} 格`}
                      onClick={() => edit({ panels: item.panels?.filter(p => p.id !== panel.id) })}>
                      <IconTrash size={12} />
                    </button>
                  </div>
                  <TextField label="动作" value={panel.action} onChange={action => modify({ action })} />
                  <div className="sb-grid-2">
                    <TextField label="说话人" value={panel.speaker} onChange={speaker => modify({ speaker })} />
                    <TextField label="对白" value={panel.dialogue} onChange={dialogue => modify({ dialogue })} />
                  </div>
                </div>
              )
            })}
            <button type="button" className="sb-ghost-btn"
              onClick={() => edit({ panels: [...(item.panels ?? []), M.createComicPanel()] })}>
              <IconPlus size={12} /><span>添加分格</span>
            </button>
          </div>
        )}

        {mode === 'film' && (
          <div className="sb-stack-sm">
            <div className="sb-grid-2">
              <ChoiceField label="景别" value={item.shotSize} choices={M.FILM_SHOT_SIZES} onChange={shotSize => edit({ shotSize })} />
              <ChoiceField label="机位" value={item.cameraAngle} choices={M.FILM_CAMERA_ANGLES} onChange={cameraAngle => edit({ cameraAngle })} />
              <ChoiceField label="运镜" value={item.cameraMove} choices={M.FILM_CAMERA_MOVES} onChange={cameraMove => edit({ cameraMove })} />
              <NumberField label="时长（秒）" value={item.duration ?? 4} min={0.5} max={120} step={0.5}
                onChange={duration => edit({ duration })} />
              <TextField label="起始状态" value={item.startState} onChange={startState => edit({ startState })} />
              <TextField label="结束状态" value={item.endState} onChange={endState => edit({ endState })} />
            </div>
            <TextField label="主体动作" value={item.subjectAction} onChange={subjectAction => edit({ subjectAction })} />
            <TextField label="视频提示词" value={item.videoPrompt} rows={2} onChange={videoPrompt => edit({ videoPrompt })} />
          </div>
        )}

        {mode === 'picture_book' && (
          <div className="sb-stack-sm">
            <div className="sb-grid-2">
              <ChoiceField label="排版留白" value={item.textMargin} choices={M.BOOK_MARGINS} onChange={textMargin => edit({ textMargin })} />
              <CheckField label="跨页构图" value={item.isSpread} onChange={isSpread => edit({ isSpread })} className="sb-align-end" />
            </div>
            <TextField label="旁白" value={item.narration} rows={2} onChange={narration => edit({ narration })} />
          </div>
        )}

        {product && (
          <div className="sb-grid-2">
            <TextField label="主标题" value={item.headline} onChange={headline => edit({ headline })} />
            <TextField label="卖点" value={item.sellingPoint} onChange={sellingPoint => edit({ sellingPoint })} />
            <TextField label="场景" value={item.scene} onChange={scene => edit({ scene })} />
            <TextField label="证明画面" value={item.proofVisual} onChange={proofVisual => edit({ proofVisual })} />
            <TextField label="待补充信息" value={item.missingInfo} className="sb-span-2" onChange={missingInfo => edit({ missingInfo })} />
          </div>
        )}

        {grid && (
          <TextField label="动作阶段" value={item.motionPhase} onChange={motionPhase => edit({ motionPhase })} />
        )}
      </div>
    )
  }

  const subjectLabel = product ? '商品图' : '主体图'
  const statusBanner = progress ? (
    <div className="sb-status" role="status">
      <span className="sb-status-dot" aria-hidden="true" />
      <strong>{data.upstreamWaitingLabel || progress}</strong>
      <button type="button" className="sb-text-btn is-danger" onClick={c.cancel}>停止</button>
    </div>
  ) : c.error ? (
    <div className="sb-alert" role="alert">
      <span>{c.error}</span>
      <button type="button" className="sb-icon-btn" aria-label="关闭错误提示" onClick={() => c.setError('')}>
        <IconX size={12} />
      </button>
    </div>
  ) : null

  return (
    <div className="sb-root">
      {/* 五模式分段栏 */}
      <div className="sb-modes-wrap">
        <div className="sb-modes" role="group" aria-label="分镜创作类型">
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
                  save({ mode: m.id, ratio: m.defaultRatio })
                }
              }}
            >
              {m.shortLabel}
            </button>
          ))}
        </div>
      </div>

      {/* 具名左侧输入区：3 个端口语义一目了然 */}
      <fieldset disabled={busy} className="sb-inputs">
        {/* 端口 1：脚本输入 (prompt) */}
        <div className="sb-port-block">
          <div className="sb-port-head">
            <Handle
              id="prompt"
              type="target"
              position={Position.Left}
              title="输入脚本或需求文本（可连接智能对话或提示词节点）"
              className={`xm-handle sb-port-handle${promptWired ? ' is-linked' : ''}`}
            />
            <label htmlFor={scriptInputId} className="sb-port-name">
              <IconDoc size={13} />
              <span>脚本</span>
            </label>
            {data.upstreamText ? (
              <button
                type="button"
                className={`sb-pill-tag${showUpstream ? ' is-active' : ''}`}
                aria-expanded={showUpstream}
                onClick={() => setShowUpstream(v => !v)}
              >
                <IconLink size={11} />
                <span>上游已连</span>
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
                  title="切换使用润色稿或原稿"
                  onClick={() => save({ usePolished: !s.usePolished })}
                >
                  {s.usePolished ? '用润色稿' : '用原稿'}
                </button>
              )}
              <button
                type="button"
                className="sb-text-btn"
                title="用分析模型润色当前脚本，保留原稿"
                onClick={() => void c.plan(true)}
              >
                <IconSparkle size={12} />
                <span>润色</span>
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
                ? '已接入上游文本，可在此补充细节要求…'
                : product
                  ? '描述商品特点、场景和广告需求…'
                  : '输入故事梗概，或从左侧「脚本」口接入智能对话…'}
              value={s.usePolished && s.polishedDraft ? s.polishedDraft : s.rawDraft}
              onChange={e => {
                if (s.usePolished && s.polishedDraft) save({ polishedDraft: e.target.value })
                else save({ rawDraft: e.target.value, usePolished: false })
              }}
            />
          </div>
        </div>

        {/* 端口 2：主体 / 商品参考图 (image) */}
        <div className="sb-port-block">
          <div className="sb-port-head">
            <Handle
              id="image"
              type="target"
              position={Position.Left}
              title={`输入${subjectLabel}（连线或从画布/本地添加）`}
              className={`xm-handle sb-port-handle${subjectWired ? ' is-linked' : ''}`}
            />
            <span className="sb-port-name">
              {product ? <IconCube size={13} /> : <IconUsers size={13} />}
              <span>{subjectLabel}</span>
            </span>
            <span className="sb-port-meta">
              {subjectImages.length > 0 ? `${subjectImages.length} 张` : '可选'}
            </span>
            <div className="sb-port-actions">
              {data.pickCanvasImages && (
                <button type="button" className="sb-text-btn" onClick={addSubjectFromCanvas}>画布</button>
              )}
              <button type="button" className="sb-text-btn" onClick={addSubjectFromLocal}>本地</button>
              <button
                type="button"
                className={`sb-text-btn${showSubjects || s.subjects.length ? ' is-accent' : ''}`}
                aria-expanded={showSubjects}
                onClick={() => setShowSubjects(v => !v)}
              >
                锁定{s.subjects.length ? `·${s.subjects.length}` : ''}
              </button>
            </div>
          </div>

          {subjectImages.length > 0 && !showSubjects && (
            <div className="sb-thumb-strip">
              {unlinkedLinkedSubjects.map(p => (
                <button
                  key={`link-${p}`}
                  type="button"
                  className="sb-mini-thumb is-linked"
                  title="连线图片：点击绑定为锁定主体"
                  onClick={() => addSubject([p])}
                >
                  <NodeImage path={p} label={subjectLabel} />
                  <span className="sb-mini-badge">连</span>
                </button>
              ))}
              {boundSubjectEntries.map(entry => (
                <button
                  key={entry.key}
                  type="button"
                  className={`sb-mini-thumb${entry.isLinked ? ' is-linked' : ''}`}
                  title={`${entry.name}${entry.isLinked ? '（已连线）' : ''}：点击编辑锁定设置`}
                  onClick={() => setShowSubjects(true)}
                >
                  <NodeImage path={entry.path} label={entry.name} />
                  {entry.isLinked && <span className="sb-mini-badge">连</span>}
                </button>
              ))}
            </div>
          )}

          {showSubjects && (
            <div className="sb-inline-drawer">
              {linkedSubjects.length > 0 && (
                <div className="sb-linked-bind">
                  <span>已连线图片（点选绑为独立{product ? '商品' : '主体'}）：</span>
                  <div className="sb-thumb-strip is-flush">
                    {linkedSubjects.map(p => (
                      <button key={p} type="button" className="sb-mini-thumb" title={`绑定为${product ? '商品' : '主体'}`}
                        onClick={() => addSubject([p])}>
                        <NodeImage path={p} label="连线参考图" />
                        <span className="sb-mini-badge">＋</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {s.subjects.map(sub => {
                const modify = (values: Partial<M.StoryboardSubject>) =>
                  save({ subjects: s.subjects.map(x => x.id === sub.id ? { ...x, ...values } : x) })
                return (
                  <div className="sb-inline-group" key={sub.id}>
                    <div className="sb-inline-group-head">
                      <input
                        className="sb-inline-name"
                        aria-label={`${product ? '商品' : '主体'}名称`}
                        value={sub.name}
                        placeholder={product ? '商品名称' : '角色/主体名称'}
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
                      aria-label={`${sub.name}特征描述`}
                      value={sub.description ?? ''}
                      placeholder={product ? '外观材质、包装与不可变更细节…' : '发型、服饰、体型等外貌特征…'}
                      onChange={e => modify({ description: e.target.value })}
                    />
                    <div className="sb-thumb-strip is-flush">
                      {sub.imagePaths.map(p => (
                        <button
                          key={p}
                          type="button"
                          className="sb-mini-thumb"
                          title="点击移除此参考图"
                          onClick={() => modify({ imagePaths: sub.imagePaths.filter(v => v !== p) })}
                        >
                          <NodeImage path={p} label={sub.name} />
                          <span className="sb-mini-badge">×</span>
                        </button>
                      ))}
                      {data.pickCanvasImages && (
                        <button type="button" className="sb-text-btn"
                          onClick={() => data.pickCanvasImages?.(sub.imagePaths, 20, imagePaths => modify({ imagePaths }))}>
                          ＋画布
                        </button>
                      )}
                      <button type="button" className="sb-text-btn"
                        onClick={() => void pickLocalFiles(files => modify({ imagePaths: [...new Set([...sub.imagePaths, ...files])] }))}>
                        ＋本地
                      </button>
                    </div>
                    <div className="sb-chip-row">
                      {(product ? M.ECOMMERCE_LOCK_OPTIONS : M.SUBJECT_LOCK_OPTIONS).map(o => (
                        <CheckField
                          key={o.value}
                          label={`锁定${o.label}`}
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
                <span>添加{product ? '商品' : '主体'}设定</span>
              </button>
            </div>
          )}
        </div>

        {/* 端口 3：画风参考 (image:style) */}
        <div className="sb-port-block">
          <div className="sb-port-head">
            <Handle
              id="image:style"
              type="target"
              position={Position.Left}
              title="输入画风参考图（统一色调、笔触与构图风格）"
              className={`xm-handle sb-port-handle${styleWired ? ' is-linked' : ''}`}
            />
            <span className="sb-port-name">
              <IconPalette size={13} />
              <span>画风</span>
            </span>
            <span className="sb-port-meta">
              {styleImages.length > 0 ? `${styleImages.length} 张` : '可选'}
            </span>
            <div className="sb-port-actions">
              {data.pickCanvasImages && (
                <button
                  type="button"
                  className="sb-text-btn"
                  onClick={() => data.pickCanvasImages?.(s.localStylePaths, 20, localStylePaths => save({ localStylePaths }))}
                >
                  画布
                </button>
              )}
              <button
                type="button"
                className="sb-text-btn"
                onClick={() => void pickLocalFiles(files => save({ localStylePaths: [...new Set([...s.localStylePaths, ...files])] }))}
              >
                本地
              </button>
            </div>
          </div>

          {styleImages.length > 0 && (
            <div className="sb-thumb-strip">
              {linkedStyles.map(p => (
                <span key={`ls-${p}`} className="sb-mini-thumb is-linked" title="来自画布连线的画风参考">
                  <NodeImage path={p} label="连线画风图" />
                  <span className="sb-mini-badge">连</span>
                </span>
              ))}
              {localOnlyStyles.map(p => (
                <button
                  key={`st-${p}`}
                  type="button"
                  className="sb-mini-thumb"
                  title="点击移除画风参考图"
                  onClick={() => save({ localStylePaths: s.localStylePaths.filter(v => v !== p) })}
                >
                  <NodeImage path={p} label="画风参考图" />
                  <span className="sb-mini-badge">×</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </fieldset>

      {/* 原地渐进披露：参数与模型（一行摘要，按需展开，绝无弹窗） */}
      <div className="sb-section">
        <details className="sb-fold">
          <summary>
            <IconSliders size={13} />
            <span className="sb-fold-title">参数</span>
            <span className="sb-fold-summary">{formatModeSummary(s)}</span>
            <span className="sb-fold-chevron" aria-hidden="true">
              <IconChevronDown size={13} />
            </span>
          </summary>
          <fieldset disabled={busy} className="sb-fold-body">
            {renderModeSettings()}

            <div className="sb-divider" />

            <ModelFields
              label="分析"
              providers={c.chat.providers}
              value={c.chat.selection}
              onChange={textModel => save({ textModel })}
            />
            <ModelFields
              label="生图"
              providers={c.image.providers}
              value={c.image.selection}
              onChange={imageModel => save({ imageModel })}
            />
            <div className="sb-grid-2">
              <ChoiceField label="画幅" value={s.ratio} choices={M.STORYBOARD_RATIOS} onChange={ratio => save({ ratio })} />
              <ChoiceField label="分辨率" value={c.resolution} choices={c.resolutions}
                onChange={resolution => save({ resolution: resolution as M.StoryboardState['resolution'] })} />
              {c.caps.supportsQuality && (
                <ChoiceField
                  label="质量"
                  value={s.quality}
                  choices={[
                    { value: 'auto', label: '自动' },
                    { value: 'low', label: '低' },
                    { value: 'medium', label: '中' },
                    { value: 'high', label: '高' },
                  ]}
                  onChange={quality => save({ quality: quality as M.StoryboardState['quality'] })}
                />
              )}
              <ChoiceField
                label="生成方式"
                value={s.executionMode}
                choices={M.EXECUTION_MODES}
                className={c.caps.supportsQuality ? undefined : 'sb-span-2'}
                onChange={value => save({ executionMode: value as M.StoryboardExecutionMode })}
              />
            </div>
            <div className="sb-fold-foot">
              <small>{M.EXECUTION_MODES.find(o => o.value === s.executionMode)?.hint}</small>
              <CheckField label="跳过已有成图" value={s.skipExisting} onChange={skipExisting => save({ skipExisting })} />
            </div>
          </fieldset>
        </details>
      </div>

      {/* 单一进度 / 错误反馈条 */}
      {statusBanner && <div className="sb-section sb-status-wrap">{statusBanner}</div>}

      {/* 尚未有分镜时：单一主操作 */}
      {!hasPlanItems && (
        <div className="sb-section sb-primary-bar">
          <button
            type="button"
            className="primary sb-main-btn"
            disabled={busy}
            onClick={() => void c.plan()}
          >
            <IconImageTool tool="generate" size={14} />
            <span>生成分镜</span>
          </button>
          <button
            type="button"
            className="sb-sub-btn"
            disabled={busy}
            title={grid ? '直接手动填写九帧分镜' : `跳过 AI 规划，手动添加一${meta.unit}`}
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
            手动
          </button>
        </div>
      )}

      {/* 已有分镜内容时：原地画廊 + 原地单镜编辑 + 批量出图 + 交付 */}
      {hasPlanItems && (
        <div className="sb-section sb-board">
          <div className="sb-board-head">
            <div className="sb-board-title">
              <strong>{meta.label}</strong>
              <span>
                {totalImages}/{d.items.length} {meta.unit}
                {mode === 'film' ? ` · ${M.getModeTotalDuration(modes.film)}s` : ''}
              </span>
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
                  <span>加一{meta.unit}</span>
                </button>
              )}
              <button
                type="button"
                className="sb-text-btn"
                disabled={busy || !!d.awaitingConfirmItemId}
                title="重新规划未锁定的分镜项"
                onClick={() => void c.plan()}
              >
                <IconRefresh size={12} />
                <span>重规划</span>
              </button>
            </div>
          </div>

          <div className={`sb-tiles nowheel${grid ? ' is-grid' : ''}`}>
            {d.items.map((it, n) => {
              const src = M.getActiveItemImagePath(it)
              const isOpen = editingItem?.id === it.id
              const pickIdx = d.videoPickIds.indexOf(it.id)
              return (
                <div
                  key={it.id}
                  className={`sb-tile${isOpen ? ' is-editing' : ''}${it.selected ? ' is-selected' : ''}${it.stale || it.error ? ' has-warn' : ''}`}
                  data-story-tile=""
                  data-upload-tile-path={src}
                >
                  <button
                    type="button"
                    className="sb-tile-main"
                    title={it.error || it.staleReason || `${it.title}（点击展开编辑）`}
                    aria-expanded={isOpen}
                    disabled={busy}
                    onClick={() => {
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
                    <span className="sb-tile-index">
                      {n + 1}
                      {it.locked ? ' · 锁' : ''}
                      {pickIdx === 0 ? ' · 首' : pickIdx === 1 ? ' · 尾' : ''}
                      {it.error ? ' · 错' : it.stale ? ' · 改' : ''}
                    </span>
                  </button>
                  <button
                    type="button"
                    className={`sb-tile-pick${it.selected ? ' is-checked' : ''}`}
                    aria-label={it.selected ? `取消选中 ${it.title}` : `选中 ${it.title}`}
                    aria-pressed={it.selected}
                    disabled={busy}
                    onClick={e => {
                      e.stopPropagation()
                      change(it.id, { selected: !it.selected })
                    }}
                  >
                    <IconCheck size={10} />
                  </button>
                </div>
              )
            })}
          </div>

          {/* 原地单镜编辑抽屉（点击任意缩略图原地展开，绝不弹大窗） */}
          {editingItem && (
            <fieldset disabled={busy} className="sb-item-editor">
              <div className="sb-item-editor-head">
                <strong>
                  第 {editingIndex + 1} {meta.unit}
                  {editingItem.locked && <em>已锁定</em>}
                </strong>
                <div className="sb-item-editor-tools">
                  <button
                    type="button"
                    className="sb-icon-btn"
                    aria-label="前移一项"
                    title="前移"
                    disabled={editingIndex <= 0}
                    onClick={() => update(M.reorderDraftItems(d, editingIndex, editingIndex - 1))}
                  >
                    <IconChevronLeft size={13} />
                  </button>
                  <button
                    type="button"
                    className="sb-icon-btn"
                    aria-label="后移一项"
                    title="后移"
                    disabled={editingIndex < 0 || editingIndex >= d.items.length - 1}
                    onClick={() => update(M.reorderDraftItems(d, editingIndex, editingIndex + 1))}
                  >
                    <IconChevronRight size={13} />
                  </button>
                  <CheckField
                    label="锁规划"
                    value={editingItem.locked}
                    onChange={locked => change(editingItem.id, { locked })}
                  />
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

              {editingItem.stale && (
                <small className="sb-warn-note">{editingItem.staleReason || '前序图片已更新，可按需重绘'}</small>
              )}
              {editingItem.error && !c.error && (
                <div className="sb-alert" role="alert"><span>{editingItem.error}</span></div>
              )}

              <TextField
                label="标题"
                value={editingItem.title}
                onChange={title => change(editingItem.id, { title })}
              />
              <TextField
                label="画面提示词"
                value={editingItem.prompt}
                rows={3}
                placeholder="描述这一画面的构图、主体与光影细节…"
                onChange={prompt => change(editingItem.id, { prompt })}
              />
              <TextField
                label="修改意见（选填）"
                value={editingItem.revisionNote}
                rows={2}
                placeholder="重绘时的针对性调整，如：景别拉近、人物表情更开心"
                onChange={revisionNote => change(editingItem.id, { revisionNote })}
              />

              <details className="sb-subfold">
                <summary>
                  <span>更多{meta.shortLabel}属性与引用</span>
                  <span className="sb-fold-chevron" aria-hidden="true">
                    <IconChevronDown size={12} />
                  </span>
                </summary>
                {renderItemExtraFields(editingItem)}
              </details>

              <div className="sb-item-editor-foot">
                {editingPath && (
                  <CheckField
                    label="基于当前图"
                    value={editingItem.baseOnCurrent}
                    onChange={baseOnCurrent => change(editingItem.id, { baseOnCurrent })}
                  />
                )}
                {editingItem.imageHistory.length > 1 && (
                  <select
                    aria-label="切换历史版本"
                    className="sb-version-select"
                    value={String(editingItem.activeVersionIndex)}
                    onChange={e => update(M.restoreItemVersion(d, editingItem.id, Number(e.target.value)))}
                  >
                    {editingItem.imageHistory.map((_, n) => (
                      <option key={n} value={String(n)}>版本 {n + 1}</option>
                    ))}
                  </select>
                )}
                {editingPath && (
                  <button
                    type="button"
                    className={`sb-sub-btn${d.videoPickIds.includes(editingItem.id) ? ' is-accent' : ''}`}
                    onClick={() => update({ videoPickIds: M.toggleVideoPick(d.videoPickIds, editingItem.id) })}
                  >
                    {d.videoPickIds.includes(editingItem.id) ? '取消首尾帧' : '选作首尾帧'}
                  </button>
                )}
                <button
                  type="button"
                  className="sb-sub-btn is-strong"
                  disabled={!!d.awaitingConfirmItemId && d.awaitingConfirmItemId !== editingItem.id}
                  onClick={() => void c.generate([editingItem.id])}
                >
                  {editingPath ? `重绘此${meta.unit}` : `生成此${meta.unit}`}
                </button>
              </div>
            </fieldset>
          )}

          {/* 批量出图执行栏（保持单一主焦点） */}
          <div className="sb-run-bar">
            {!busy && d.items.some(i => i.status === 'running') ? (
              <button type="button" className="sb-sub-btn sb-fill" onClick={() => void c.syncPending()}>
                同步已有生图任务
              </button>
            ) : d.awaitingConfirmItemId ? (
              <>
                <button
                  type="button"
                  className="sb-sub-btn"
                  disabled={busy}
                  onClick={() => {
                    update({ activeItemId: d.awaitingConfirmItemId }, false)
                    setEditingItemId(d.awaitingConfirmItemId ?? null)
                  }}
                >
                  查看待确认
                </button>
                <button type="button" className="primary sb-main-btn" disabled={busy} onClick={c.confirm}>
                  确认这张图
                </button>
              </>
            ) : (
              <>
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
                {selectedPending.length > 0 && (
                  <button
                    type="button"
                    className="sb-sub-btn"
                    disabled={busy}
                    onClick={() => void c.generate(selectedPending)}
                  >
                    生成选中 · {selectedPending.length}
                  </button>
                )}
                <button
                  type="button"
                  className="primary sb-main-btn"
                  disabled={busy || !allPending.length || !hasOutputScript}
                  onClick={() => void c.generate(allPending)}
                >
                  <IconImageTool tool="generate" size={14} />
                  <span>{allPending.length ? `全部生成 · ${allPending.length} 张` : '全部已生成'}</span>
                </button>
              </>
            )}
          </div>

          {!!stalePending.length && !d.awaitingConfirmItemId && (
            <button
              type="button"
              className="sb-ghost-btn"
              disabled={busy}
              onClick={() => void c.generate(stalePending)}
            >
              更新待复核项 · {stalePending.length} 张
            </button>
          )}

          {/* 成图交付栏（有成图才显现） */}
          {totalImages > 0 && (
            <div className="sb-deliver">
              <div className="sb-deliver-row">
                <span className="sb-deliver-label">
                  <IconDownload size={12} />
                  <span>导出</span>
                </span>
                <div className="sb-deliver-btns">
                  <button type="button" disabled={busy} onClick={() => void c.download('zip')}>ZIP</button>
                  <button type="button" disabled={busy} onClick={() => void c.download('long_image')}>长图</button>
                  <button type="button" disabled={busy} onClick={() => void c.download('pdf')}>PDF</button>
                  {grid && !gridPath && (
                    <button type="button" disabled={busy} onClick={() => void c.preview()}>生成拼版</button>
                  )}
                  {gridPath && (
                    <button
                      type="button"
                      className="is-accent"
                      disabled={busy}
                      onClick={() => data.onBatchStitched?.(id, gridPath, '九宫格.png')}
                    >
                      拼版入画布
                    </button>
                  )}
                </div>
              </div>

              {totalImages >= 2 && (
                <div className="sb-deliver-row">
                  <span className="sb-deliver-label">
                    <IconVideoCam size={12} />
                    <span>首尾帧</span>
                  </span>
                  {picks.length === 2 ? (
                    <div className="sb-deliver-btns">
                      <span className="sb-frame-thumbs">
                        <NodeImage path={picks[0].image} label="首帧" />
                        <NodeImage path={picks[1].image} label="尾帧" />
                      </span>
                      <button type="button" disabled={busy} onClick={() => update({ videoPickIds: M.swapVideoPick(d.videoPickIds) })}>
                        互换
                      </button>
                      <button
                        type="button"
                        className="is-accent"
                        disabled={busy}
                        onClick={() => data.onFrameVideo?.(
                          id,
                          picks.map(p => p.image),
                          picks.map(p => p.selected.videoPrompt || p.selected.prompt).join('\n'),
                        )}
                      >
                        连视频
                      </button>
                    </div>
                  ) : (
                    <small className="sb-deliver-hint">点开成图任选 2 张作首尾帧（已选 {picks.length}/2）</small>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* 具名右侧输出接口带：彻底明确两个输出端口的含义 */}
      <div className="sb-outputs" aria-label="节点输出端口">
        <div className="sb-output-row">
          <span className="sb-output-meta">{hasOutputScript ? `已输出 ${d.items.length} ${meta.unit}` : '规划后可连下游'}</span>
          <span className="sb-output-name">分镜脚本</span>
          <Handle
            id="prompt"
            type="source"
            position={Position.Right}
            title="输出分镜脚本文本（可连下游提示词或对话节点）"
            className={`xm-handle sb-port-handle is-right${hasOutputScript || promptOutWired ? ' is-linked' : ''}`}
          />
        </div>
        <div className="sb-output-row">
          <span className="sb-output-meta">{totalImages > 0 ? `${totalImages} 张 · 可拖单图` : '生图后可连下游'}</span>
          <span className="sb-output-name">成图合集</span>
          <Handle
            id="image"
            type="source"
            position={Position.Right}
            title="输出分镜成图合集（拖出连线，或点右侧 + 添加下游节点）"
            className={`xm-handle sb-port-handle is-right${totalImages > 0 || imageOutWired ? ' is-linked' : ''}`}
          >
            {onAddOutput && (
              <CanvasMagneticAddButton
                ariaLabel="从成图合集添加下游节点"
                zoneClassName="canvas-output-shortcut-zone"
                onClick={event => {
                  event.stopPropagation()
                  const point = event.currentTarget.getBoundingClientRect()
                  onAddOutput(point.right + 24, point.top + point.height / 2, 'image')
                }}
              />
            )}
          </Handle>
        </div>
      </div>
    </div>
  )
}
