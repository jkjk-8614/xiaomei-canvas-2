import { useRef, useState } from 'react'
import { api } from '../api'
import type { AdvancedData } from './CanvasAdvancedNodes'
import { ModelFields, NodeDialogFrame, NodeImage, NumberField, type NodePatch } from './CanvasNodeTools'
import * as M from './canvasStoryboardModel'
import { useStoryboard } from './useStoryboard'
import './CanvasStoryboard.css'

type Option = string | { value: string; label: string }
function choice(label: string, value: string | undefined, choices: readonly Option[], set: (v: string) => void) {
  return <label>{label}<select value={value ?? ''} onChange={e => set(e.target.value)}>
    {choices.map(option => typeof option === 'string' ? <option key={option}>{option}</option>
      : <option key={option.value} value={option.value}>{option.label}</option>)}
  </select></label>
}
function check(label: string, value: boolean | undefined, set: (v: boolean) => void) {
  return <label className="sb-check"><input type="checkbox" checked={!!value} onChange={e => set(e.target.checked)} />{label}</label>
}
function field(label: string, value: string | undefined, set: (v: string) => void, rows = 0) {
  return <label>{label}{rows ? <textarea rows={rows} value={value ?? ''} onChange={e => set(e.target.value)} />
    : <input value={value ?? ''} onChange={e => set(e.target.value)} />}</label>
}
function number(label: string, value: number, max: number, set: (v: number) => void, min = 1) {
  return <NumberField label={label} value={value} min={min} max={max} step={min === 0.5 ? 0.5 : 1} onChange={set} />
}
function toggle<T>(arr: T[], value: T) {
  return arr.includes(value) ? arr.filter(v => v !== value) : [...arr, value]
}

