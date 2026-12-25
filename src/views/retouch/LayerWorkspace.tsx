import { Fragment } from 'react'
import {
  layerMedia as media, type CanvasLayerJob, type CanvasLayerModel, type CanvasLayerSource, type LayerPlane,
  type LayerTextData,
} from '../../api'
import { AssetPicker, ExportPreview, Glyph, RangeSlider, Thumbnail, Tool } from './LayerControls'
import { LayerWorkspaceStage } from './LayerWorkspaceStage'
import { DEFAULT_COLOR_ADJUSTMENTS, LAYER_FONT_FAMILIES, layerTypeLabel } from './layerRenderUtils'
import { useLayerWorkspaceState } from './useLayerWorkspaceState'
import { useLayerOperations } from './useLayerOperations'
import { useLayerViewport } from './useLayerViewport'

export type LayerWorkspaceProps = {
  job: CanvasLayerJob
  source: CanvasLayerSource
  models: (CanvasLayerModel & { label: string })[]
  visionModels?: (CanvasLayerModel & { label: string })[]
  variant?: 'embedded' | 'fullscreen'
  onExtractToCanvas?: (items: { path: string; name: string }[]) => void
  onPublished?: (revision: number, draft: LayerPlane[]) => void
  onDraftSaved?: (revision: number, draft: LayerPlane[]) => void
  onExpand?: () => void
  onClose?: () => void
  onOpenSettings?: () => void
  onDeleteNode?: () => void
  stageTopLeft?: React.ReactNode
}

