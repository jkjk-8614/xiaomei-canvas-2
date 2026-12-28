import { useState } from 'react'
import { api } from '../../../api'
import { useWorkbench } from '../../../store'
import {
  IconChevronDown, IconDoc, IconPalette, IconPlus, IconRefresh, IconSliders, IconUsers, IconX,
} from '../../../components/NavIcons'
import { ModelFields, NodeImage, NodeMedia } from '../graph/CanvasNodeTools'
import type { AdvancedData } from '../graph/advancedTypes'
import { Handle, Position } from '@xyflow/react'
import { cleanAssetName, isGeneratedAssetName, roles, splitSubject, useWorkshopScript } from './useWorkshopScript'
import type { useCanvasStoryboardState } from './useCanvasStoryboardState'
import * as M from './canvasStoryboardModel'
import { VIDEO_MODES, type VideoModeKey } from './canvasVideoOptions'
import { resolveVideoSettings, videoChoices } from './videoSettings'
import { clipSource, workshopInput, workshopTargets } from './workshopPlan'
import { useWorkshopQueue } from './WorkshopQueue'
import './StoryboardWorkshop.css'

const PARALLEL_OPTIONS = [
  { value: 1, label: '每次 1 个（稳妥）' },
  { value: 2, label: '每次 2 个（推荐）' },
  { value: 3, label: '每次 3 个' },
  { value: 4, label: '每次 4 个' },
]

const VARIANT_OPTIONS = [
  { value: 1, label: '1 张（默认）' },
  { value: 2, label: '2 张备选' },
  { value: 3, label: '3 张备选' },
  { value: 4, label: '4 张备选' },
]

function summarizeShotText(row: M.StoryboardItem) {
  const raw = (row.prompt || row.videoPrompt || '').trim()
  if (!raw) return '待补充画面描述'
  let text = raw.split(/\r?\n/).find(line => line.trim())?.trim() ?? raw
  const prefixPattern = /^(?:画面描述|画面内容|视觉画面|分镜描述|场景描述|镜头描述|景别与角度|景别|运镜|主体动作)\s*[:：]\s*/u
  while (prefixPattern.test(text)) {
    const stripped = text.replace(prefixPattern, '').trim()
    if (!stripped || stripped === text) break
    text = stripped
  }
  return text
}

function shortShotNumber(title: string, index: number) {
  const matched = title.match(/\d+/)
  const num = matched ? Number(matched[0]) : index + 1
  return String(num).padStart(2, '0')
}