export function CanvasStoryboard({ id, data, patch }: { id: string; data: AdvancedData; patch: NodePatch }) {
  const c = useStoryboard(data, patch)
  const { state: s, draft: d, change, save, update, progress } = c
  const { mode, modes } = s
  const meta = M.STORYBOARD_MODE_MAP[mode]
  const dialog = useRef<HTMLDialogElement>(null)
  const [open, setOpen] = useState(false)
  const busy = !!progress
  const grid = mode === 'grid9'
  const product = mode === 'ecommerce'
  const index = Math.max(0, d.items.findIndex(i => i.id === d.activeItemId))
  const item = d.items[index]
  const path = M.getActiveItemImagePath(item)
  const total = M.getOrderedOutputImages(d).length
  const picks = d.videoPickIds.flatMap(key => {
    const selected = d.items.find(i => i.id === key)
    const image = M.getActiveItemImagePath(selected)
    return image && selected ? [{ image, selected }] : []
  })
  const pending = (scope: 'all' | 'selected' | 'stale') => M.computePendingItemIds(d, scope, s.skipExisting).targetIds
  const all = pending('all')
  const selected = pending('selected')
  const stale = pending('stale')
  const setSettings = (values: Partial<M.StoryboardModeSettings>) => update({ settings: { ...d.settings, ...values } })
  const edit = (values: Partial<M.StoryboardItem>) => change(item.id, values)
  const settings = () => {
    if (mode === 'comic') {
      const a = modes.comic.settings
      return <>
        {number('页数', a.pageCount, 24, pageCount => setSettings({ pageCount }))}
        {choice('分格布局', a.defaultLayout, M.COMIC_LAYOUTS, defaultLayout => setSettings({ defaultLayout }))}
        {choice('阅读顺序', a.readingOrder, M.COMIC_READING_ORDERS, readingOrder => setSettings({ readingOrder } as M.ComicSettings))}
        {check('接续上一话', a.continuePrevious, continuePrevious => setSettings({ continuePrevious }))}
        {a.continuePrevious && field('前情摘要', a.previousSummary, previousSummary => setSettings({ previousSummary }), 3)}
      </>
    }
    if (mode === 'film') {
      const a = modes.film.settings
      return <>{number('镜头数', a.shotCount, 24, shotCount => setSettings({ shotCount }))}
        {number('目标时长（秒）', a.targetDuration, 600, targetDuration => setSettings({ targetDuration }), 2)}</>
    }
    if (mode === 'picture_book') {
      const a = modes.picture_book.settings
      return <>{number('页数', a.pageCount, 24, pageCount => setSettings({ pageCount }))}
        {choice('阅读年龄', a.ageRange, M.BOOK_AGE_RANGES, ageRange => setSettings({ ageRange }))}
        {choice('旁白长度', a.narrationLength, M.BOOK_NARRATION_LENGTHS, narrationLength => setSettings({ narrationLength } as M.PictureBookSettings))}
        {check('无字插画', a.wordless, wordless => setSettings({ wordless }))}</>
    }
    if (product) {
      const a = modes.ecommerce.settings
      return <>{number('画面数', a.itemCount, 20, itemCount => setSettings({ itemCount }))}
        {choice('用途', a.deliverableType, M.ECOMMERCE_DELIVERABLES, deliverableType => setSettings({ deliverableType } as M.EcommerceSettings))}
        {field('目标人群', a.targetAudience, targetAudience => setSettings({ targetAudience }))}
        {field('已确认卖点', a.confirmedPoints, confirmedPoints => setSettings({ confirmedPoints }), 3)}</>
    }
    const a = modes.grid9.settings
    return <>{field('开始', a.startState, startState => setSettings({ startState }))}
      {field('结束', a.endState, endState => setSettings({ endState }))}
      {field('动作变化', a.motionChange, motionChange => setSettings({ motionChange }))}
      {check('固定机位与背景', a.lockCameraAndBg, lockCameraAndBg => setSettings({ lockCameraAndBg }))}</>
  }
  const modesBar = <div className="sb-modes">{M.STORYBOARD_MODES.map(m =>
    <button key={m.id} title={m.description} aria-pressed={mode === m.id} disabled={busy} onClick={() => {
      if (mode !== m.id) { c.setError(''); save({ mode: m.id, ratio: m.defaultRatio }) }
    }}>{m.shortLabel}</button>)}</div>
  const script = <><textarea aria-label="创作原稿" rows={open ? 5 : 2} placeholder={data.upstreamText ? '已接入上游文本，可补充要求' : product ? '描述商品和广告需求…' : '输入故事或连接智能对话…'}
    value={s.rawDraft} onChange={e => save({ rawDraft: e.target.value, usePolished: false })} />
    {data.upstreamText && <details><summary>已接入上游文本</summary><p>{data.upstreamText}</p></details>}</>
  const planButton = <button className="primary" disabled={busy || !!d.awaitingConfirmItemId} onClick={() => void c.plan()}>{d.lastPlannedAt ? '重新规划未锁定项' : '生成分镜'}</button>
  const tiles = <div className={'sb-tiles nowheel' + (grid ? ' is-grid' : '')}>{d.items.map((it, n) => {
    const src = M.getActiveItemImagePath(it)
    return <button key={it.id} title={it.error || it.staleReason || it.title} data-story-tile="" data-upload-tile-path={src}
      aria-pressed={it.id === item?.id} disabled={busy} onClick={() => { update({ activeItemId: it.id }, false); if (!open) show() }}>
      {src ? <NodeImage path={src} label={it.title} /> : <span>{it.title}</span>}
      <b>{it.selected ? '✓ ' : ''}{n + 1}{it.locked ? ' · 锁' : ''}{it.stale || it.error ? ' !' : ''}</b>
    </button>
  })}</div>
  const status = progress ? <div className="sb-row" role="status"><strong>{data.upstreamWaitingLabel || progress}</strong>
    <button onClick={c.cancel}>停止</button></div> : c.error ? <div role="alert">{c.error}</div> : null
  const runButtons = !busy && d.items.some(i => i.status === 'running')
    ? <button onClick={() => void c.syncPending()}>同步已有生图任务</button>
    : d.awaitingConfirmItemId ? <div className="sb-row">
    <button disabled={busy} onClick={() => update({ activeItemId: d.awaitingConfirmItemId }, false)}>查看待确认图</button>
    <button disabled={busy} className="primary" onClick={c.confirm}>确认这张图</button></div> : <div className="sb-row">
    {d.remainingQueueIds?.length ? <button disabled={busy} onClick={() => void c.generate(d.remainingQueueIds!, true)}>继续 {d.remainingQueueIds.length} 张</button> : null}
    <button disabled={busy || !selected.length} onClick={() => void c.generate(selected)}>生成选中 · {selected.length}</button>
    <button className="primary" disabled={busy || !all.length || !d.items.some(i => i.prompt.trim())} onClick={() => void c.generate(all)}>全部生成 · {all.length} 张</button>
  </div>
  function references(paths: string[], set: (paths: string[]) => void) {
    return <div className="sb-row">{paths.map(p => <button className="sb-ref" key={p} title="移除参考图" onClick={() => set(paths.filter(v => v !== p))}>
      <NodeImage path={p} label="参考图" />×</button>)}
      <button onClick={async () => {
        try {
          const files = await api.pickImageFiles(true)
          if (files.length) set([...new Set([...paths, ...files])])
        } catch (e) { c.setError(String(e)) }
      }}>＋ 本地</button>
      <button onClick={() => {
        dialog.current?.close()
        data.pickCanvasImages?.(paths, 20, result => { set(result); show() })
      }}>画布选择</button></div>
  }
  function show() { setOpen(true); dialog.current?.showModal() }
  const linked = data.connected?.image ?? []
  function addSubject(paths: string[]) {
    const sub = M.createStoryboardSubject((product ? '商品' : '主体') + (s.subjects.length + 1), mode, paths)
    save({ subjects: [...s.subjects, sub], modes: Object.fromEntries(M.STORYBOARD_MODES.map(({ id: key }) => [key, {
      ...modes[key], items: modes[key].items.map(i => ({ ...i, subjectIds: [...i.subjectIds, sub.id] })),
    }])) as M.StoryboardState['modes'] })
  }
  const setup = <fieldset disabled={busy} className="sb-stack">
    <strong>创作资料</strong>{script}
    <div className="sb-row"><button onClick={() => void c.plan(true)}>智能润色</button>
      {s.polishedDraft && check('使用润色稿', s.usePolished, usePolished => save({ usePolished }))}</div>
    {s.polishedDraft && field('润色稿', s.polishedDraft, polishedDraft => save({ polishedDraft }), 4)}
    <div className="sb-pair">{settings()}</div>
    <strong>{product ? '商品' : '角色与主体'} · 已连接 {linked.length} 张</strong>
    {linked.length > 0 && <div className="sb-row">{linked.map(p => <button className="sb-ref" key={p} title="绑定为单独主体" onClick={() => addSubject([p])}>
      <NodeImage path={p} label="连线主体" />＋</button>)}</div>}
    {s.subjects.map(sub => {
      const modify = (values: Partial<M.StoryboardSubject>) => save({ subjects: s.subjects.map(x => x.id === sub.id ? { ...x, ...values } : x) })
      return <div className="sb-box sb-stack" key={sub.id}>
        {field('名称', sub.name, name => modify({ name }))}
        {field('特征', sub.description, description => modify({ description }))}
        {references(sub.imagePaths, imagePaths => modify({ imagePaths }))}
        <div className="sb-row">{(product ? M.ECOMMERCE_LOCK_OPTIONS : M.SUBJECT_LOCK_OPTIONS).map(o =>
          <span key={o.value}>{check('锁定' + o.label, sub.locks.includes(o.value), () => modify({ locks: toggle(sub.locks, o.value) }))}</span>)}
          <button onClick={() => save({ subjects: s.subjects.filter(x => x.id !== sub.id) })}>移除</button></div>
      </div>
    })}
    <button onClick={() => addSubject([])}>＋ 添加{product ? '商品' : '主体'}</button>
    <strong>画风参考 · 已连接 {data.connected?.['image:style']?.length ?? 0} 张</strong>
    {references(s.localStylePaths, localStylePaths => save({ localStylePaths }))}
    <ModelFields label="分析" providers={c.chat.providers} value={c.chat.selection} onChange={textModel => save({ textModel })} />
    {planButton}
  </fieldset>

  const shot = item && <fieldset className="sb-stack" disabled={busy}>
    <div className="sb-row"><strong>{index + 1} / {d.items.length}</strong>
      {check('选中', item.selected, selected => edit({ selected }))}
      {check('锁定规划', item.locked, locked => edit({ locked }))}
      {[-1, 1].map(offset => <button key={offset} disabled={!d.items[index + offset]}
        onClick={() => update(M.reorderDraftItems(d, index, index + offset))}>{offset < 0 ? '前移' : '后移'}</button>)}</div>
    {path && <div className="sb-preview"><NodeImage path={path} label={item.title} /></div>}
    {item.stale && <small>{item.staleReason}</small>}
    {item.error && !c.error && <div role="alert">{item.error}</div>}
    {field('标题', item.title, title => edit({ title }))}
    {field('画面提示词', item.prompt, prompt => edit({ prompt }), 4)}
    <div className="sb-row">{check('引用画风', item.useStyleRef, useStyleRef => edit({ useStyleRef }))}
      {s.subjects.map(sub => <span key={sub.id}>{check(sub.name, item.subjectIds.includes(sub.id),
        () => edit({ subjectIds: toggle(item.subjectIds, sub.id) }))}</span>)}</div>
    {mode === 'comic' && <>
      {choice('本页布局', item.panelLayout, M.COMIC_LAYOUTS, panelLayout => edit({ panelLayout }))}
      {item.panels?.map((panel, n) => {
        const modify = (values: Partial<M.StoryboardComicPanel>) => edit({ panels: item.panels?.map(p => p.id === panel.id ? { ...p, ...values } : p) })
        return <div key={panel.id} className="sb-box sb-stack">
          {field('第 ' + (n + 1) + ' 格 · 动作', panel.action, action => modify({ action }))}
          <div className="sb-pair">{field('说话人', panel.speaker, speaker => modify({ speaker }))}
            {field('对白', panel.dialogue, dialogue => modify({ dialogue }))}</div>
          <button onClick={() => edit({ panels: item.panels?.filter(p => p.id !== panel.id) })}>删除这格</button>
        </div>
      })}
      <button onClick={() => edit({ panels: [...(item.panels ?? []), M.createComicPanel()] })}>＋ 添加分格</button>
    </>}
    {mode === 'film' && <>
      <div className="sb-pair">
        {choice('景别', item.shotSize, M.FILM_SHOT_SIZES, shotSize => edit({ shotSize }))}
        {choice('机位', item.cameraAngle, M.FILM_CAMERA_ANGLES, cameraAngle => edit({ cameraAngle }))}
        {choice('运镜', item.cameraMove, M.FILM_CAMERA_MOVES, cameraMove => edit({ cameraMove }))}
        {number('时长（秒）', item.duration ?? 4, 120, duration => edit({ duration }), 0.5)}
        {field('起始状态', item.startState, startState => edit({ startState }))}
        {field('结束状态', item.endState, endState => edit({ endState }))}</div>
      {field('主体动作', item.subjectAction, subjectAction => edit({ subjectAction }))}
      {field('视频提示词', item.videoPrompt, videoPrompt => edit({ videoPrompt }), 3)}
    </>}
    {mode === 'picture_book' && <>
      {check('跨页构图', item.isSpread, isSpread => edit({ isSpread }))}
      {choice('排版留白', item.textMargin, M.BOOK_MARGINS, textMargin => edit({ textMargin }))}
      {field('旁白', item.narration, narration => edit({ narration }), 3)}
    </>}
    {product && <>
      {field('主标题', item.headline, headline => edit({ headline }))}
      {field('卖点', item.sellingPoint, sellingPoint => edit({ sellingPoint }))}
      {field('场景', item.scene, scene => edit({ scene }))}
      {field('证明画面', item.proofVisual, proofVisual => edit({ proofVisual }))}
      {field('待补充', item.missingInfo, missingInfo => edit({ missingInfo }))}
    </>}
    {grid && field('动作阶段', item.motionPhase, motionPhase => edit({ motionPhase }))}
    {field('修改意见', item.revisionNote, revisionNote => edit({ revisionNote }), 2)}
    <div className="sb-row">
      {path && check('基于当前图', item.baseOnCurrent, baseOnCurrent => edit({ baseOnCurrent }))}
      {item.imageHistory.length > 1 && choice('历史版本', String(item.activeVersionIndex),
        item.imageHistory.map((_, n) => ({ value: String(n), label: '版本 ' + (n + 1) })),
        v => update(M.restoreItemVersion(d, item.id, Number(v))))}
      <button disabled={!!d.awaitingConfirmItemId && d.awaitingConfirmItemId !== item.id}
        onClick={() => void c.generate([item.id])}>{path ? '重绘当前图' : '生成当前图'}</button>
      {path && <button onClick={() => update({ videoPickIds: M.toggleVideoPick(d.videoPickIds, item.id) })}>
        {d.videoPickIds.includes(item.id) ? '取消选帧' : '选作首尾帧'}</button>}
    </div>
  </fieldset>
  const gridPath = grid && d.gridPreviewSignature === M.getGrid9SlotSignature(d.items) ? d.gridPreviewPath : undefined
  const output = <fieldset disabled={busy} className="sb-stack">
    <strong>生图设置</strong>
    <ModelFields label="生图" providers={c.image.providers} value={c.image.selection} onChange={imageModel => save({ imageModel })} />
    <div className="sb-pair">{choice('画幅', s.ratio, M.STORYBOARD_RATIOS, ratio => save({ ratio }))}
      {choice('分辨率', c.resolution, c.resolutions, resolution => save({ resolution: resolution as M.StoryboardState['resolution'] }))}</div>
    {c.caps.supportsQuality && choice('质量', s.quality, [
      { value: 'auto', label: '自动' }, { value: 'low', label: '低' }, { value: 'medium', label: '中' }, { value: 'high', label: '高' },
    ], quality => save({ quality: quality as M.StoryboardState['quality'] }))}
    {choice('生成方式', s.executionMode, M.EXECUTION_MODES, value => save({ executionMode: value as M.StoryboardExecutionMode }))}
    <small>{M.EXECUTION_MODES.find(o => o.value === s.executionMode)?.hint}</small>
    {check('跳过已有图片', s.skipExisting, skipExisting => save({ skipExisting }))}
    {runButtons}
    {!!stale.length && !d.awaitingConfirmItemId && <button onClick={() => void c.generate(stale)}>更新待复核项 · {stale.length} 张</button>}
    {!!total && <>
      <strong>导出 · {total} 张</strong>
      <div className="sb-row">
        <button onClick={() => void c.download('zip')}>ZIP</button>
        <button onClick={() => void c.download('long_image')}>长图</button>
        <button onClick={() => void c.download('pdf')}>PDF</button>
      </div>
      {grid && !gridPath && <button onClick={() => void c.preview()}>生成九宫格拼版</button>}
      {gridPath && <button className="sb-preview" title="放入画布" onClick={() => {
        data.onBatchStitched?.(id, gridPath, '九宫格.png'); dialog.current?.close()
      }}><NodeImage path={gridPath} label="拼版" />放入画布</button>}
      <strong>视频首尾帧</strong>
      <div className="sb-pair">{['首帧', '尾帧'].map((label, n) => <div key={label} className="sb-box">
        {label}{picks[n] && <NodeImage path={picks[n].image} label={label} />}</div>)}</div>
      {picks.length === 2 ? <div className="sb-row">
        <button onClick={() => update({ videoPickIds: M.swapVideoPick(d.videoPickIds) })}>互换</button>
        <button onClick={() => {
          data.onFrameVideo?.(id, picks.map(p => p.image), picks.map(p => p.selected.videoPrompt || p.selected.prompt).join('\n'))
          dialog.current?.close()
        }}>连接视频节点</button>
      </div> : <small>依次选两张成图作为首帧和尾帧</small>}
    </>}
  </fieldset>
  const count = <div className="sb-row"><strong>{meta.label}</strong><span>{total} / {d.items.length} {meta.unit}</span>
    {mode === 'film' && <span>共 {M.getModeTotalDuration(modes.film)} 秒</span>}</div>
  return <div className="sb-root sb-stack">
    {modesBar}
    <fieldset disabled={busy} className="sb-stack">{script}</fieldset>
    <div className="sb-row">{planButton}<button onClick={show}>展开编辑 ↗</button></div>
    {!!d.items.length && <>{count}{tiles}{runButtons}</>}
    {!open && status}
    <NodeDialogFrame dialog={dialog} title="智能分镜" className="sb-editor" onOpenChange={setOpen} closeIcon>
      {open && <div className="sb-root sb-stack">
        {modesBar}{status}
        <div className="sb-columns">
          {setup}
          <div className="sb-stack sb-center">{count}{tiles}
            {!grid && <button disabled={busy || d.items.length >= (product ? 20 : 24)} onClick={() => {
              const next = M.createBlankItem(mode, d.items.length, s.subjects.map(sub => sub.id))
              update({ items: [...d.items, next], activeItemId: next.id })
            }}>＋ 手动添加一{meta.unit}</button>}
            {shot}
          </div>
          {output}
        </div>
      </div>}
    </NodeDialogFrame>
  </div>
}
