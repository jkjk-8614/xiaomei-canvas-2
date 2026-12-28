import { IconChevronDown, IconDownload, IconPlus, IconTrash, IconVideoCam, IconX } from '../../../components/NavIcons'
import { NumberField } from '../graph/CanvasNodeTools'
import { ChoiceField, CheckField, TextField } from './storyboardFields'
import { toggle } from './storyboardForm'
import type { useCanvasStoryboardState } from './useCanvasStoryboardState'
import type { useStoryboardSubjects } from './useStoryboardSubjects'
import type { CanvasStoryboard } from './CanvasStoryboard'
import * as M from './canvasStoryboardModel'

type SourceProps = Parameters<typeof CanvasStoryboard>[0]

interface Inputs {
  canvasStoryboardState: ReturnType<typeof useCanvasStoryboardState>
  storyboardSubjects: ReturnType<typeof useStoryboardSubjects>
  data: SourceProps['data']
  id: SourceProps['id']
}

export function useStoryboardControls({ canvasStoryboardState, storyboardSubjects, data, id }: Inputs) {
  const {
    mode, modes, product, change, styleImages, s, grid, busy, d, exportMenuRef, showExportMenu,
    exportMenuId, setShowExportMenu, c, gridPath, totalImages, setEditingItemId, setVideoSelectMode,
    selectedImageCount, selectedIds, meta, progress,
  } = canvasStoryboardState
  const { setSettings } = storyboardSubjects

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
              <NumberField label="时长（秒）" value={item.duration ?? 4} min={1} max={120} step={1}
                onChange={duration => edit({ duration: Math.max(1, Math.round(duration)) })} />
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

  return {
    subjectLabel, renderCountControl, renderModeExtraSettings, statusBanner, boardHint,
    renderItemExtraFields, selectedActionLabel, renderExportAndDeliver,
  }
}