export function LayerWorkspace({
  job,
  source,
  models,
  visionModels = [],
  variant = 'embedded',
  onExtractToCanvas,
  onPublished,
  onDraftSaved,
  onExpand,
  onClose,
  onOpenSettings,
  onDeleteNode,
  stageTopLeft,
}: LayerWorkspaceProps) {
  const layerWorkspaceState = useLayerWorkspaceState({ job, models, source, visionModels, onDraftSaved, onPublished })
  const layerOperations = useLayerOperations({ layerWorkspaceState, source, job, onExtractToCanvas, variant })
  const layerViewport = useLayerViewport({ layerWorkspaceState })

  const {
    setMenu, mode, layers, ids, background, setMode, images, size, select, patch, modify, begin,
    busy, setTab, textEditorRef, visibleCount,
    initialMode, menu, current, replacePlanes, nextOrder, multi, canMerge, blocked, model, past, undo,
    future, setFolded, folded, renamingGroup, commit, setRenamingGroup, drop, dragged, setDrop, move,
    setIds, setRenaming, rangeAnchor, renaming, removeTargets, propsTabId, tab, propsPanelId, aiTabId,
    aiPanelId, patchText, ocrModel, aiTextareaRef, modelIndex, setModelIndex, movable, prompt,
    setPrompt, groupSelection, grouped, restoreMerged, setBackground, selected, resetSelectedOrAll,
  } = layerWorkspaceState
  const { operate, addNewTextLayer, extractPlanesToCanvas, revertTextToImage, recognizeLayerAsText } = layerOperations
  const {
    handleKeyDown, toggleMenu, syncCanvas, renameLayer, index, center, origin, transformScale,
    activeAdjCount, currentAdj, updateAdjustment,
  } = layerViewport

  return (
    <div
      className={`ls-workspace is-${variant} nodrag nopan nowheel`}
      tabIndex={-1}
      onKeyDown={handleKeyDown}
      onPointerDown={e => {
        if (!(e.target as Element).closest('.ls-flyout,.ls-trigger')) setMenu(undefined)
      }}
    >
      {/* 左侧：3D/2D 分层交互主舞台 */}
      <LayerWorkspaceStage state={layerWorkspaceState} source={source} variant={variant} stageTopLeft={stageTopLeft} />


      {/* 右侧：图1同款「图层 + 图层属性 / 智能编辑 + 底部提取/复位/删除」检查器 */}
      <aside className="ls-panel" aria-label="图层与属性面板" inert={!!busy}>
        <header className="ls-panel-top">
          <div className="ls-panel-title-row">
            <strong>图层</strong>
            <span className="ls-visible-stat">
              {visibleCount}/{layers.length} 可见
            </span>
          </div>
          <div className="ls-panel-quick-tools">
            <Tool
              label={mode === 'original' ? '退出原图对比' : '原图对比'}
              name="eye"
              size={14}
              aria-pressed={mode === 'original'}
              onClick={() => setMode(mode === 'original' ? initialMode : 'original')}
            />
            {onOpenSettings && <Tool label="分层设置" name="settings" size={14} onClick={onOpenSettings} />}
            <Tool
              label="导出 PSD / PNG"
              name="download"
              size={14}
              className="ls-trigger"
              aria-expanded={menu === 'export'}
              onClick={() => toggleMenu('export')}
            />
            {variant === 'embedded' && onExpand && (
              <Tool label="全屏精修" name="expand" size={14} onClick={onExpand} />
            )}
            {variant === 'fullscreen' && onClose && (
              <Tool label="退出全屏" name="shrink" size={14} onClick={onClose} />
            )}
          </div>
        </header>

        {/* 图层操作图标栏 */}
        <div className="ls-head-bar" role="toolbar" aria-label="图层管理操作">
          <Tool
            label="添加图层"
            name="add"
            disabled={layers.length >= 12}
            className="ls-trigger"
            onClick={() => toggleMenu('add')}
          />
          <Tool
            label="复制图层"
            name="copy"
            disabled={!current || layers.length >= 12}
            onClick={() => {
              if (!current) return
              replacePlanes(
                [
                  current,
                  {
                    ...current,
                    order: nextOrder,
                    group: undefined,
                    groupName: undefined,
                    uid: crypto.randomUUID(),
                    name: `${current.name.slice(0, 74)} 副本`,
                    sources: undefined,
                  },
                ],
                [current],
              )
            }}
          />
          <Tool
            label={multi ? '合并所选图层' : 'AI 拆分图层'}
            name={multi ? 'merge' : 'split'}
            disabled={multi ? !canMerge : blocked || !model || layers.length >= 12}
            onClick={() => operate(multi ? 'merge' : 'split')}
          />
          <Tool label="撤销 (Ctrl+Z)" name="undo" disabled={!past.length} onClick={() => undo()} />
          <Tool label="重做 (Ctrl+Shift+Z)" name="redo" disabled={!future.length} onClick={() => undo(true)} />
          <Tool label="同步合成图到画布" name="reset" onClick={syncCanvas} />
        </div>

        {/* 弹出菜单：添加图层 / 素材库 / 导出 PSD 与 PNG */}
        {menu === 'add' && (
          <div className="ls-flyout ls-add">
            <button
              type="button"
              onClick={() => {
                setMenu(undefined)
                addNewTextLayer()
              }}
            >
              <Glyph name="textType" size={15} />
              新建可编辑文字图层
            </button>
            <button type="button" onClick={() => setMenu('assets')}>
              <Glyph name="front" size={15} />
              从素材库添加图片
            </button>
            <button
              type="button"
              onClick={() => {
                setMenu(undefined)
                operate('import', true)
              }}
            >
              <Glyph name="upload" size={15} />
              从本地文件添加
            </button>
          </div>
        )}
        {(menu === 'assets' || menu === 'replace') && (
          <AssetPicker
            onPick={path => {
              setMenu(undefined)
              if (path) operate('import', menu === 'assets', current, path)
            }}
          />
        )}
        {menu === 'export' && (
          <div className="ls-flyout ls-export-menu">
            <div className="ls-row">
              <strong>导出分层结果</strong>
              <Tool name="close" label="关闭导出菜单" onClick={() => setMenu(undefined)} />
            </div>
            <ExportPreview layers={layers} size={size} images={images} />
            <small className="ls-export-meta">
              {size[0]} × {size[1]} px · {visibleCount} 层可见
            </small>
            <div className="ls-export-btns">
              <button
                type="button"
                className="ls-primary-btn"
                onClick={() => {
                  setMenu(undefined)
                  operate('psd')
                }}
              >
                <Glyph name="download" size={15} />
                导出分层 PSD
              </button>
              <button
                type="button"
                className="ls-outline-btn"
                onClick={() => {
                  setMenu(undefined)
                  operate('png')
                }}
              >
                <Glyph name="download" size={15} />
                导出合成 PNG
              </button>
              {current && (
                <button
                  type="button"
                  className="ls-outline-btn"
                  onClick={() => {
                    setMenu(undefined)
                    operate('single', false, current)
                  }}
                >
                  导出当前图层 PNG
                </button>
              )}
              <button
                type="button"
                className="ls-subtle-btn"
                onClick={() => {
                  setMenu(undefined)
                  operate('png', false, current, undefined, true)
                }}
              >
                保存合成图到素材库
              </button>
            </div>
          </div>
        )}

        {/* 图层列表 */}
        <div className="ls-list" role="listbox" aria-label="图层列表">
          {[...layers].reverse().map(p => {
            const isBg = p.kind === 'background' || layers[0]?.uid === p.uid
            return (
              <Fragment key={p.uid}>
                {p.group && layers.findLast(item => item.group === p.group) === p && (
                  <div className="ls-group">
                    <button
                      type="button"
                      onClick={() =>
                        setFolded(folded.includes(p.group!) ? folded.filter(g => g !== p.group) : [...folded, p.group!])
                      }
                    >
                      {folded.includes(p.group) ? '▸' : '▾'}
                    </button>
                    {renamingGroup === p.group ? (
                      <input
                        autoFocus
                        defaultValue={p.groupName}
                        maxLength={45}
                        onKeyDown={e => {
                          if (e.key === 'Enter') e.currentTarget.blur()
                        }}
                        onBlur={e => {
                          const groupName = e.target.value.trim()
                          if (groupName) commit(layers.map(l => (l.group === p.group ? { ...l, groupName } : l)))
                          setRenamingGroup('')
                        }}
                      />
                    ) : (
                      <button
                        type="button"
                        onDoubleClick={() => setRenamingGroup(p.group!)}
                        onClick={() => select(p.uid)}
                      >
                        {p.groupName}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        commit(layers.map(l => (l.group === p.group ? { ...l, group: undefined, groupName: undefined } : l)))
                      }
                    >
                      解组
                    </button>
                  </div>
                )}
                <div
                  hidden={!!p.group && folded.includes(p.group)}
                  data-group={!!p.group}
                  className="ls-item"
                  data-selected={ids.includes(p.uid)}
                  data-drop={drop === p.uid}
                  data-hidden={p.hidden}
                  data-uid={p.uid}
                  onPointerDown={e => {
                    if (e.button === 0 && !p.locked && (e.target as Element).closest('.ls-select')) {
                      dragged.current = { uid: p.uid, y: e.clientY, active: false }
                    }
                  }}
                  onPointerMove={e => {
                    const d = dragged.current
                    if (!d || d.uid !== p.uid || !(e.buttons & 1)) return
                    if (!d.active && Math.abs(e.clientY - d.y) < 5) return
                    d.active = true
                    e.currentTarget.setPointerCapture(e.pointerId)
                    const list = e.currentTarget.parentElement!
                    const rect = list.getBoundingClientRect()
                    if (e.clientY < rect.top + 24) list.scrollTop -= 12
                    if (e.clientY > rect.bottom - 24) list.scrollTop += 12
                    const target = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('.ls-item')
                    setDrop(target?.dataset.uid ?? '')
                  }}
                  onPointerUp={() => {
                    if (dragged.current?.active && drop) move(p, layers.findIndex(l => l.uid === drop))
                    dragged.current = null
                    setDrop('')
                  }}
                  onPointerCancel={() => {
                    dragged.current = null
                    setDrop('')
                  }}
                >
                  <button
                    type="button"
                    className="ls-select"
                    aria-label={p.name}
                    onDoubleClick={() => {
                      if (!p.locked) {
                        setIds([p.uid])
                        setRenaming(p.uid)
                      }
                    }}
                    onClick={e => {
                      if (e.shiftKey) {
                        const anchor = layers.find(l => l.uid === rangeAnchor.current) ?? current ?? p
                        rangeAnchor.current = anchor.uid
                        const from = layers.indexOf(anchor)
                        const to = layers.indexOf(p)
                        setIds(layers.slice(Math.min(from, to), Math.max(from, to) + 1).map(l => l.uid))
                      } else if (e.ctrlKey || e.metaKey) {
                        rangeAnchor.current = p.uid
                        setIds(ids.includes(p.uid) ? ids.filter(uid => uid !== p.uid) : [...ids, p.uid])
                      } else {
                        select(p.uid)
                      }
                    }}
                  >
                    <Thumbnail plane={p} image={images.get(media(p))} size={size} />
                    {renaming === p.uid ? (
                      <input
                        className="ls-inline-rename"
                        aria-label="图层名称"
                        autoFocus
                        defaultValue={p.name}
                        maxLength={80}
                        onClick={e => e.stopPropagation()}
                        onBlur={e => renameLayer(e.target.value)}
                        onKeyDown={e => {
                          e.stopPropagation()
                          if (e.key === 'Enter') e.currentTarget.blur()
                          if (e.key === 'Escape') setRenaming('')
                        }}
                      />
                    ) : (
                      <span className="ls-item-name">{p.name}</span>
                    )}
                    <small className="ls-item-kind">
                      {layerTypeLabel(p, isBg)}
                      {p.versions.length > 1 ? ` · v${p.version + 1}` : ''}
                    </small>
                  </button>
                  <div className="ls-actions">
                    {onExtractToCanvas && (
                      <Tool
                        label={`提取「${p.name}」到画布`}
                        name="extractCanvas"
                        size={13}
                        onClick={() => extractPlanesToCanvas([p])}
                      />
                    )}
                    <Tool
                      label={(p.locked ? '解锁 ' : '锁定 ') + p.name}
                      name={p.locked ? 'lock' : 'unlock'}
                      size={13}
                      aria-pressed={p.locked}
                      onClick={() => patch(p.uid, { locked: !p.locked })}
                    />
                    <Tool
                      label={(p.hidden ? '显示 ' : '隐藏 ') + p.name}
                      name={p.hidden ? 'hidden' : 'eye'}
                      size={13}
                      aria-pressed={p.hidden}
                      onClick={() => patch(p.uid, { hidden: !p.hidden })}
                    />
                    <Tool
                      label={`删除 ${p.name}`}
                      name="trash"
                      size={13}
                      disabled={p.locked || layers.length <= 1}
                      onClick={() => removeTargets([p])}
                    />
                  </div>
                </div>
              </Fragment>
            )
          })}
        </div>

        {/* 双 Tab 分段切换：图层属性 | 智能编辑 */}
        <div className="ls-seg-tabs" role="tablist" aria-label="检查器面板切换">
          <button
            id={propsTabId}
            type="button"
            role="tab"
            aria-selected={tab === 'props'}
            aria-controls={propsPanelId}
            onClick={() => setTab('props')}
          >
            图层属性
          </button>
          <button
            id={aiTabId}
            type="button"
            role="tab"
            aria-selected={tab === 'ai'}
            aria-controls={aiPanelId}
            onClick={() => setTab('ai')}
          >
            <Glyph name="wand" size={13} />
            智能编辑
          </button>
        </div>

        {/* 检查器主体滚区 */}
        <div className="ls-inspector-scroll">
          {!current || ids.length === 0 ? (
            <p className="ls-empty-tip">点击画布或上方列表选择一个图层开始编辑</p>
          ) : tab === 'props' ? (
            <section
              id={propsPanelId}
              role="tabpanel"
              aria-labelledby={propsTabId}
              className="ls-props-panel"
            >
              <fieldset disabled={blocked} className="ls-fieldset">
                {/* 排列与居中 6 按钮行 */}
                <div className="ls-arrange-row" role="group" aria-label="层级排列与居中">
                  <Tool
                    name="front"
                    label="置于顶层"
                    size={14}
                    disabled={multi || index === layers.length - 1}
                    onClick={() => move(current, layers.length - 1)}
                  />
                  <Tool
                    name="up"
                    label="上移一层"
                    size={14}
                    disabled={multi || index === layers.length - 1}
                    onClick={() => move(current, index + 1)}
                  />
                  <Tool
                    name="down"
                    label="下移一层"
                    size={14}
                    disabled={multi || index <= 0}
                    onClick={() => move(current, index - 1)}
                  />
                  <Tool
                    name="back"
                    label="置于底层"
                    size={14}
                    disabled={multi || index <= 0}
                    onClick={() => move(current, 0)}
                  />
                  <Tool name="centerX" label="水平居中" size={14} onClick={() => center('x')} />
                  <Tool name="centerY" label="垂直居中" size={14} onClick={() => center('y')} />
                </div>

                {/* X / Y 坐标双列输入框 */}
                <div className="ls-xy-grid">
                  {(['x', 'y'] as const).map(axis => (
                    <label
                      key={axis}
                      className="ls-xy-box"
                      onPointerDown={e => {
                        if (blocked || e.button !== 0 || e.target instanceof HTMLInputElement) return
                        const element = e.currentTarget
                        const start = e.clientX
                        let started = false
                        element.setPointerCapture(e.pointerId)
                        element.onpointermove = event => {
                          const dx = event.clientX - start
                          if (!started && Math.abs(dx) < 3) return
                          if (!started) begin()
                          started = true
                          modify(p => ({ [axis]: p[axis] + Math.round(dx * (event.shiftKey ? 2 : 1)) }), false)
                        }
                        element.onlostpointercapture = () => {
                          element.onpointermove = null
                          element.onlostpointercapture = null
                        }
                      }}
                    >
                      <span className="ls-xy-axis">{axis.toUpperCase()}</span>
                      <input
                        type="number"
                        value={Math.round(current[axis] + origin(axis))}
                        onChange={e =>
                          modify(p => ({
                            [axis]: p[axis] + Number(e.target.value) - origin(axis) - current[axis],
                          }))
                        }
                      />
                      <span className="ls-xy-unit">px</span>
                    </label>
                  ))}
                </div>

                {/* 缩放 / 不透明度 / 羽化 三组彩色填充滑块 */}
                <div className="ls-sliders-stack">
                  <RangeSlider
                    label="缩放"
                    value={Math.round(current.scale * 100)}
                    min={5}
                    max={500}
                    unit="%"
                    disabled={blocked}
                    onStart={begin}
                    onChange={(val, committed) => modify(p => transformScale(p, val / 100), committed)}
                  />
                  <RangeSlider
                    label="不透明度"
                    value={Math.round(current.opacity * 100)}
                    min={0}
                    max={100}
                    unit="%"
                    disabled={blocked}
                    onStart={begin}
                    onChange={(val, committed) => modify(() => ({ opacity: val / 100 }), committed)}
                  />
                  <RangeSlider
                    label="羽化"
                    value={Math.round(current.feather)}
                    min={0}
                    max={40}
                    unit="px"
                    disabled={blocked}
                    onStart={begin}
                    onChange={(val, committed) => modify(() => ({ feather: val }), committed)}
                  />
                </div>

                {/* 文字图层专属编辑区块 */}
                {!multi && current.textData ? (
                  <div className="ls-text-editor">
                    <div className="ls-row">
                      <span className="ls-sub-label">可编辑文字</span>
                      {current.textData.sourceImagePath && (
                        <button type="button" className="ls-text-link" onClick={revertTextToImage}>
                          恢复图片图层
                        </button>
                      )}
                    </div>
                    <textarea
                      ref={textEditorRef}
                      rows={2}
                      className="ls-text-area"
                      value={current.textData.content}
                      placeholder="输入图层文字内容…"
                      onChange={e => patchText(current.uid, { content: e.target.value })}
                    />
                    <div className="ls-text-style-grid">
                      <label className="ls-mini-field">
                        <span>字号</span>
                        <input
                          type="number"
                          min={10}
                          max={320}
                          value={Math.round(current.textData.fontSize)}
                          onChange={e =>
                            patchText(current.uid, {
                              fontSize: Math.max(10, Math.min(320, Number(e.target.value) || 24)),
                            })
                          }
                        />
                      </label>
                      <label className="ls-mini-field">
                        <span>字重</span>
                        <select
                          value={current.textData.fontWeight}
                          onChange={e => patchText(current.uid, { fontWeight: Number(e.target.value) })}
                        >
                          <option value={400}>常规</option>
                          <option value={500}>中等</option>
                          <option value={700}>粗体</option>
                        </select>
                      </label>
                      <label className="ls-mini-field">
                        <span>颜色</span>
                        <input
                          type="color"
                          value={current.textData.color}
                          onChange={e => patchText(current.uid, { color: e.target.value })}
                        />
                      </label>
                      <label className="ls-mini-field">
                        <span>对齐</span>
                        <select
                          value={current.textData.align}
                          onChange={e =>
                            patchText(current.uid, { align: e.target.value as LayerTextData['align'] })
                          }
                        >
                          <option value="left">左对齐</option>
                          <option value="center">居中</option>
                          <option value="right">右对齐</option>
                        </select>
                      </label>
                    </div>
                    <div className="ls-text-style-row">
                      <label className="ls-mini-field">
                        <span>字体</span>
                        <select
                          aria-label="字体"
                          value={current.textData.fontFamily}
                          onChange={e => patchText(current.uid, { fontFamily: e.target.value })}
                        >
                          {LAYER_FONT_FAMILIES.map(f => (
                            <option key={f.label} value={f.value}>
                              {f.label}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="ls-stroke-toggle">
                        <span>描边</span>
                        <input
                          type="number"
                          min={0}
                          max={20}
                          value={Math.round(current.textData.strokeWidth)}
                          onChange={e =>
                            patchText(current.uid, {
                              strokeWidth: Math.max(0, Math.min(20, Number(e.target.value) || 0)),
                            })
                          }
                        />
                        <span>px</span>
                      </label>
                    </div>
                  </div>
                ) : (
                  /* 图1同款双并排快捷按钮：识别为可编辑文字 | 重绘图片 */
                  <div className="ls-quick-pair">
                    <button
                      type="button"
                      className="ls-pair-btn"
                      disabled={multi || !ocrModel}
                      title={!ocrModel ? '请先在 API 设置配置识图模型' : '识别该图层文字并转为可编辑文字层'}
                      onClick={recognizeLayerAsText}
                    >
                      <Glyph name="textScan" size={14} />
                      <span>识别为可编辑文字</span>
                    </button>
                    <button
                      type="button"
                      className="ls-pair-btn"
                      onClick={() => {
                        setTab('ai')
                        window.setTimeout(() => aiTextareaRef.current?.focus(), 40)
                      }}
                    >
                      <Glyph name="repaint" size={14} />
                      <span>重绘图片</span>
                    </button>
                  </div>
                )}

                {/* 可折叠区块：图像调色（原生 details + summary + ::details-content 动画） */}
                <details className="ls-accordion">
                  <summary className="ls-accordion-summary">
                    <span className="ls-accordion-title">
                      <Glyph name="palette" size={14} />
                      <span>图像调色</span>
                    </span>
                    <span className="ls-accordion-meta">
                      {activeAdjCount ? `已调 ${activeAdjCount} 项` : '无调整'}
                    </span>
                  </summary>
                  <div className="ls-accordion-body">
                    <RangeSlider
                      label="亮度"
                      value={Math.round(currentAdj.brightness)}
                      min={-100}
                      max={100}
                      disabled={blocked}
                      onStart={begin}
                      onChange={(val, committed) => updateAdjustment('brightness', val, committed)}
                    />
                    <RangeSlider
                      label="对比度"
                      value={Math.round(currentAdj.contrast)}
                      min={-100}
                      max={100}
                      disabled={blocked}
                      onStart={begin}
                      onChange={(val, committed) => updateAdjustment('contrast', val, committed)}
                    />
                    <RangeSlider
                      label="饱和度"
                      value={Math.round(currentAdj.saturation)}
                      min={-100}
                      max={100}
                      disabled={blocked}
                      onStart={begin}
                      onChange={(val, committed) => updateAdjustment('saturation', val, committed)}
                    />
                    <RangeSlider
                      label="色相"
                      value={Math.round(currentAdj.hue)}
                      min={-180}
                      max={180}
                      unit="°"
                      disabled={blocked}
                      onStart={begin}
                      onChange={(val, committed) => updateAdjustment('hue', val, committed)}
                    />
                    <RangeSlider
                      label="色温"
                      value={Math.round(currentAdj.temperature)}
                      min={-100}
                      max={100}
                      disabled={blocked}
                      onStart={begin}
                      onChange={(val, committed) => updateAdjustment('temperature', val, committed)}
                    />
                    {activeAdjCount > 0 && (
                      <button
                        type="button"
                        className="ls-subtle-btn"
                        onClick={() => modify(() => ({ adjustments: { ...DEFAULT_COLOR_ADJUSTMENTS } }))}
                      >
                        重置图像调色
                      </button>
                    )}
                  </div>
                </details>
              </fieldset>
            </section>
          ) : (
            /* 智能编辑 Tab */
            <section id={aiPanelId} role="tabpanel" aria-labelledby={aiTabId} className="ls-ai-panel">
              <fieldset disabled={blocked} className="ls-fieldset">
                <div className="ls-row">
                  <span className="ls-sub-label">编辑模型</span>
                  {!multi && current.versions.length > 1 && (
                    <select
                      className="ls-ver-select"
                      aria-label="图层版本"
                      value={current.version}
                      onChange={e => patch(current.uid, { version: Number(e.target.value) })}
                    >
                      {current.versions.map((path, i) => (
                        <option key={path} value={i}>
                          v{i + 1}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
                <select
                  aria-label="图片编辑模型"
                  className="ls-select-field"
                  value={modelIndex}
                  onChange={e => setModelIndex(Number(e.target.value))}
                >
                  {!models.length && <option>请先配置图片编辑模型</option>}
                  {models.map((m, i) => (
                    <option key={i} value={i}>
                      {m.label}
                    </option>
                  ))}
                </select>

                <div className="ls-prompt">
                  <textarea
                    ref={aiTextareaRef}
                    rows={2}
                    placeholder={
                      multi
                        ? `描述如何批量重绘这 ${movable.length} 个图层…`
                        : `描述如何重绘或修改「${current.name}」…`
                    }
                    value={prompt}
                    onChange={e => setPrompt(e.target.value)}
                    onKeyDown={e => {
                      if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && model && prompt.trim()) {
                        e.preventDefault()
                        operate('edit')
                      }
                    }}
                  />
                  <Tool
                    name="arrow"
                    label="执行 AI 重绘"
                    disabled={!model || !prompt.trim()}
                    onClick={() => operate('edit')}
                  />
                </div>

                <div className="ls-ai-grid">
                  {!multi && (
                    <button type="button" className="ls-pair-btn" onClick={() => operate('import')}>
                      <Glyph name="upload" size={14} />
                      <span>本地替换</span>
                    </button>
                  )}
                  {!multi && (
                    <button type="button" className="ls-pair-btn" onClick={() => setMenu('replace')}>
                      <Glyph name="front" size={14} />
                      <span>素材库替换</span>
                    </button>
                  )}
                  <button
                    type="button"
                    className="ls-pair-btn"
                    disabled={multi || !model || layers.length >= 12}
                    onClick={() => operate('split')}
                  >
                    <Glyph name="split" size={14} />
                    <span>拆分图层</span>
                  </button>
                  <button
                    type="button"
                    className="ls-pair-btn"
                    disabled={multi}
                    onClick={() => operate(model ? 'enhance' : 'upscale')}
                  >
                    <Glyph name="spark" size={14} />
                    <span>{model ? 'AI 高清放大' : '本地 2×'}</span>
                  </button>
                  <button
                    type="button"
                    className="ls-pair-btn"
                    disabled={multi || !model}
                    onClick={() => operate('extract')}
                  >
                    <Glyph name="reset" size={14} />
                    <span>重提原图</span>
                  </button>
                  {multi ? (
                    <button type="button" className="ls-pair-btn" onClick={() => groupSelection()}>
                      <span>{grouped ? '取消编组' : '编组图层'}</span>
                    </button>
                  ) : current.sources?.length ? (
                    <button type="button" className="ls-pair-btn" onClick={restoreMerged}>
                      <span>恢复合并前</span>
                    </button>
                  ) : (
                    <button type="button" className="ls-pair-btn" disabled={multi} onClick={() => operate('upscale')}>
                      <span>本地 2× 放大</span>
                    </button>
                  )}
                </div>

                <div className="ls-extra-controls">
                  <label className="ls-row">
                    <span>旋转角度</span>
                    <span className="ls-inline-num">
                      <input
                        type="number"
                        disabled={multi}
                        value={Math.round(current.rotation)}
                        min={-180}
                        max={180}
                        onChange={e =>
                          patch(current.uid, {
                            rotation: Math.max(-180, Math.min(180, Number(e.target.value) || 0)),
                          })
                        }
                      />
                      °
                    </span>
                  </label>
                  <label className="ls-row">
                    <span>预览底色</span>
                    <span className="ls-color">
                      <input
                        type="color"
                        value={background}
                        onChange={e => {
                          setBackground(e.target.value)
                          localStorage.setItem('layer-background:' + job.id, e.target.value)
                        }}
                      />
                      {background.toUpperCase()}
                    </span>
                  </label>
                </div>
              </fieldset>
            </section>
          )}
        </div>

        {/* 图1同款底部三键操作栏：提取到画布 | 复位 | 删除 */}
        <footer className="ls-foot-bar">
          <button
            type="button"
            className="ls-foot-extract"
            disabled={!!busy || (!selected.length && !layers.length) || !onExtractToCanvas}
            title={
              selected.length > 1
                ? `将选中的 ${selected.length} 个图层提取为画布独立图片节点`
                : selected.length === 1
                  ? `将「${selected[0].name}」提取到画布`
                  : '将全部可见图层提取到画布'
            }
            onClick={() => extractPlanesToCanvas(selected.length ? selected : layers.filter(l => !l.hidden))}
          >
            <Glyph name="extractCanvas" size={14} />
            <span>提取到画布</span>
          </button>
          <button
            type="button"
            className="ls-foot-btn"
            disabled={!!busy}
            title="复位当前选中图层参数（若无变化则复位全部）"
            onClick={resetSelectedOrAll}
          >
            <Glyph name="reset" size={14} />
            <span>复位</span>
          </button>
          <button
            type="button"
            className="ls-foot-btn is-danger"
            disabled={!!busy || (!movable.length && !onDeleteNode) || (movable.length > 0 && layers.length <= 1 && !onDeleteNode)}
            title={movable.length && layers.length > 1 ? '删除所选图层' : '删除此图层分解节点'}
            onClick={() => {
              if (movable.length && layers.length > 1) removeTargets()
              else onDeleteNode?.()
            }}
          >
            <Glyph name="trash" size={14} />
            <span>删除</span>
          </button>
        </footer>
      </aside>
    </div>
  )
}
