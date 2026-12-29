import { useState } from 'react'
import { api } from '../../../api'
import { useWorkbench } from '../../../store'
import {
  IconCheck, IconChevronDown, IconDoc, IconLock, IconPalette, IconPlay, IconPlus, IconRefresh,
  IconSliders, IconUsers, IconX,
} from '../../../components/NavIcons'
import { ModelFields, NodeImage, NodeMedia } from '../graph/CanvasNodeTools'
import type { AdvancedData } from '../graph/advancedTypes'
import { Handle, Position } from '@xyflow/react'
import {
  cleanAssetName, isGeneratedAssetName, splitSubject, useWorkshopScript, WORKSHOP_ROLES,
} from './useWorkshopScript'
import { formatWorkshopSubjectName } from './workshopMentions'
import type { useCanvasStoryboardState } from './useCanvasStoryboardState'
import * as M from './canvasStoryboardModel'
import type { VideoModeKey } from './canvasVideoOptions'
import { resolveVideoSettings, videoChoices } from './videoSettings'
import { approvedFrame, productFrameKey, addWorkshopReferences, clipSource, workshopInput, workshopTargets, workshopVisionError, workshopVisionIssue } from './workshopPlan'
import { useWorkshopQueue } from './WorkshopQueue'
import './StoryboardWorkshop.css'

const RATIO_LABELS: Record<string, string> = {
  '16:9': '横屏 16:9',
  '9:16': '竖屏 9:16',
  '1:1': '方图 1:1',
  '4:3': '横图 4:3',
  '3:4': '竖图 3:4',
  '3:2': '横图 3:2',
  '2:3': '竖图 2:3',
  '21:9': '电影宽屏 21:9',
}

const IMAGE_RES_LABELS: Record<string, string> = {
  '1K': '标准 1K',
  '2K': '高清 2K',
  '4K': '超清 4K',
}

const VIDEO_RES_LABELS: Record<string, string> = {
  '360P': '流畅 360P',
  '480P': '标清 480P',
  '720P': '高清 720P',
  '768P': '高清 768P',
  '1080P': '超清 1080P',
  '2K': '超清 2K',
  '4K': '极致 4K',
}

const VIDEO_REF_MODE_LABELS: Record<VideoModeKey, string> = {
  image: '按分镜图生成（默认）',
  auto: '同时参考分镜图与角色图',
  keyframes: '相邻两镜做首尾过渡',
  text: '仅按文字描述生成',
}

const PARALLEL_OPTIONS = [
  { value: 1, label: '每次 1 个（最稳）' },
  { value: 2, label: '每次 2 个（推荐）' },
  { value: 3, label: '每次 3 个（较快）' },
  { value: 4, label: '每次 4 个（最快）' },
]

const VARIANT_OPTIONS = [
  { value: 1, label: '1 张（默认）' },
  { value: 2, label: '2 张（方便挑）' },
  { value: 3, label: '3 张' },
  { value: 4, label: '4 张' },
]

function formatRatio(value: string) {
  return RATIO_LABELS[value] ?? value
}

function formatImageRes(value: string) {
  return IMAGE_RES_LABELS[value] ?? value
}

function formatVideoRes(value: string) {
  return VIDEO_RES_LABELS[value] ?? value
}

function formatRoleLabel(role: string) {
  return role === '通用' ? '全镜通用' : role
}