export function StoryboardWorkshop({ id, data, ui, open, expand }: {
  id: string; data: AdvancedData; ui: ReturnType<typeof useCanvasStoryboardState>
  open: boolean; expand: (value: boolean) => void
}) {
  const { c, s, d, busy, save, change, update, linkedSubjects, linkedStyles, styleImages, promptWired, subjectWired, styleWired } = ui
  const providers = useWorkbench(store => store.providers)
  const [editingPrompt, setEditingPrompt] = useState<string>()
  const [focusedSubjectId, setFocusedSubjectId] = useState<string>()
  const [motion, setMotion] = useState('')
  const choices = videoChoices(providers)
  const movie = s.movie ?? {}
  const settings = resolveVideoSettings({
    title: '', connected: {}, imageModel: movie,
    videoMode: movie.mode ?? 'image', videoAspect: movie.aspect || s.ratio, videoResolution: movie.resolution,
  }, choices)
  const { active, model, caps, aspect, resolution } = settings
  const direct = !!movie.direct
  const selectedMode = direct ? (caps.modes.includes('auto') ? 'auto' : 'image') : settings.selectedMode
  const modeLabel = direct ? '用参考图直出视频' : VIDEO_MODES[selectedMode][0]
  const configure = (patch: Partial<typeof movie>) => save({ movie: { ...movie, ...patch } })
  const { workers, submit } = useWorkshopQueue(id, c, selectedMode)
  const rows = d.items
  const targets = workshopTargets(rows, false, true)
  const videos = workshopTargets(rows, s.skipExisting, true)
  const images = workshopTargets(rows, s.skipExisting, false)
  const failed = targets.filter(row => row.clip?.videoStatus === 'FAILED')
  const failedImages = targets.filter(row => row.status === 'failed')
  const selectedRowCount = rows.filter(row => row.selected).length
  const totalSeconds = rows.reduce((sum, row) => sum + (row.duration ?? 0), 0)

  const append = (paths: string[]) => {
    const items = [...rows, ...paths.map((path, i) => M.createBlankItem('film', rows.length + i, path ? [] : s.subjects.map(sub => sub.id), {
      videoPrompt: motion,
      ...(path && {
        imageHistory: [{ id: crypto.randomUUID(), path, confirmed: true, createdAt: Date.now() }],
        activeVersionIndex: 0,
        status: 'succeeded' as const,
      }),
    }))]
    update({ items, activeItemId: items.at(-1)?.id })
    expand(true)
  }

  function describe() {
    void c.action('正在按图片写动作描述…', async run => {
      const { providerId, model } = c.chat.selection
      if (!providerId || !model) throw Error('请先在 API 设置中配好支持识图的对话模型')
      await c.inputs()
      const list = targets.filter(row => M.getActiveItemImagePath(row))
      if (!list.length) throw Error('请先选择已经有图片的镜头')
      let failure = ''
      for (const [index, row] of list.entries()) {
        await c.waitForSlot(run)
        if (run.stopped) return
        c.setProgress(`正在帮写动作描述 ${index + 1} / ${list.length}`)
        try {
          run.chatId = crypto.randomUUID()
          const result = await api.runCanvasChatStream({
            providerId, model, runId: run.chatId,
            imagePaths: [M.getActiveItemImagePath(row)!],
            userPrompt: '根据这张首帧图片写一段图生视频提示词，包含主体动作、运镜与结束状态。保持主体和场景一致，只输出提示词。' + motion,
          })
          if (!run.stopped && result.reply.trim()) change(row.id, { videoPrompt: result.reply.trim() })
        } catch (e) { failure = row.title + ' · ' + String(e) }
      }
      if (failure) throw Error(failure)
    })
  }

  const canChain = !direct && selectedMode !== 'text' && s.executionMode !== 'refined'
  const script = useWorkshopScript(data, ui)
  const [review, setReview] = useState<{ kind: 'image' | 'video' | 'chain'; ids: string[]; signature: string }>()
  const signature = JSON.stringify([s, data.shotTables, linkedSubjects, styleImages, active?.id, model, c.image.selection])
  const pending = review?.signature === signature && !script.blocked ? review : undefined

  function request(kind: 'image' | 'video' | 'chain', list: M.StoryboardItem[]) {
    if (script.blocked || busy || (direct && kind !== 'video')) return
    c.setError('')
    setReview({ kind, ids: list.map(row => row.id), signature })
  }

  const checked = rows.filter(row => pending?.ids.includes(row.id))
  const needsImages = checked.filter(row => pending?.kind === 'image'
    || (pending?.kind === 'chain' && !M.getActiveItemImagePath(row)))
  const variantCount = s.executionMode === 'fast' ? movie.variants ?? 1 : 1
  const imageCount = needsImages.length * variantCount
  const ready = checked.filter(row => {
    if (pending?.kind === 'image' || selectedMode === 'text') return true
    const input = workshopInput(s, row, selectedMode, linkedSubjects, styleImages)
    if (direct) return !!input.videoReferences?.length
    const next = rows[rows.indexOf(row) + 1]
    const available = (item?: M.StoryboardItem) => !!item && (!!M.getActiveItemImagePath(item) || needsImages.includes(item))
    if (selectedMode === 'keyframes') return available(row) && available(next)
    return available(row) || (selectedMode === 'auto' && !!input.videoReferences?.length)
  })
  const unused = s.subjects.filter(sub => !rows.some(row => row.subjectIds.includes(sub.id)))
  const directIssues = direct ? checked.flatMap(row => {
    const input = workshopInput(s, row, selectedMode, linkedSubjects, styleImages)
    const resolved = resolveVideoSettings(input, choices)
    const count = input.videoReferences?.length ?? 0
    const limit = Math.min(resolved.caps.maxImages, resolved.caps.maxTotalReferences, selectedMode === 'image' ? 1 : Infinity)
    if (!count) return [row.title + ' 还没勾选参考图']
    if (resolved.selectedMode !== selectedMode || count > limit || resolved.visibleReferences.length !== count) {
      return [row.title + ' 已选 ' + count + ' 张参考图，当前模型最多支持 ' + limit + ' 张，请减少素材或换个视频模型']
    }
    return []
  }) : []
  const issue = directIssues.length ? directIssues.join('；') : needsImages.length && !c.image.selection.model ? '请先在上方选好生图模型'
    : needsImages.some(row => !row.prompt.trim()) ? '有镜头还没写画面描述，请先补充'
      : pending?.kind !== 'image' && ready.some(row => !(row.videoPrompt?.trim() || row.prompt.trim())) ? '有镜头还没写动作描述，请先补充'
        : !ready.length ? '当前没有可生成的镜头，请先补充参考图或换一种制作方式' : ''

  function confirm() {
    if (!pending || issue || busy) return
    setReview(undefined)
    if (pending.kind === 'image') void c.generate(pending.ids, false, selectedMode)
    else void submit(checked, pending.kind === 'chain')
  }

  const subjectStats = s.subjects.map(sub => {
    const { role, name } = splitSubject(sub)
    const count = rows.filter(row => row.subjectIds.includes(sub.id)).length
    const isGarbage = count === 0 && isGeneratedAssetName(name)
    const displayName = isGarbage ? '' : name
    const universal = role === '风格' || role === '通用'
    return { sub, role, name, displayName, count, universal }
  })
  const matchedSubjectCount = subjectStats.filter(item => item.count > 0 || item.universal).length
  const unnamedSubjectCount = subjectStats.filter(item => !item.universal && !item.displayName.trim()).length

  function quickFillSuggestion(role: string, name: string) {
    const target = subjectStats.find(item => item.sub.id === focusedSubjectId && item.count === 0)
      ?? subjectStats.find(item => !item.universal && !item.displayName.trim())
      ?? subjectStats.find(item => !item.universal && item.count === 0)
      ?? subjectStats[0]
    if (!target) return
    script.rename(target.sub, role, name)
    setFocusedSubjectId(undefined)
  }

  const scriptStatus = script.tables.length > 1
    ? { text: '请只连一份脚本', tone: 'warn' as const }
    : script.table
      ? { text: `已连 ${script.shots.length} 个镜头`, tone: 'ok' as const }
      : data.upstreamText
        ? { text: '请改连分镜表的「全部」口', tone: 'warn' as const }
        : { text: '连左侧分镜表，或手动加镜头', tone: 'idle' as const }

  const subjectSummaryText = !s.subjects.length
    ? '选填'
    : matchedSubjectCount === s.subjects.length
      ? `${s.subjects.length} 张 · 已全部配好`
      : unnamedSubjectCount === s.subjects.length
        ? `${s.subjects.length} 张待起名`
        : `${matchedSubjectCount}/${s.subjects.length} 已配对`

  const advancedSummary = [
    !direct && c.resolution,
    resolution,
    `同时 ${movie.parallel ?? 2} 个`,
    !direct && variantCount > 1 && `每镜 ${variantCount} 版`,
  ].filter(Boolean).join(' · ')

  const localStyleOnly = styleImages.filter(path => !linkedStyles.includes(path))
  const uniformAspect = !movie.aspect || movie.aspect === s.ratio

  return (
    <div className={`sw-panel nodrag nopan${open ? ' is-open' : ''}`}>
      {/* 步骤 1：分镜脚本 */}
      <div className="sw-block">
        <div className="sw-port">
          <Handle
            id="prompt"
            type="target"
            position={Position.Left}
            title="连接左侧分镜表格的「全部」输出口"
            className={`xm-handle sb-port-handle${promptWired || script.table ? ' is-linked' : ''}`}
          />
          <span className="sw-port-label">
            <IconDoc size={13} />
            <strong>分镜脚本</strong>
          </span>
          <span className={`sw-port-status is-${scriptStatus.tone}`}>{scriptStatus.text}</span>
        </div>
        {script.changed && !busy && (
          script.shots.length ? (
            <div className="sw-notice">
              <span>上游脚本有更新</span>
              <button
                type="button"
                className="sw-btn is-accent"
                onClick={() => {
                  if (!rows.length || window.confirm('同步最新脚本？没改过的镜头会保留已有图片和视频，改动或删除的镜头会按新脚本更新。')) {
                    script.sync(true)
                  }
                }}
              >
                <IconRefresh size={12} />
                <span>同步 {script.shots.length} 镜</span>
              </button>
            </div>
          ) : (
            <p className="sw-inline-tip">脚本里还没有画面内容，先在分镜表里填写画面吧。</p>
          )
        )}
        {!script.table && !!data.workshopScript && (
          <p className="sw-inline-tip is-warn">脚本连线已断开，当前仍保留上次镜头；重连后可继续同步。</p>
        )}
      </div>

      {/* 步骤 2：角色与场景素材 */}
      <div className="sw-block">
        <div className="sw-port">
          <Handle
            id="image"
            type="target"
            position={Position.Left}
            title="连接左侧角色、场景或道具图片，填上脚本里的名字自动配对"
            className={`xm-handle sb-port-handle${subjectWired || s.subjects.length > 0 ? ' is-linked' : ''}`}
          />
          <span className="sw-port-label">
            <IconUsers size={13} />
            <strong>角色与场景</strong>
          </span>
          <span className={`sw-port-status${s.subjects.length > 0 && matchedSubjectCount === s.subjects.length ? ' is-ok' : unnamedSubjectCount > 0 ? ' is-warn' : ''}`}>
            {subjectSummaryText}
          </span>
          <button
            type="button"
            className="sw-link-btn"
            disabled={busy}
            onClick={async () => {
              try {
                const files = await api.pickImageFiles(true)
                if (files.length) {
                  save({
                    subjects: [
                      ...s.subjects,
                      ...files.map(path => {
                        const rawStem = path.split(/[\\/]/).pop()!.replace(/\.[^.]+$/, '')
                        return M.createStoryboardSubject('人物 · ' + cleanAssetName(rawStem), 'film', [path])
                      }),
                    ],
                  })
                }
              } catch (e) { c.setError(String(e)) }
            }}
          >
            <IconPlus size={12} />
            <span>添加图片</span>
          </button>
        </div>

        {!!s.subjects.length && (
          <fieldset className="sw-assets nowheel" disabled={busy}>
            {subjectStats.map(({ sub, role, displayName, count, universal }) => {
              const isLinked = sub.imagePaths.some(path => linkedSubjects.includes(path))
              const statusTone = count > 0 || universal ? 'is-matched' : !displayName.trim() ? 'is-empty' : 'is-unmatched'
              const statusLabel = count > 0 ? `用于 ${count} 镜` : universal ? '全镜共用' : !displayName.trim() ? '待起名' : '未找到'
              const statusTitle = statusTone === 'is-unmatched'
                ? '脚本里没找到这个名字，可核对拼写，或打开分镜表手动勾选'
                : statusTone === 'is-empty'
                  ? '填上脚本里对应的角色或场景名字，同一人物多张图可填同名'
                  : undefined
              return (
                <div className={`sw-asset${isLinked ? ' is-linked' : ''}`} key={sub.id}>
                  <span className="sw-asset-thumb">
                    {sub.imagePaths[0] ? <NodeImage path={sub.imagePaths[0]} label={displayName || role} thumbnail /> : <small>无图</small>}
                  </span>
                  <select
                    aria-label="素材类型"
                    className="sw-asset-role"
                    value={role}
                    onChange={e => script.rename(sub, e.target.value, displayName)}
                  >
                    {roles.map(v => <option key={v} value={v}>{v}</option>)}
                  </select>
                  <input
                    aria-label="脚本中的素材名称"
                    className="sw-asset-name"
                    value={displayName}
                    placeholder={universal ? '备注名称（选填）' : '填脚本里的名字'}
                    onFocus={() => setFocusedSubjectId(sub.id)}
                    onChange={e => script.rename(sub, role, e.target.value)}
                  />
                  <span className={`sw-asset-state ${statusTone}`} title={statusTitle}>
                    {statusLabel}
                  </span>
                  {!isLinked && (
                    <button
                      type="button"
                      className="sw-asset-remove"
                      aria-label="移除素材"
                      title="移除这张素材"
                      onClick={() => save({ subjects: s.subjects.filter(item => item.id !== sub.id) })}
                    >
                      <IconX size={12} />
                    </button>
                  )}
                </div>
              )
            })}
          </fieldset>
        )}

        {!!script.missingSuggestions.length && (
          <div className="sw-suggest-row" aria-label="脚本中待配对的名称">
            <span>{s.subjects.length ? '点一下快填：' : '脚本待配图：'}</span>
            {script.missingSuggestions.map(item => (
              s.subjects.length ? (
                <button
                  key={item.key}
                  type="button"
                  className="sw-suggest-chip"
                  disabled={busy}
                  title={`填入「${item.name}」并自动匹配脚本镜头`}
                  onClick={() => quickFillSuggestion(item.role, item.name)}
                >
                  {item.name}
                </button>
              ) : (
                <span key={item.key} className="sw-suggest-chip is-static">{item.name}</span>
              )
            ))}
          </div>
        )}
      </div>

      {/* 步骤 3：统一画风（紧凑单行） */}
      <div className="sw-block">
        <div className="sw-port">
          <Handle
            id="image:style"
            type="target"
            position={Position.Left}
            title="连接或选择一张画风参考图，所有镜头都会参考它的色调与画风"
            className={`xm-handle sb-port-handle${styleWired || styleImages.length > 0 ? ' is-linked' : ''}`}
          />
          <span className="sw-port-label">
            <IconPalette size={13} />
            <strong>统一画风</strong>
          </span>
          <span className={`sw-port-status${styleImages.length ? ' is-ok' : ''}`}>
            {styleImages.length ? `${styleImages.length} 张 · 全镜共用` : '选填 · 全镜共用'}
          </span>
          <button
            type="button"
            className="sw-link-btn"
            disabled={busy}
            onClick={async () => {
              try {
                const files = await api.pickImageFiles(true)
                if (files.length) save({ localStylePaths: [...new Set([...s.localStylePaths, ...files])] })
              } catch (e) { c.setError(String(e)) }
            }}
          >
            <IconPlus size={12} />
            <span>选图</span>
          </button>
        </div>
        {!!styleImages.length && (
          <div className="sw-style-strip">
            {linkedStyles.map(path => (
              <span key={`link-${path}`} className="sw-style-thumb is-linked" title="来自画布连线的画风参考图">
                <NodeImage path={path} label="画风参考" thumbnail />
              </span>
            ))}
            {localStyleOnly.map(path => (
              <button
                key={`local-${path}`}
                type="button"
                className="sw-style-thumb is-removable"
                disabled={busy}
                title="点击移除这张画风图"
                onClick={() => save({ localStylePaths: s.localStylePaths.filter(item => item !== path) })}
              >
                <NodeImage path={path} label="画风参考" thumbnail />
                <span className="sw-style-remove" aria-hidden="true">×</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* 收起态镜头清单预览 + 唯一清晰主按钮 */}
      {!open && (
        <div className="sw-block sw-compact-foot">
          {!!rows.length && (
            <div className="sw-summary nowheel" aria-label="镜头概览">
              {rows.map((row, index) => {
                const hasVideo = Boolean(row.clip?.resultPath)
                const hasImage = Boolean(M.getActiveItemImagePath(row))
                const refCount = row.subjectIds.length
                return (
                  <div className="sw-summary-item" key={row.id}>
                    <span className="sw-shot-num">{shortShotNumber(row.title, index)}</span>
                    <span className="sw-shot-desc" title={row.prompt || row.videoPrompt}>{summarizeShotText(row)}</span>
                    <span className="sw-shot-meta">
                      {hasVideo ? <em className="is-done">已成片</em> : hasImage ? <em className="is-img">已出图</em> : null}
                      {refCount > 0 && <small>{refCount} 图</small>}
                      {!!row.duration && <small>{row.duration}秒</small>}
                    </span>
                  </div>
                )
              })}
            </div>
          )}

          <div className="sw-cta-bar">
            {!script.table && !data.workshopScript && !rows.length && (
              <button
                type="button"
                className="sw-btn"
                disabled={busy}
                onClick={async () => {
                  try { const files = await api.pickImageFiles(true); if (files.length) append(files) }
                  catch (e) { c.setError(String(e)) }
                }}
              >
                批量导图
              </button>
            )}
            <button
              type="button"
              className="primary sw-main-cta"
              onClick={() => expand(true)}
            >
              {rows.length ? '打开分镜表 · 核对与生成' : '打开分镜表'}
            </button>
          </div>
        </div>
      )}

      {workers}

      {/* 展开态：精简 3 项直出 + 更多设置折叠 + 清爽表格 + 单一主操作 */}
      {open && (
        <div className="sw-workspace">
          <div className="sw-workspace-head">
            <div className="sw-mode-switch" role="group" aria-label="选择制作方式">
              <button
                type="button"
                aria-pressed={!direct}
                disabled={busy || script.blocked || !!pending}
                onClick={() => configure({ direct: false })}
              >
                先画图再做视频
              </button>
              <button
                type="button"
                aria-pressed={direct}
                disabled={busy || script.blocked || !!pending}
                onClick={() => configure({ direct: true })}
              >
                直接用参考图做视频
              </button>
            </div>
            <span className="sw-workspace-meta">
              {rows.length} 个镜头{totalSeconds > 0 ? ` · ${totalSeconds} 秒` : ''}
            </span>
            <button type="button" className="sw-btn" onClick={() => expand(false)}>
              收起分镜表
            </button>
          </div>

          {direct && (
            <p className="sw-mode-note">仅把每镜勾选的角色/场景图和统一画风送去生成视频，不会画分镜图。</p>
          )}

          <fieldset className="sw-workspace-body" disabled={busy || script.blocked || !!pending}>
            {/* 80% 常用的 2~3 项直接露出：生图模型 / 视频模型 / 画面比例 */}
            <div className="sw-core-bar" data-direct={direct}>
              {!direct && (
                <ModelFields
                  label="生图"
                  providers={c.image.providers}
                  value={c.image.selection}
                  onChange={imageModel => save({ imageModel })}
                />
              )}
              <ModelFields
                label="视频"
                providers={choices.providers}
                value={{ providerId: active?.id, model }}
                modelsFor={p => choices.modelsByProvider.get(p.id) ?? []}
                onChange={value => configure({ ...value, mode: 'image', resolution: undefined })}
              />
              <label className="sw-core-ratio">
                <span>画面比例</span>
                <select
                  aria-label="画面比例"
                  value={direct ? aspect : s.ratio}
                  onChange={e => {
                    const nextRatio = e.target.value
                    if (direct) {
                      configure({ aspect: nextRatio })
                    } else {
                      save({
                        ratio: nextRatio,
                        ...(uniformAspect && caps.aspects.includes(nextRatio) ? { movie: { ...movie, aspect: nextRatio } } : {}),
                      })
                    }
                  }}
                >
                  {(direct ? caps.aspects : M.STORYBOARD_RATIOS).map(v => <option key={v} value={v}>{v}</option>)}
                </select>
              </label>
            </div>

            {/* 低频/专业参数折叠进「更多设置」 */}
            <details className="sw-more-settings">
              <summary>
                <IconSliders size={13} />
                <span className="sw-more-title">更多设置</span>
                <span className="sw-more-summary">{advancedSummary}</span>
                <span className="sw-more-chevron" aria-hidden="true">
                  <IconChevronDown size={13} />
                </span>
              </summary>
              <div className="sw-more-grid">
                {!direct && (
                  <label>
                    <span>图片清晰度</span>
                    <select value={c.resolution} onChange={e => save({ resolution: e.target.value as M.StoryboardState['resolution'] })}>
                      {c.resolutions.map(v => <option key={v} value={v}>{v}</option>)}
                    </select>
                  </label>
                )}
                <label>
                  <span>视频清晰度</span>
                  <select value={resolution} onChange={e => configure({ resolution: e.target.value })}>
                    {caps.resolutions.map(v => <option key={v} value={v} disabled={!!caps.resolutionReasons[v]}>{v}</option>)}
                  </select>
                </label>
                {!direct && (
                  <label>
                    <span>视频参考方式</span>
                    <select value={selectedMode} onChange={e => configure({ mode: e.target.value as VideoModeKey })}>
                      {caps.modes.map(item => <option key={item} value={item}>{VIDEO_MODES[item][0]}</option>)}
                    </select>
                  </label>
                )}
                {!direct && (
                  <label>
                    <span>视频比例</span>
                    <select value={aspect} onChange={e => configure({ aspect: e.target.value })}>
                      {caps.aspects.map(v => <option key={v} value={v}>{v}</option>)}
                    </select>
                  </label>
                )}
                <label>
                  <span>同时生成几个</span>
                  <select value={movie.parallel ?? 2} onChange={e => configure({ parallel: +e.target.value })}>
                    {PARALLEL_OPTIONS.map(opt => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
                  </select>
                </label>
                {!direct && (
                  <label>
                    <span>每镜画几版备选</span>
                    <select
                      disabled={s.executionMode !== 'fast'}
                      value={variantCount}
                      onChange={e => configure({ variants: +e.target.value })}
                    >
                      {VARIANT_OPTIONS.map(opt => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
                    </select>
                  </label>
                )}
              </div>
              {selectedMode === 'keyframes' && (
                <p className="sw-more-hint">首尾帧模式会自动拿本镜作开头、下一镜作结尾，缺图的镜头会自动跳过。</p>
              )}
            </details>

            {/* 无脚本时的快捷添镜与批量动作词条 */}
            {!script.table && (
              <div className="sw-manual-bar">
                <button type="button" className="sw-btn" onClick={() => append([''])}>
                  <IconPlus size={12} />
                  <span>添加镜头</span>
                </button>
                {!!linkedSubjects.length && (
                  <button type="button" className="sw-btn" onClick={() => append(linkedSubjects)}>
                    用连入图建镜头
                  </button>
                )}
                <input
                  className="sw-motion-input"
                  placeholder="输入统一的动作描述，或填想让 AI 侧重的要求…"
                  value={motion}
                  onChange={e => setMotion(e.target.value)}
                />
                <button
                  type="button"
                  className="sw-btn"
                  disabled={!motion.trim() || !targets.length}
                  onClick={() => update({
                    items: rows.map(row => targets.includes(row) ? { ...row, videoPrompt: motion } : row),
                  })}
                >
                  套用到 {targets.length} 镜
                </button>
                <button type="button" className="sw-btn" onClick={describe}>
                  AI 帮写动作描述
                </button>
              </div>
            )}

            {/* 拍平的分镜核对表格 */}
            <div className="sw-scroll nowheel" data-direct={direct}>
              <div className="sw-row sw-head">
                <label className="sw-check-label">
                  <input
                    type="checkbox"
                    checked={!!rows.length && rows.every(row => row.selected)}
                    onChange={e => update({ items: rows.map(row => ({ ...row, selected: e.target.checked })) })}
                  />
                  <span>镜号</span>
                </label>
                <span>所用素材</span>
                {!direct && <><span>画面描述（生图）</span><span>分镜图</span></>}
                <span>动作描述（视频）</span>
                <span>时长</span>
                <span>视频成片</span>
              </div>

              {!rows.length && (
                <div className="sw-empty-table">
                  还没有镜头，连入左侧分镜表或点上方「添加镜头」开始吧。
                </div>
              )}

              {rows.map((row, i) => {
                const path = M.getActiveItemImagePath(row)
                const input = workshopInput(s, row, selectedMode, linkedSubjects, styleImages)
                const actual = resolveVideoSettings(input, choices).duration
                const clip = row.clip
                const rowNo = row.title.replace(/^镜头\s*/, '') || String(i + 1)
                return (
                  <div
                    className={`sw-row${row.locked ? ' is-locked' : ''}`}
                    key={row.id}
                    data-selected={row.selected}
                  >
                    <div className="sw-col-id">
                      <label className="sw-check-label" title={row.title}>
                        <input
                          type="checkbox"
                          checked={row.selected}
                          onChange={e => change(row.id, { selected: e.target.checked })}
                        />
                        <strong>{rowNo}</strong>
                      </label>
                      <button
                        type="button"
                        className={`sw-lock-btn${row.locked ? ' is-active' : ''}`}
                        title={row.locked ? '点击解除锁定，允许批量修改或重新生成' : '锁定后批量生成时会跳过这一镜'}
                        onClick={() => change(row.id, { locked: !row.locked })}
                      >
                        {row.locked ? '已锁定' : '锁定'}
                      </button>
                    </div>

                    <div className="sw-refs">
                      {s.subjects.map(sub => {
                        const checkedRef = row.subjectIds.includes(sub.id)
                        const { role, name } = splitSubject(sub)
                        const shortLabel = isGeneratedAssetName(name) ? role : (name || role)
                        return (
                          <label
                            key={sub.id}
                            className={`sw-ref-chip${checkedRef ? ' is-checked' : ''}`}
                            title={sub.name}
                          >
                            <input
                              type="checkbox"
                              checked={checkedRef}
                              disabled={row.locked}
                              onChange={e => change(row.id, {
                                subjectIds: e.target.checked
                                  ? [...row.subjectIds, sub.id]
                                  : row.subjectIds.filter(v => v !== sub.id),
                              })}
                            />
                            {sub.imagePaths[0]
                              ? <NodeImage path={sub.imagePaths[0]} label={shortLabel} thumbnail />
                              : <span>{shortLabel}</span>}
                            <span className="sw-ref-name">{shortLabel}</span>
                          </label>
                        )
                      })}
                      {!s.subjects.length && (
                        <small className="sw-muted">{linkedSubjects.length ? '自动共用连入图' : '未添加素材'}</small>
                      )}
                    </div>

                    {!direct && (
                      <>
                        <div className="sw-col-prompt">
                          <textarea
                            aria-label={row.title + ' 生图提示词'}
                            disabled={row.locked}
                            value={row.prompt}
                            placeholder="描述这一镜的画面构图、人物和场景…"
                            onChange={e => change(row.id, { prompt: e.target.value })}
                          />
                        </div>
                        <div className="sw-col-media">
                          {path ? (
                            <div className="sw-media-box">
                              <NodeImage path={path} label={row.title} thumbnail />
                            </div>
                          ) : (
                            <div className="sw-media-empty">未画图</div>
                          )}
                          {row.imageHistory.length > 1 && (
                            <select
                              aria-label={row.title + ' 切换版本'}
                              disabled={row.locked}
                              value={row.activeVersionIndex}
                              onChange={e => update(M.restoreItemVersion(d, row.id, +e.target.value))}
                            >
                              {row.imageHistory.map((v, k) => <option value={k} key={v.id}>第 {k + 1} 版</option>)}
                            </select>
                          )}
                          <div className="sw-cell-actions">
                            <button
                              type="button"
                              className="sw-mini-btn"
                              disabled={row.locked || row.status === 'running'}
                              onClick={() => request('image', [row])}
                            >
                              {path ? '重画' : '画这一镜'}
                            </button>
                            <button
                              type="button"
                              className="sw-mini-btn is-subtle"
                              disabled={row.locked}
                              onClick={async () => {
                                try {
                                  const [file] = await api.pickImageFiles(false)
                                  if (file) {
                                    update(M.applyItemImageResult(d, row.id, {
                                      id: crypto.randomUUID(), path: file, confirmed: true, createdAt: Date.now(),
                                    }))
                                  }
                                } catch (e) { c.setError(String(e)) }
                              }}
                            >
                              换图
                            </button>
                          </div>
                          {row.error && <small className="sw-cell-error" role="alert">{row.error}</small>}
                        </div>
                      </>
                    )}

                    <div className="sw-col-prompt sw-prompt">
                      <textarea
                        aria-label={row.title + ' 视频提示词'}
                        disabled={row.locked}
                        value={editingPrompt === row.id ? row.videoPrompt ?? '' : input.request ?? ''}
                        onFocus={() => setEditingPrompt(row.id)}
                        onBlur={() => setEditingPrompt(undefined)}
                        placeholder={direct ? '描述角色动作、表情和镜头移动…' : '留空则沿用左侧画面描述'}
                        title="点击可改原文，失焦后会自动为出现的素材名标上图片序号"
                        onChange={e => change(row.id, { videoPrompt: e.target.value })}
                      />
                    </div>

                    <div className="sw-col-duration">
                      <div className="sw-sec-field">
                        <input
                          aria-label={row.title + ' 秒数'}
                          type="number"
                          min={1}
                          max={120}
                          disabled={row.locked}
                          value={row.duration ?? 4}
                          onChange={e => change(row.id, { duration: +e.target.value })}
                        />
                        <span>秒</span>
                      </div>
                      {actual !== row.duration && <small className="sw-muted">按模型 {actual} 秒</small>}
                    </div>

                    <div className="sw-col-media">
                      {clip?.resultPath ? (
                        <div className="sw-media-box is-video">
                          <NodeMedia path={clip.resultPath} inline />
                        </div>
                      ) : (
                        <div className="sw-media-empty">未生成</div>
                      )}
                      {clip?.resultPath && clip.source !== clipSource(input) && (
                        <small className="sw-stale-tip">内容已改，可重做</small>
                      )}
                      <div className="sw-cell-actions">
                        <button
                          type="button"
                          className="sw-mini-btn"
                          disabled={!active || row.locked}
                          onClick={() => request('video', [row])}
                        >
                          {clip?.resultPath ? '重做视频' : '生成视频'}
                        </button>
                      </div>
                      {clip?.videoError && <small className="sw-cell-error" role="alert">{clip.videoError}</small>}
                    </div>
                  </div>
                )
              })}
            </div>
          </fieldset>

          {/* 确认生成栏（付费提交前的必经确认） */}
          {pending && (
            <section className="sw-review" role="region" aria-label="确认生成">
              <div className="sw-review-head">
                <strong>
                  {direct
                    ? `确认在右侧生成 ${checked.length} 个视频节点（直接用参考图，不画图）`
                    : `确认在右侧生成 ${checked.length} 组镜头（${imageCount} 张分镜图 · ${pending.kind === 'image' ? 0 : ready.length} 段视频）`}
                </strong>
                <span>
                  {[imageCount ? `生图：${c.image.selection.model}` : '', pending.kind !== 'image' ? `视频：${model}（${modeLabel}）` : '']
                    .filter(Boolean).join(' · ')}
                  {' · 确认后将开始调用模型并消耗额度'}
                </span>
              </div>

              <div className="sw-summary nowheel">
                {checked.map((row, idx) => {
                  const refs = s.subjects.filter(sub => row.subjectIds.includes(sub.id))
                  const input = workshopInput(s, row, selectedMode, linkedSubjects, styleImages)
                  return (
                    <div className="sw-summary-item" key={row.id}>
                      <span className="sw-shot-num">{shortShotNumber(row.title, idx)}</span>
                      <span className="sw-shot-desc" title={input.request}>
                        {(pending.kind !== 'image' && input.request)
                          || refs.map(sub => splitSubject(sub).name || sub.name).join('、')
                          || '未绑定素材'}
                      </span>
                      <span className="sw-shot-meta">
                        {needsImages.includes(row) && <small>画图</small>}
                        {!ready.includes(row)
                          ? <em className="is-warn">{direct ? '缺参考图' : '缺图跳过'}</em>
                          : pending.kind !== 'image'
                            ? <small>视频 {resolveVideoSettings(input, choices).duration}秒</small>
                            : null}
                      </span>
                    </div>
                  )
                })}
              </div>

              {!!unused.length && (
                <small className="sw-muted">
                  未分配到镜头的素材不会发送：{unused.map(sub => splitSubject(sub).name || sub.name).join('、')}
                </small>
              )}
              {issue && <small className="sw-cell-error" role="alert">{issue}</small>}

              <div className="sw-review-actions">
                <button type="button" className="sw-btn" onClick={() => setReview(undefined)}>返回修改</button>
                <button type="button" className="primary" onClick={confirm} disabled={!!issue || busy}>确认生成</button>
              </div>
            </section>
          )}

          {/* 展开态底栏：左侧范围与跳过开关，右侧只突出 1 个主操作按钮 */}
          {!pending && !script.blocked && (
            <div className="sw-actions">
              <div className="sw-actions-left">
                <span className="sw-scope-tag">
                  {selectedRowCount > 0 ? `已选 ${selectedRowCount} 镜` : `全部 ${targets.length} 镜可用`}
                </span>
                <label className="sw-check-label">
                  <input
                    type="checkbox"
                    checked={s.skipExisting}
                    disabled={busy}
                    onChange={e => save({ skipExisting: e.target.checked })}
                  />
                  <span>跳过已做好的</span>
                </label>
                <button
                  type="button"
                  className="sw-link-btn"
                  disabled={busy || !rows.length}
                  onClick={() => data.onWorkshopOutput?.(id, false)}
                >
                  查看右侧镜头
                </button>
                <button
                  type="button"
                  className="sw-link-btn"
                  disabled={!rows.some(row => row.clip?.resultPath)}
                  onClick={() => data.onWorkshopOutput?.(id, true)}
                >
                  合成到时间线
                </button>
              </div>

              <div className="sw-actions-right">
                {busy ? (
                  c.progress && (
                    <button type="button" className="sw-btn" onClick={c.togglePause}>
                      {c.waiting ? '继续生成' : '暂停后续任务'}
                    </button>
                  )
                ) : (
                  <>
                    {!direct && !!failedImages.length && (
                      <button type="button" className="sw-btn is-warn" onClick={() => request('image', failedImages)}>
                        重试失败图片
                      </button>
                    )}
                    {!!failed.length && (
                      <button type="button" className="sw-btn is-warn" disabled={!active} onClick={() => request('video', failed)}>
                        重试失败视频
                      </button>
                    )}
                    {!direct && (
                      <button
                        type="button"
                        className="sw-btn"
                        disabled={!images.length}
                        onClick={() => request('image', images)}
                      >
                        只画分镜图（{images.length * variantCount}）
                      </button>
                    )}
                    <button
                      type="button"
                      className={direct ? 'primary' : 'sw-btn'}
                      disabled={!active || !videos.length}
                      onClick={() => request('video', videos)}
                    >
                      {direct ? `批量生成视频（${videos.length}）` : `只做视频（${videos.length}）`}
                    </button>
                    {!direct && (
                      <button
                        type="button"
                        className="primary"
                        disabled={!active || !videos.length || !canChain}
                        onClick={() => request('chain', videos)}
                      >
                        一键画图并做视频
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
