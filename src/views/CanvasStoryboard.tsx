import { useEffect, useId, useRef, useState } from 'react'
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

const MODE_PLACEHOLDERS: Record<M.StoryboardMode, string> = {
  comic: '写下想画的漫画故事，比如：小猫第一次去超市买鱼，发生了一连串乌龙…',
  film: '写下想拍的镜头故事，比如：女孩在雨夜街头撑伞回眸，路灯拉近特写…',
  picture_book: '写下绘本故事，比如：怕黑的小熊和萤火虫一起寻找月亮的睡前故事…',
  ecommerce: '写下商品和想拍的画面，比如：宝宝周岁成长纪念相框，展现温馨回忆与细节质感…',
  grid9: '写下想拆成 9 格的连贯动作，比如：小猫蹲下蓄力、起跳、伸爪扑向蝴蝶的全过程…',
}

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

export function CanvasStoryboard({ id, data, patch, onAddOutput }: {
  id: string
  data: AdvancedData
  patch: NodePatch
  onAddOutput?: (x: number, y: number, sourceHandle?: string) => void
}) {
  const c = useStoryboard(id, data, patch)
  const updateNodeInternals = useUpdateNodeInternals()
  const targetConnections = useNodeConnections({ id, handleType: 'target' })
  const sourceConnections = useNodeConnections({ id, handleType: 'source' })
  const scriptInputId = useId()
  const exportMenuId = useId()
  const exportMenuRef = useRef<HTMLDivElement>(null)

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
  const [videoSelectMode, setVideoSelectMode] = useState(false)
  const [showExportMenu, setShowExportMenu] = useState(false)

  const linkedSubjects = data.connected?.image ?? []
  const linkedStyles = data.connected?.['image:style'] ?? []
  const promptWired = targetConnections.some(conn => conn.targetHandle === 'prompt') || Boolean(data.upstreamText)
  const subjectWired = targetConnections.some(conn => conn.targetHandle === 'image') || linkedSubjects.length > 0
  const styleWired = targetConnections.some(conn => conn.targetHandle === 'image:style') || linkedStyles.length > 0
  const promptOutWired = sourceConnections.some(conn => conn.sourceHandle === 'prompt')
  const imageOutWired = sourceConnections.some(conn => conn.sourceHandle === 'image')

  const subjectImages = [...new Set([...linkedSubjects, ...s.subjects.flatMap(sub => sub.imagePaths)])]
  const localOnlySubjects = (() => {
    const seen = new Set<string>(linkedSubjects)
    const entries: { path: string; name: string }[] = []
    for (const sub of s.subjects) {
      for (const p of sub.imagePaths) {
        if (seen.has(p)) continue
        seen.add(p)
        entries.push({ path: p, name: sub.name })
      }
    }
    return entries
  })()
  const styleImages = [...new Set([...linkedStyles, ...s.localStylePaths])]
  const localOnlyStyles = s.localStylePaths.filter(p => !linkedStyles.includes(p))
  const hasCustomSubjectSpec = s.subjects.length > 1 || s.subjects.some(sub => Boolean(sub.description?.trim()))

  const hasPlanItems = grid
    ? Boolean(d.lastPlannedAt || manualGrid || d.items.some(i => i.prompt.trim() || i.imageHistory.length > 0))
    : d.items.length > 0

  const editingItem = !videoSelectMode && editingItemId ? d.items.find(i => i.id === editingItemId) : undefined
  const editingIndex = editingItem ? d.items.findIndex(i => i.id === editingItem.id) : -1
  const editingPath = M.getActiveItemImagePath(editingItem)

  const totalImages = M.getOrderedOutputImages(d).length
  const hasOutputScript = d.items.some(i => i.prompt.trim())
  const picks = d.videoPickIds.flatMap(key => {
    const selected = d.items.find(i => i.id === key)
    const image = M.getActiveItemImagePath(selected)
    return image && selected ? [{ image, selected }] : []
  })

  const selectedItems = d.items.filter(i => i.selected)
  const selectedIds = selectedItems.map(i => i.id)
  const selectedImageCount = selectedItems.filter(i => Boolean(M.getActiveItemImagePath(i))).length
  const allPending = M.computePendingItemIds(d, 'all', s.skipExisting).targetIds
  const stalePending = M.computePendingItemIds(d, 'stale', s.skipExisting).targetIds
  const gridPath = grid && d.gridPreviewSignature === M.getGrid9SlotSignature(d.items) ? d.gridPreviewPath : undefined
  const activeVideoMode = videoSelectMode && totalImages >= 2

  useEffect(() => {
    const raf = requestAnimationFrame(() => updateNodeInternals(id))
    return () => cancelAnimationFrame(raf)
  }, [id, mode, showUpstream, showSubjects, editingItemId, hasPlanItems, d.items.length, totalImages, activeVideoMode, showExportMenu, updateNodeInternals])

  useEffect(() => {
    if (!showExportMenu) return
    const handlePointerDown = (event: PointerEvent) => {
      if (!exportMenuRef.current?.contains(event.target as Node)) setShowExportMenu(false)
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setShowExportMenu(false)
    }
    document.addEventListener('pointerdown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [showExportMenu])

  const setSettings = (values: Partial<M.StoryboardModeSettings>) => update({ settings: { ...d.settings, ...values } })

  function addSubject(paths: string[]) {
    const sub = M.createStoryboardSubject((product ? '商品' : '主角') + (s.subjects.length + 1), mode, paths)
    save({
      subjects: [...s.subjects, sub],
      modes: Object.fromEntries(M.STORYBOARD_MODES.map(({ id: key }) => [key, {
        ...modes[key],
        items: modes[key].items.map(i => ({ ...i, subjectIds: [...i.subjectIds, sub.id] })),
      }])) as M.StoryboardState['modes'],
    })
  }

  function removeSubjectImage(path: string) {
    const nextSubjects = s.subjects
      .map(sub => ({ ...sub, imagePaths: sub.imagePaths.filter(p => p !== path) }))
      .filter(sub => sub.imagePaths.length > 0 || Boolean(sub.description?.trim()))
    save({ subjects: nextSubjects })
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
        const nextSubjects = s.subjects
          .map((sub, idx) => idx === 0 ? { ...sub, imagePaths: result } : sub)
          .filter(sub => sub.imagePaths.length > 0 || Boolean(sub.description?.trim()))
        save({ subjects: nextSubjects })
      }
    })
  }

  function clearSelection() {
    if (!selectedIds.length) return
    update({ items: d.items.map(i => i.selected ? { ...i, selected: false } : i) }, false)
  }

  function renderCountControl() {
    if (mode === 'comic') {
      return (
        <NumberField
          label="做几页"
          value={modes.comic.settings.pageCount}
          min={1}
          max={24}
          onChange={pageCount => setSettings({ pageCount })}
        />
      )
    }
    if (mode === 'film') {
      return (
        <NumberField
          label="镜头数"
          value={modes.film.settings.shotCount}
          min={1}
          max={24}
          onChange={shotCount => setSettings({ shotCount })}
        />
      )
    }
    if (mode === 'picture_book') {
      return (
        <NumberField
          label="做几页"
          value={modes.picture_book.settings.pageCount}
          min={1}
          max={24}
          onChange={pageCount => setSettings({ pageCount })}
        />
      )
    }
    if (product) {
      return (
        <NumberField
          label="做几屏"
          value={modes.ecommerce.settings.itemCount}
          min={1}
          max={20}
          onChange={itemCount => setSettings({ itemCount })}
        />
      )
    }
    return (
      <div className="sb-fixed-count">
        <span>画面数</span>
        <div>固定 9 格连拍</div>
      </div>
    )
  }

  function renderModeExtraSettings() {
    if (mode === 'comic') {
      const a = modes.comic.settings
      return (
        <div className="sb-grid-2">
          <ChoiceField label="每页格数" value={a.defaultLayout} choices={M.COMIC_LAYOUTS} onChange={defaultLayout => setSettings({ defaultLayout })} />
          <ChoiceField label="阅读方向" value={a.readingOrder} choices={M.COMIC_READING_ORDERS}
            onChange={readingOrder => setSettings({ readingOrder } as M.ComicSettings)} />
          <CheckField label="接着上一话继续画" value={a.continuePrevious}
            onChange={continuePrevious => setSettings({ continuePrevious })} className="sb-span-2" />
          {a.continuePrevious && (
            <TextField label="上一话结尾" value={a.previousSummary} rows={2} className="sb-span-2"
              placeholder="简单写一下上一话结尾发生了什么"
              onChange={previousSummary => setSettings({ previousSummary })} />
          )}
        </div>
      )
    }
    if (mode === 'film') {
      const a = modes.film.settings
      return (
        <div className="sb-grid-2">
          <NumberField label="计划总时长（秒）" value={a.targetDuration} min={2} max={600} onChange={targetDuration => setSettings({ targetDuration })} />
        </div>
      )
    }
    if (mode === 'picture_book') {
      const a = modes.picture_book.settings
      return (
        <div className="sb-grid-2">
          <ChoiceField label="适合年龄" value={a.ageRange} choices={M.BOOK_AGE_RANGES} onChange={ageRange => setSettings({ ageRange })} />
          <ChoiceField label="每页文字量" value={a.narrationLength} choices={M.BOOK_NARRATION_LENGTHS}
            onChange={narrationLength => setSettings({ narrationLength } as M.PictureBookSettings)} />
          <CheckField label="纯图画（画面不留文字）" value={a.wordless} onChange={wordless => setSettings({ wordless })} className="sb-span-2" />
        </div>
      )
    }
    if (product) {
      const a = modes.ecommerce.settings
      return (
        <div className="sb-grid-2">
          <ChoiceField label="画面类型" value={a.deliverableType} choices={M.ECOMMERCE_DELIVERABLES} className="sb-span-2"
            onChange={deliverableType => setSettings({ deliverableType } as M.EcommerceSettings)} />
          <TextField label="目标买家（选填）" value={a.targetAudience} placeholder="例如：新手宝妈、25–35 岁上班族" className="sb-span-2"
            onChange={targetAudience => setSettings({ targetAudience })} />
          <TextField label="真实卖点（选填）" value={a.confirmedPoints} rows={2} placeholder="只写已确认的材质、规格或卖点，AI 不会乱编" className="sb-span-2"
            onChange={confirmedPoints => setSettings({ confirmedPoints })} />
        </div>
      )
    }
    const a = modes.grid9.settings
    return (
      <div className="sb-grid-2">
        <TextField label="第 1 格动作" value={a.startState} placeholder="例如：小猫蹲在草地上" onChange={startState => setSettings({ startState })} />
        <TextField label="第 9 格动作" value={a.endState} placeholder="例如：小猫扑到蝴蝶" onChange={endState => setSettings({ endState })} />
        <TextField label="中间变化过程" value={a.motionChange} placeholder="简单描述中间几格怎么过渡" className="sb-span-2"
          onChange={motionChange => setSettings({ motionChange })} />
        <CheckField label="保持背景和拍摄角度不变" value={a.lockCameraAndBg}
          onChange={lockCameraAndBg => setSettings({ lockCameraAndBg })} className="sb-span-2" />
      </div>
    )
  }

  function renderItemExtraFields(item: M.StoryboardItem) {
    const edit = (values: Partial<M.StoryboardItem>) => change(item.id, values)
    return (
      <div className="sb-subfold-body">
        <TextField label="卡片名称" value={item.title} onChange={title => edit({ title })} />
        <div className="sb-chip-row">
          <CheckField label="重新规划时保留这张" value={item.locked} onChange={locked => edit({ locked })} />
          {styleImages.length > 0 && (
            <CheckField label="参考画风图" value={item.useStyleRef} onChange={useStyleRef => edit({ useStyleRef })} />
          )}
          {s.subjects.map(sub => (
            <CheckField key={sub.id} label={`含 ${sub.name}`} value={item.subjectIds.includes(sub.id)}
              onChange={() => edit({ subjectIds: toggle(item.subjectIds, sub.id) })} />
          ))}
        </div>

        {mode === 'comic' && (
          <div className="sb-stack-sm">
            <ChoiceField label="本页格数" value={item.panelLayout} choices={M.COMIC_LAYOUTS}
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
                  <TextField label="画面动作" value={panel.action} onChange={action => modify({ action })} />
                  <div className="sb-grid-2">
                    <TextField label="谁说的" value={panel.speaker} onChange={speaker => modify({ speaker })} />
                    <TextField label="台词" value={panel.dialogue} onChange={dialogue => modify({ dialogue })} />
                  </div>
                </div>
              )
            })}
            <button type="button" className="sb-ghost-btn"
              onClick={() => edit({ panels: [...(item.panels ?? []), M.createComicPanel()] })}>
              <IconPlus size={12} /><span>加一格</span>
            </button>
          </div>
        )}

        {mode === 'film' && (
          <div className="sb-stack-sm">
            <div className="sb-grid-2">
              <ChoiceField label="景别" value={item.shotSize} choices={M.FILM_SHOT_SIZES} onChange={shotSize => edit({ shotSize })} />
              <ChoiceField label="拍摄角度" value={item.cameraAngle} choices={M.FILM_CAMERA_ANGLES} onChange={cameraAngle => edit({ cameraAngle })} />
              <ChoiceField label="镜头运动" value={item.cameraMove} choices={M.FILM_CAMERA_MOVES} onChange={cameraMove => edit({ cameraMove })} />
              <NumberField label="时长（秒）" value={item.duration ?? 4} min={0.5} max={120} step={0.5}
                onChange={duration => edit({ duration })} />
            </div>
            <TextField label="主体动作" value={item.subjectAction} onChange={subjectAction => edit({ subjectAction })} />
            <TextField label="动态视频描述" value={item.videoPrompt} rows={2} onChange={videoPrompt => edit({ videoPrompt })} />
          </div>
        )}

        {mode === 'picture_book' && (
          <div className="sb-stack-sm">
            <div className="sb-grid-2">
              <ChoiceField label="文字放哪边" value={item.textMargin} choices={M.BOOK_MARGINS} onChange={textMargin => edit({ textMargin })} />
              <CheckField label="跨页大图" value={item.isSpread} onChange={isSpread => edit({ isSpread })} className="sb-align-end" />
            </div>
            <TextField label="本页故事文字" value={item.narration} rows={2} onChange={narration => edit({ narration })} />
          </div>
        )}

        {product && (
          <div className="sb-grid-2">
            <TextField label="主标题" value={item.headline} onChange={headline => edit({ headline })} />
            <TextField label="核心卖点" value={item.sellingPoint} onChange={sellingPoint => edit({ sellingPoint })} />
            <TextField label="使用场景" value={item.scene} onChange={scene => edit({ scene })} />
            <TextField label="展示细节" value={item.proofVisual} onChange={proofVisual => edit({ proofVisual })} />
          </div>
        )}

        {grid && (
          <TextField label="动作阶段" value={item.motionPhase} onChange={motionPhase => edit({ motionPhase })} />
        )}
      </div>
    )
  }

  function renderExportAndDeliver(compact = false) {
    return (
      <div className={`sb-deliver-bar${compact ? ' is-compact' : ''}`}>
        <button
          type="button"
          className="sb-sub-btn"
          disabled={busy}
          title="把已画好的图片整齐铺到画布右侧"
          onClick={() => data.onStoryOutput?.(id, s.mode, s.ratio, M.storyboardOutputs(d))}
        >
          铺到画布
        </button>

        <div className="sb-export-wrap" ref={exportMenuRef}>
          <button
            type="button"
            className="sb-sub-btn"
            aria-expanded={showExportMenu}
            aria-controls={exportMenuId}
            disabled={busy}
            onClick={() => setShowExportMenu(v => !v)}
          >
            <IconDownload size={13} />
            <span>保存</span>
            <IconChevronDown size={11} />
          </button>

          {showExportMenu && (
            <div id={exportMenuId} className="sb-export-menu" role="menu">
              <button type="button" role="menuitem" onClick={() => { setShowExportMenu(false); void c.download('zip') }}>
                打包下载（ZIP）
              </button>
              <button type="button" role="menuitem" onClick={() => { setShowExportMenu(false); void c.download('long_image') }}>
                拼成一张长图
              </button>
              <button type="button" role="menuitem" onClick={() => { setShowExportMenu(false); void c.download('pdf') }}>
                导出为 PDF
              </button>
              {grid && !gridPath && (
                <button type="button" role="menuitem" onClick={() => { setShowExportMenu(false); void c.preview() }}>
                  合成 3×3 九宫格图
                </button>
              )}
              {gridPath && (
                <button type="button" role="menuitem" onClick={() => { setShowExportMenu(false); data.onBatchStitched?.(id, gridPath, '九宫格.png') }}>
                  九宫格拼图放到画布
                </button>
              )}
              {!compact && (
                <>
                  <div className="sb-menu-sep" role="separator" />
                  <button type="button" role="menuitem" onClick={() => { setShowExportMenu(false); void c.generate(d.items.map(i => i.id)) }}>
                    全部重新画一遍
                  </button>
                </>
              )}
            </div>
          )}
        </div>

        {totalImages >= 2 && (
          <button
            type="button"
            className="sb-sub-btn is-accent"
            disabled={busy}
            title="任选 2 张图作为开头和结尾，连去生成动态视频"
            onClick={() => {
              setEditingItemId(null)
              setShowExportMenu(false)
              setVideoSelectMode(true)
            }}
          >
            <IconVideoCam size={13} />
            <span>做视频</span>
          </button>
        )}
      </div>
    )
  }

  const subjectLabel = product ? '商品图' : mode === 'film' ? '参考图' : '主角图'
  const selectedActionLabel = selectedImageCount === selectedIds.length
    ? `重画选中的 ${selectedIds.length} 张`
    : selectedImageCount === 0
      ? `画选中的 ${selectedIds.length} 张`
      : `生成选中的 ${selectedIds.length} 张`

  const boardHint = selectedIds.length > 0
    ? `已勾 ${selectedIds.length} 张`
    : totalImages === 0
      ? `共 ${d.items.length} ${meta.unit} · 点卡片可修改`
      : totalImages < d.items.length
        ? `已画 ${totalImages}/${d.items.length} ${meta.unit} · 点卡片查看`
        : '点图修改 · 按住图片可拖到画布'

  const statusBanner = progress ? (
    <div className="sb-status" role="status">
      <span className="sb-status-dot" aria-hidden="true" />
      <strong>{data.upstreamWaitingLabel || progress}</strong>
      <button type="button" className="sb-text-btn is-danger" onClick={c.cancel}>停止</button>
    </div>
  ) : c.error ? (
    <div className="sb-alert" role="alert">
      <span>{c.error}</span>
      <button type="button" className="sb-icon-btn" aria-label="关闭提示" onClick={() => c.setError('')}>
        <IconX size={12} />
      </button>
    </div>
  ) : null

  return (
    <div className="sb-root">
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

      {/* 单一进度 / 错误反馈条 */}
      {statusBanner && <div className="sb-section sb-status-wrap">{statusBanner}</div>}

      {/* 尚未有分镜时：清晰的第一步入口 */}
      {!hasPlanItems && (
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
      {hasPlanItems && (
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

      {/* 极简右侧输出端口带（保留连线能力，不再重复数字） */}
      <div className="sb-outputs" aria-label="节点输出端口">
        <div className="sb-output-row">
          <span className="sb-output-meta">可连下游对话或文本</span>
          <span className="sb-output-name">分镜文字</span>
          <Handle
            id="prompt"
            type="source"
            position={Position.Right}
            title="输出分镜脚本文本（可连下游提示词或对话节点）"
            className={`xm-handle sb-port-handle is-right${hasOutputScript || promptOutWired ? ' is-linked' : ''}`}
          />
        </div>
        <div className="sb-output-row">
          <span className="sb-output-meta">可连下游或直接拖单图</span>
          <span className="sb-output-name">生成图片</span>
          <Handle
            id="image"
            type="source"
            position={Position.Right}
            title="输出分镜成图合集（拖出连线，或点右侧 + 添加下游节点）"
            className={`xm-handle sb-port-handle is-right${totalImages > 0 || imageOutWired ? ' is-linked' : ''}`}
          >
            {onAddOutput && (
              <CanvasMagneticAddButton
                ariaLabel="从生成图片添加下游节点"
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