function summarizeShotText(row: M.StoryboardItem) {
  const raw = (row.prompt || row.videoPrompt || '').trim()
  if (!raw) return '点击填写画面描述'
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
  const [editingCell, setEditingCell] = useState<{ rowId: string; field: 'prompt' | 'video' } | null>(null)
  const [focusedSubjectId, setFocusedSubjectId] = useState<string>()
  const [motion, setMotion] = useState('')
  const choices = videoChoices(providers)
  const movie = s.movie ?? {}
  const settings = resolveVideoSettings({
    title: '', connected: {}, imageModel: movie,
    videoMode: movie.mode ?? 'image', videoAspect: movie.aspect || s.ratio, videoResolution: movie.resolution,
  }, choices)
  const { active, model, caps, aspect, resolution } = settings
  const strict = !!movie.strictProduct
  const direct = !strict && !!movie.direct
  const supportsFirst = caps.modes.includes('keyframes') && ['first_required', 'single_or_both', 'flow'].includes(caps.frameRequirementKind)
  const selectedMode = strict ? (supportsFirst ? 'keyframes' : 'image') : direct ? (caps.modes.includes('auto') ? 'auto' : 'image') : settings.selectedMode
  const modeLabel = strict ? (supportsFirst ? '仅首帧' : '单图参考') : direct ? '直接用图做视频' : VIDEO_REF_MODE_LABELS[selectedMode]
  const configure = (patch: Partial<typeof movie>) => save({ movie: { ...movie, ...patch } })
  const { workers, submit } = useWorkshopQueue(id, c, selectedMode)
  const rows = d.items
  const targets = workshopTargets(rows, false, true)
  const videos = workshopTargets(rows, s.skipExisting, true)
  const images = workshopTargets(rows, s.skipExisting, false)
  const failed = targets.filter(row => row.clip?.videoStatus === 'FAILED')
  const failedImages = targets.filter(row => row.status === 'failed')
  const selectedRowCount = rows.filter(row => row.selected).length
  const lockedRowCount = rows.filter(row => row.locked).length
  const unlockedRowCount = rows.length - lockedRowCount
  const hasAnyImage = rows.some(row => Boolean(M.getActiveItemImagePath(row)))
  const hasAnyVideo = rows.some(row => Boolean(row.clip?.resultPath))
  const hasAnyOutput = hasAnyImage || hasAnyVideo || rows.some(row => row.status !== 'idle' || Boolean(row.clip?.videoStatus))
  const showSkipOption = direct ? hasAnyVideo : (hasAnyImage || hasAnyVideo)

  const append = (paths: string[]) => {
    const items = [...rows, ...paths.map((path, i) => M.createBlankItem('film', rows.length + i, s.subjects.map(sub => sub.id), {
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
      if (!providerId || !model) throw Error('请先在 API 设置里配好能看图的对话模型')
      await c.inputs()
      const list = targets.filter(row => M.getActiveItemImagePath(row))
      if (!list.length) throw Error('请先选已有分镜图的镜头')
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
        } catch (e) {
          failure = workshopVisionError(row.title + ' 动作描述生成', c.visionTarget, e)
        } finally { run.chatId = undefined }
      }
      if (failure) throw Error(failure)
    })
  }

  const canChain = !strict && !direct && selectedMode !== 'text' && s.executionMode !== 'refined'
  const script = useWorkshopScript(data, ui)
  const [review, setReview] = useState<{ kind: 'image' | 'video' | 'chain'; ids: string[]; signature: string }>()
  const signature = JSON.stringify([s, data.shotTables, linkedSubjects, styleImages, active?.id, model, c.image.selection, c.chat.selection])
  const pending = review?.signature === signature && !script.blocked ? review : undefined

  function request(kind: 'image' | 'video' | 'chain', list: M.StoryboardItem[]) {
    if (script.blocked || busy || (direct && kind !== 'video')) return
    setEditingCell(null)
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
    if (strict) return !!approvedFrame(s, row)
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
    if (!count) return [row.title + ' 还没选参考图']
    if (resolved.selectedMode !== selectedMode || count > limit || resolved.visibleReferences.length !== count) {
      return [row.title + ' 选了 ' + count + ' 张参考图，当前视频模型最多支持 ' + limit + ' 张，请少选几张或换个视频模型']
    }
    return []
  }) : []
  const missingDirectRef = direct && checked.some(row => !workshopInput(s, row, selectedMode, linkedSubjects, styleImages).videoReferences?.length)
  const unapproved = strict && pending?.kind === 'video' ? checked.filter(row => !approvedFrame(s, row)) : []
  const scans = new Set(s.subjects.filter(sub => splitSubject(sub).role === '商品' && checked.some(row => row.subjectIds.includes(sub.id)))
    .flatMap(sub => sub.imagePaths).filter(path => !s.productProfiles?.some(p => p.path === path)))
  const issue = workshopVisionIssue(scans.size, c.chat.selection) ||
    (unapproved.length ? '请先核对并确认首帧：' + unapproved.map(row => row.title).join('、')
    : strict && pending?.kind === 'video' && !caps.modes.includes(selectedMode) ? '请选择支持首帧或单图参考的视频模型'
    : directIssues.length ? directIssues.join('；') : needsImages.length && !c.image.selection.model ? '请先在上方选好生图模型'
    : needsImages.some(row => !row.prompt.trim()) ? '有镜头还没写画面描述，请先补充'
      : !strict && pending?.kind !== 'image' && ready.some(row => !(row.videoPrompt?.trim() || row.prompt.trim())) ? '有镜头还没写动作描述，请先补充'
        : !ready.length ? '当前没有可生成的镜头，请先补充参考图或换一种做法' : '')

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
    const coversAll = rows.length > 0 && count === rows.length
    return { sub, role, name, displayName, count, universal, coversAll }
  })
  const unassignedCount = subjectStats.filter(item => item.count === 0 && !item.universal).length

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
        : { text: open ? '未连脚本，可手动加镜头' : '连左侧分镜表，或手动加镜头', tone: 'idle' as const }

  const subjectSummary = !s.subjects.length
    ? { text: '选填', tone: 'idle' as const }
    : unassignedCount === 0
      ? { text: `${s.subjects.length} 张 · 已分配`, tone: 'ok' as const }
      : { text: `${unassignedCount} 张未用到镜头`, tone: 'warn' as const }

  const advancedSummary = [
    !direct && formatImageRes(c.resolution),
    formatVideoRes(resolution),
    `同时 ${movie.parallel ?? 2} 个`,
    !direct && variantCount > 1 && `每镜 ${variantCount} 张`,
  ].filter(Boolean).join(' · ')

  const localStyleOnly = styleImages.filter(path => !linkedStyles.includes(path))
  const videoAspectFollowsRatio = !movie.aspect
  const reviewHeading = !pending ? ''
    : direct
      ? `即将生成 ${checked.length} 段视频`
      : pending.kind === 'image'
        ? `即将画 ${imageCount} 张分镜图`
        : pending.kind === 'video'
          ? `即将生成 ${ready.length} 段视频`
          : `即将画 ${imageCount} 张分镜图，并生成 ${ready.length} 段视频`

  const scopeText = selectedRowCount > 0
    ? `已选 ${selectedRowCount} 个镜头`
    : targets.length > 0
      ? lockedRowCount > 0
        ? `将处理 ${targets.length} 个镜头（跳过 ${lockedRowCount} 个锁定）`
        : `将处理全部 ${targets.length} 个镜头`
      : '暂无可处理镜头'

  const directPrimaryLabel = videos.length > 0
    ? (selectedRowCount > 0 ? `生成选中的 ${videos.length} 段视频` : `生成 ${videos.length} 段视频`)
    : '生成视频'

  return (
    <div className={`sw-panel nodrag nopan${open ? ' is-open' : ''}`}>
      {/* 步骤 1：分镜脚本（展开态同行承载制作方式切换与收起） */}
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
          {open && (
            <div className="sw-head-controls">
              <div className="sw-mode-switch" role="group" aria-label="选择制作方式">
                <button
                  type="button"
                  aria-pressed={!direct && !strict}
                  disabled={busy || script.blocked || !!pending}
                  onClick={() => configure({ direct: false, strictProduct: false })}
                >
                  先画图再做视频
                </button>
                <button
                  type="button"
                  aria-pressed={direct}
                  disabled={busy || script.blocked || !!pending}
                  onClick={() => configure({ direct: true, strictProduct: false })}
                >
                  直接用图做视频
                </button>
                <button type="button" aria-pressed={strict} disabled={busy || script.blocked || !!pending}
                  onClick={() => configure({ direct: false, strictProduct: true })}>
                  严格保持商品原貌
                </button>
              </div>
              <button type="button" className="sw-btn" onClick={() => expand(false)}>
                收起
              </button>
            </div>
          )}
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
            <p className="sw-inline-tip">脚本里还没有画面内容，先在分镜表里填好每一镜吧。</p>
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
            title="图片默认用于全部未锁定镜头，填写脚本名称可按镜头匹配"
            className={`xm-handle sb-port-handle${subjectWired || s.subjects.length > 0 ? ' is-linked' : ''}`}
          />
          <span className="sw-port-label">
            <IconUsers size={13} />
            <strong>角色与场景</strong>
          </span>
          <span className={`sw-port-status is-${subjectSummary.tone}`}>
            {subjectSummary.text}
          </span>
          <button
            type="button"
            className="sw-link-btn"
            disabled={busy}
            onClick={async () => {
              try {
                const files = await api.pickImageFiles(true)
                if (files.length) {
                  const added = files.map(path => {
                    const rawStem = path.split(/[\\/]/).pop()!.replace(/\.[^.]+$/, '')
                    return M.createStoryboardSubject(formatWorkshopSubjectName('人物', cleanAssetName(rawStem)), 'film', [path])
                  })
                  const ids = added.map(sub => sub.id)
                  const items = rows.map(row => addWorkshopReferences(row, ids))
                  save({
                    subjects: [...s.subjects, ...added],
                    modes: { ...s.modes, film: { ...s.modes.film, items } },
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
            {subjectStats.map(({ sub, role, displayName, count, universal, coversAll }) => {
              const isLinked = sub.imagePaths.some(path => linkedSubjects.includes(path))
              const roleOptions = WORKSHOP_ROLES.includes(role as typeof WORKSHOP_ROLES[number])
                ? WORKSHOP_ROLES
                : [...WORKSHOP_ROLES, role]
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
                    {roleOptions.map(v => <option key={v} value={v}>{formatRoleLabel(v)}</option>)}
                  </select>
                  <input
                    aria-label="素材名称"
                    className="sw-asset-name"
                    value={displayName}
                    placeholder={universal ? '备注名称（选填）' : '填脚本里的名字（选填）'}
                    onFocus={() => setFocusedSubjectId(sub.id)}
                    onChange={e => script.rename(sub, role, e.target.value)}
                  />
                  {coversAll ? (
                    <span className="sw-asset-state is-matched">全镜共用</span>
                  ) : count > 0 ? (
                    <span className="sw-asset-state is-matched">用于 {count} 镜</span>
                  ) : unlockedRowCount > 0 ? (
                    <button
                      type="button"
                      className="sw-apply-all-btn"
                      title="点一下把这张图应用到全部未锁定的镜头"
                      onClick={() => script.applyToAllShots(sub)}
                    >
                      用到全部镜头
                    </button>
                  ) : (
                    <span className="sw-asset-state is-unmatched">未分配</span>
                  )}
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
          <div className="sw-suggest-row" aria-label="脚本里提到的名称">
            <span>{s.subjects.length ? '点一下填名字：' : '脚本里提到：'}</span>
            {script.missingSuggestions.map(item => (
              s.subjects.length ? (
                <button
                  key={item.key}
                  type="button"
                  className="sw-suggest-chip"
                  disabled={busy}
                  title={`填入「${item.name}」并自动配对对应镜头`}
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

      {/* 步骤 3：统一画风（单行内联展示缩略图） */}
      <div className="sw-block">
        <div className="sw-port">
          <Handle
            id="image:style"
            type="target"
            position={Position.Left}
            title="连接或选一张画风图，所有镜头都会参考它的色调与画风"
            className={`xm-handle sb-port-handle${styleWired || styleImages.length > 0 ? ' is-linked' : ''}`}
          />
          <span className="sw-port-label">
            <IconPalette size={13} />
            <strong>统一画风</strong>
          </span>
          <span className={`sw-port-status${styleImages.length ? ' is-ok' : ''}`}>
            {styleImages.length ? `${styleImages.length} 张` : '选填 · 全镜共用'}
          </span>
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
      </div>

      {/* 收起态：镜头清单预览 + 唯一清晰主按钮 */}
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
                      {hasVideo ? <em className="is-done">已成片</em> : hasImage ? <em className="is-img">已画图</em> : null}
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
                导图建镜头
              </button>
            )}
            <button
              type="button"
              className="primary sw-main-cta"
              onClick={() => expand(true)}
            >
              {rows.length ? '打开分镜表' : '开始建分镜表'}
            </button>
          </div>
        </div>
      )}

      {workers}

      {/* 展开态：常用 2~3 项直出 + 更多设置折叠 + 拍平表格 + 按需底栏 */}
      {open && (
        <div className="sw-workspace">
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
                      save({ ratio: nextRatio })
                    }
                  }}
                >
                  {(direct ? caps.aspects : M.STORYBOARD_RATIOS).map(v => (
                    <option key={v} value={v}>{formatRatio(v)}</option>
                  ))}
                </select>
              </label>
            </div>

            {strict && <div className="sw-notice">
              先生成或导入商品场景图，逐镜确认后只做轻微推拉。{supportsFirst
                ? '仅提交已确认首帧。' : '此模型无独立首帧控制，仅用确认图作单图参考，可能重绘。'}
            </div>}
            {/* 低频/专业参数折叠进「更多设置」（标记紧邻文案，层级拍平） */}
            <details className="sw-more-settings">
              <summary>
                <IconSliders size={13} />
                <span className="sw-more-title">更多设置</span>
                <span className="sw-more-chevron" aria-hidden="true">
                  <IconChevronDown size={13} />
                </span>
                <span className="sw-more-summary">{advancedSummary}</span>
              </summary>
              <div className="sw-more-grid">
                <ModelFields
                  label="识图"
                  providers={c.chat.providers}
                  value={c.chat.selection}
                  onChange={textModel => save({ textModel })}
                />
                {!direct && (
                  <label>
                    <span>图片清晰度</span>
                    <select value={c.resolution} onChange={e => save({ resolution: e.target.value as M.StoryboardState['resolution'] })}>
                      {c.resolutions.map(v => <option key={v} value={v}>{formatImageRes(v)}</option>)}
                    </select>
                  </label>
                )}
                <label>
                  <span>视频清晰度</span>
                  <select value={resolution} onChange={e => configure({ resolution: e.target.value })}>
                    {caps.resolutions.map(v => (
                      <option key={v} value={v} disabled={!!caps.resolutionReasons[v]}>{formatVideoRes(v)}</option>
                    ))}
                  </select>
                </label>
                {!direct && !strict && (
                  <label>
                    <span>视频参考方式</span>
                    <select value={selectedMode} onChange={e => configure({ mode: e.target.value as VideoModeKey })}>
                      {caps.modes.map(item => (
                        <option key={item} value={item}>{VIDEO_REF_MODE_LABELS[item]}</option>
                      ))}
                    </select>
                  </label>
                )}
                {!direct && (
                  <label>
                    <span>视频比例</span>
                    <select
                      value={videoAspectFollowsRatio ? '' : aspect}
                      onChange={e => configure({ aspect: e.target.value || undefined })}
                    >
                      <option value="">跟随画面比例（{formatRatio(aspect)}）</option>
                      {caps.aspects.map(v => <option key={v} value={v}>{formatRatio(v)}</option>)}
                    </select>
                  </label>
                )}
                <label>
                  <span>同时处理数量</span>
                  <select value={movie.parallel ?? 2} onChange={e => configure({ parallel: +e.target.value })}>
                    {PARALLEL_OPTIONS.map(opt => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
                  </select>
                </label>
                {!direct && (
                  <label>
                    <span>每镜出图张数</span>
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
              {!strict && selectedMode === 'keyframes' && (
                <p className="sw-more-hint">相邻两镜首尾过渡：拿本镜作开头、下一镜作结尾，缺图的镜头会自动跳过。</p>
              )}
            </details>

            {/* 无脚本时的手动添镜与动作工具条 */}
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
                {!strict && <>
                <input
                  className="sw-motion-input"
                  placeholder="输入统一动作描述，或填想让 AI 侧重的方向…"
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
                  AI 帮写动作
                </button>
                </>}
              </div>
            )}

            {/* 拍平的分镜核对表格 */}
            <div className="sw-scroll nowheel" data-direct={direct}>
              <div className="sw-row sw-head">
                <label className="sw-check-label" title="不勾时默认处理全部镜头；勾上则只处理选中的镜头">
                  <input
                    type="checkbox"
                    checked={!!rows.length && rows.every(row => row.selected)}
                    onChange={e => update({ items: rows.map(row => ({ ...row, selected: e.target.checked })) })}
                  />
                  <span>镜号</span>
                </label>
                <span>所用素材</span>
                {!direct && <><span>画面描述</span><span>分镜图</span></>}
                <span>{strict ? '商品首帧' : direct ? '画面与动作' : '动态动作'}</span>
                <span>时长</span>
                <span>视频</span>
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
                const editingImagePrompt = editingCell?.rowId === row.id && editingCell.field === 'prompt'
                const editingVideoPrompt = editingCell?.rowId === row.id && editingCell.field === 'video'
                const videoPreviewText = (input.workshopLabels?.some(l => l.role === '商品') ? input.workshopRawPrompt : input.request)?.trim() ?? ''
                const rowMissingDirectRef = direct && !input.videoReferences?.length
                return (
                  <div
                    className={`sw-row${row.locked ? ' is-locked' : ''}`}
                    key={row.id}
                    data-selected={row.selected}
                  >
                    <div className="sw-col-id">
                      <label className="sw-check-label" title={`勾选可只处理 ${row.title}`}>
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
                        aria-label={row.locked ? `解除 ${row.title} 锁定` : `锁定 ${row.title}（批量生成时跳过）`}
                        title={row.locked ? '已锁定，批量生成时会跳过；点击解锁' : '锁住这一镜，批量生成时跳过'}
                        onClick={() => change(row.id, { locked: !row.locked })}
                      >
                        <IconLock size={11} locked={row.locked} />
                        {row.locked && <span>已锁</span>}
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
                            title={checkedRef ? `已选用「${shortLabel}」，点一下取消` : `未选用「${shortLabel}」，点一下加入本镜`}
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
                              : <span className="sw-ref-fallback">{shortLabel.slice(0, 1)}</span>}
                            <span className="sw-ref-name">{shortLabel}</span>
                            <span className="sw-ref-mark" aria-hidden="true">
                              {checkedRef ? <IconCheck size={10} /> : <IconPlus size={10} />}
                            </span>
                          </label>
                        )
                      })}
                      {!s.subjects.length && (
                        <small className="sw-muted">{linkedSubjects.length ? '共用连入图' : '未添加图片'}</small>
                      )}
                      {rowMissingDirectRef && (
                        <small className="sw-ref-need">
                          {s.subjects.length ? '点上方图片选用' : '请先在上方加图'}
                        </small>
                      )}
                    </div>

                    {!direct && (
                      <>
                        <div className="sw-col-prompt">
                          {editingImagePrompt && !row.locked ? (
                            <textarea
                              autoFocus
                              aria-label={row.title + ' 生图提示词'}
                              value={row.prompt}
                              placeholder="描述这一镜的画面构图、人物和场景…"
                              onBlur={() => setEditingCell(curr => curr?.rowId === row.id && curr.field === 'prompt' ? null : curr)}
                              onKeyDown={e => { if (e.key === 'Escape') e.currentTarget.blur() }}
                              onChange={e => change(row.id, { prompt: e.target.value })}
                            />
                          ) : (
                            <button
                              type="button"
                              className={`sw-text-preview${row.prompt.trim() ? '' : ' is-empty'}`}
                              disabled={row.locked}
                              aria-label={row.title + ' 生图提示词'}
                              title={row.locked ? '已锁定，解锁后可修改' : '点击编辑画面描述'}
                              onClick={() => setEditingCell({ rowId: row.id, field: 'prompt' })}
                            >
                              <span className="sw-text-preview-text">
                                {row.prompt.trim() || '点击填写画面描述…'}
                              </span>
                            </button>
                          )}
                        </div>

                        <div className="sw-col-media">
                          {path ? (
                            <>
                              <div className="sw-media-box">
                                <NodeImage path={path} label={row.title} thumbnail />
                              </div>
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
                              <div className="sw-cell-actions is-hover-reveal">
                                <button
                                  type="button"
                                  className="sw-mini-btn"
                                  disabled={row.locked || row.status === 'running'}
                                  onClick={() => request('image', [row])}
                                >
                                  重画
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
                            </>
                          ) : (
                            <div className="sw-slot-empty-wrap">
                              <button
                                type="button"
                                className="sw-slot-trigger"
                                disabled={row.locked || row.status === 'running'}
                                onClick={() => request('image', [row])}
                              >
                                {row.status === 'running' ? '画图中…' : '画这一镜'}
                              </button>
                              <button
                                type="button"
                                className="sw-mini-btn is-subtle sw-slot-alt"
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
                                传本地图
                              </button>
                            </div>
                          )}
                          {row.error && <small className="sw-cell-error" role="alert">{row.error}</small>}
                        </div>
                      </>
                    )}

                    <div className="sw-col-prompt sw-prompt">
                      {strict ? (
                        <label className="sw-check-label" title={input.request}>
                          <input type="checkbox" disabled={!path || row.locked} checked={!!approvedFrame(s, row)}
                            onChange={e => change(row.id, { imageHistory: row.imageHistory.map((v, index) =>
                              index === row.activeVersionIndex ? { ...v, approvedProductFrame: e.target.checked ? productFrameKey(s, row) : undefined } : v) })} />
                          {path ? '确认用此图作首帧' : '请先添加分镜图'}
                        </label>
                      ) : editingVideoPrompt && !row.locked ? (
                        <textarea
                          autoFocus
                          aria-label={row.title + ' 视频提示词'}
                          value={row.videoPrompt ?? ''}
                          placeholder={direct ? '描述画面内容、动作和镜头移动…' : '留空则沿用画面描述'}
                          onBlur={() => setEditingCell(curr => curr?.rowId === row.id && curr.field === 'video' ? null : curr)}
                          onKeyDown={e => { if (e.key === 'Escape') e.currentTarget.blur() }}
                          onChange={e => change(row.id, { videoPrompt: e.target.value })}
                        />
                      ) : (
                        <button
                          type="button"
                          className={`sw-text-preview${videoPreviewText ? '' : ' is-empty'}`}
                          disabled={row.locked}
                          aria-label={row.title + ' 视频提示词'}
                          title={row.locked ? '已锁定，解锁后可修改' : '点击编辑原文，退出后会自动标好图片序号'}
                          onClick={() => setEditingCell({ rowId: row.id, field: 'video' })}
                        >
                          <span className="sw-text-preview-text">
                            {videoPreviewText || (direct ? '点击填写画面与动作…' : '沿用画面描述，点击可改…')}
                          </span>
                        </button>
                      )}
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
                        <>
                          <div className="sw-media-box is-video">
                            <NodeMedia path={clip.resultPath} inline />
                          </div>
                          {clip.source !== clipSource(input) && (
                            <small className="sw-stale-tip">已修改，可重做</small>
                          )}
                          <div className="sw-cell-actions is-hover-reveal">
                            <button
                              type="button"
                              className="sw-mini-btn"
                              disabled={!active || row.locked}
                              onClick={() => request('video', [row])}
                            >
                              重做视频
                            </button>
                          </div>
                        </>
                      ) : (
                        <button
                          type="button"
                          className="sw-slot-trigger"
                          disabled={!active || row.locked}
                          onClick={() => request('video', [row])}
                        >
                          <IconPlay size={12} />
                          <span>生成视频</span>
                        </button>
                      )}
                      {clip?.videoError && <small className="sw-cell-error" role="alert">{clip.videoError}</small>}
                    </div>
                  </div>
                )
              })}
            </div>
          </fieldset>

          {/* 确认生成栏（开始计费前的最后一步核对） */}
          {pending && (
            <section className="sw-review" role="region" aria-label="确认生成">
              <div className="sw-review-head">
                <strong>{reviewHeading}</strong>
                <span>
                  {[imageCount ? `生图：${c.image.selection.model}` : '', pending.kind !== 'image' ? `视频：${model}（${modeLabel}）` : '']
                    .filter(Boolean).join(' · ')}
                  {' · 确认后将开始调用模型并按平台规则计费'}
                </span>
              </div>

              {scans.size > 0 && c.chat.selection.model && <small>将用 {c.visionTarget} 单独识别 {scans.size} 张商品图，可能产生额外费用。场景图不参与识别。</small>}
              <div className="sw-summary nowheel">
                {checked.map((row, idx) => {
                  const refs = s.subjects.filter(sub => row.subjectIds.includes(sub.id))
                  const input = workshopInput(s, row, selectedMode, linkedSubjects, styleImages)
                  return (
                    <div className="sw-summary-item" key={row.id}>
                      <span className="sw-shot-num">{shortShotNumber(row.title, idx)}</span>
                      <span className="sw-shot-desc" title={input.request}>
                        {(pending.kind !== 'image' && input.request)
                          || refs.map(sub => {
                            const parsed = splitSubject(sub)
                            return parsed.name || parsed.role
                          }).join('、')
                          || '未选参考图'}
                      </span>
                      <span className="sw-shot-meta">
                        {needsImages.includes(row) && <small>画图</small>}
                        {!ready.includes(row)
                          ? <em className="is-warn">{strict ? '待确认首帧' : direct ? '缺参考图' : '缺图跳过'}</em>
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
                  未分配到镜头的图片不会发送：{unused.map(sub => {
                    const parsed = splitSubject(sub)
                    return parsed.name || parsed.role
                  }).join('、')}
                </small>
              )}
              {issue && (
                <div className="sw-review-issue" role="alert">
                  <small className="sw-cell-error">{issue}</small>
                  {missingDirectRef && unused.length > 0 && (
                    <button
                      type="button"
                      className="sw-btn is-accent"
                      onClick={() => script.applyToAllShots(unused)}
                    >
                      将未分配图片用到全部镜头
                    </button>
                  )}
                </div>
              )}

              <div className="sw-review-actions">
                <button type="button" className="sw-btn" onClick={() => setReview(undefined)}>返回修改</button>
                <button type="button" className="primary" onClick={confirm} disabled={!!issue || busy}>确认生成</button>
              </div>
            </section>
          )}

          {/* 展开态底栏：当前阶段用不上的自动隐藏，全区只突出 1 个主按钮 */}
          {!pending && !script.blocked && (
            <div className="sw-actions">
              <div className="sw-actions-left">
                <span className="sw-scope-tag">{scopeText}</span>
                {selectedRowCount > 0 && (
                  <button
                    type="button"
                    className="sw-link-btn"
                    disabled={busy}
                    onClick={() => update({ items: rows.map(row => ({ ...row, selected: false })) })}
                  >
                    取消勾选
                  </button>
                )}
                {showSkipOption && (
                  <label className="sw-check-label">
                    <input
                      type="checkbox"
                      checked={s.skipExisting}
                      disabled={busy}
                      onChange={e => save({ skipExisting: e.target.checked })}
                    />
                    <span>跳过已做好的</span>
                  </label>
                )}
              </div>

              <div className="sw-actions-right">
                {hasAnyOutput && (
                  <button
                    type="button"
                    className="sw-link-btn"
                    disabled={busy}
                    onClick={() => data.onWorkshopOutput?.(id, false)}
                  >
                    查看右侧镜头
                  </button>
                )}
                {hasAnyVideo && (
                  <button
                    type="button"
                    className="sw-link-btn is-accent"
                    disabled={busy}
                    title="把已生成的视频按镜号合成到时间线节点"
                    onClick={() => data.onWorkshopOutput?.(id, true)}
                  >
                    拼成完整视频
                  </button>
                )}
                {busy ? (
                  c.progress && (
                    <button type="button" className="sw-btn" onClick={c.togglePause}>
                      {c.waiting ? '继续生成' : '暂停后续任务'}
                    </button>
                  )
                ) : direct ? (
                  <>
                    {!!failed.length && (
                      <button type="button" className="sw-btn is-warn" disabled={!active} onClick={() => request('video', failed)}>
                        重试失败（{failed.length}）
                      </button>
                    )}
                    <button
                      type="button"
                      className="primary"
                      disabled={!active || !videos.length}
                      onClick={() => request('video', videos)}
                    >
                      {directPrimaryLabel}
                    </button>
                  </>
                ) : (
                  <>
                    {!!failedImages.length && (
                      <button type="button" className="sw-btn is-warn" onClick={() => request('image', failedImages)}>
                        重试失败图片
                      </button>
                    )}
                    {!!failed.length && (
                      <button type="button" className="sw-btn is-warn" disabled={!active} onClick={() => request('video', failed)}>
                        重试失败视频
                      </button>
                    )}
                    {canChain ? (
                      <>
                        {images.length > 0 && (
                          <button
                            type="button"
                            className="sw-btn"
                            onClick={() => request('image', images)}
                          >
                            只画分镜图（{images.length * variantCount}）
                          </button>
                        )}
                        {hasAnyImage && videos.length > 0 && (
                          <button
                            type="button"
                            className="sw-btn"
                            disabled={!active}
                            onClick={() => request('video', videos)}
                          >
                            用已有图做视频（{videos.length}）
                          </button>
                        )}
                        <button
                          type="button"
                          className="primary"
                          disabled={!active || !videos.length}
                          onClick={() => request('chain', videos)}
                        >
                          一键画图并做视频
                        </button>
                      </>
                    ) : selectedMode === 'text' ? (
                      <button
                        type="button"
                        className="primary"
                        disabled={!active || !videos.length}
                        onClick={() => request('video', videos)}
                      >
                        {directPrimaryLabel}
                      </button>
                    ) : hasAnyImage && !images.length ? (
                      <button
                        type="button"
                        className="primary"
                        disabled={!active || !videos.length}
                        onClick={() => request('video', videos)}
                      >
                        用已有图做视频（{videos.length}）
                      </button>
                    ) : (
                      <>
                        {hasAnyImage && videos.length > 0 && (
                          <button
                            type="button"
                            className="sw-btn"
                            disabled={!active}
                            onClick={() => request('video', videos)}
                          >
                            用已有图做视频（{videos.length}）
                          </button>
                        )}
                        <button
                          type="button"
                          className="primary"
                          disabled={!images.length}
                          onClick={() => request('image', images)}
                        >
                          只画分镜图（{images.length * variantCount}）
                        </button>
                      </>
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
