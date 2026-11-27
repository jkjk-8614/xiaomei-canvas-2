import { useEffect, useMemo, useRef, useState } from 'react'
import { useDialogLightDismiss } from '../components/dialogLightDismiss'
import {
  IconChevronLeft,
  IconChevronRight,
  IconFolder,
  IconPlus,
  IconReload,
  IconTrash,
  IconX,
} from '../components/NavIcons'
import { useWorkbench } from '../store'
import { commerceHost, commerceSourceGroups } from './commerceSources'
import {
  loadCollectRecords,
  loadScheduledPlans,
  saveScheduledPlans,
  type ProductCollectRecord,
  type ScheduledPlan,
} from './commerceStorage'

export function CommerceAssetsModal({
  open,
  onClose,
  onOpenLibrary,
}: {
  open: boolean
  onClose: () => void
  onOpenLibrary: () => void
}) {
  const assets = useWorkbench((state) => state.assets)
  const dialogRef = useRef<HTMLDialogElement>(null)
  const lightDismiss = useDialogLightDismiss()

  useEffect(() => {
    const el = dialogRef.current
    if (!el) return
    if (open && !el.open) el.showModal()
    if (!open && el.open) el.close()
  }, [open])

  const activeAssets = useMemo(
    () => assets.filter((item) => item.deletedAt === null),
    [assets],
  )

  const groups = useMemo(() => {
    const counts = new Map<string, number>()
    for (const item of activeAssets) {
      const folder = item.folder?.trim() || '默认资产库'
      counts.set(folder, (counts.get(folder) ?? 0) + 1)
    }
    if (counts.size === 0) {
      return [
        { name: '主图', subtitle: '默认资产库 · 0 个素材', count: 0 },
        { name: '详情页', subtitle: '默认资产库 · 0 个素材', count: 0 },
      ]
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([name, count]) => ({
        name,
        subtitle: `默认资产库 · ${count} 个素材`,
        count,
      }))
  }, [activeAssets])

  return (
    <dialog
      ref={dialogRef}
      className="commerce-modal-dialog"
      aria-labelledby="commerce-fs-title"
      {...({ closedby: 'any' } as Record<string, string>)}
      onCancel={(e) => { e.preventDefault(); onClose() }}
      onClose={onClose}
      onPointerDown={lightDismiss.onPointerDown}
      onPointerUp={lightDismiss.onPointerUp}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <div className="commerce-fs-card">
        <header className="commerce-fs-head">
          <div>
            <span className="commerce-eyebrow">LOCAL ASSETS</span>
            <h2 id="commerce-fs-title">文件系统</h2>
            <p>展示本机素材库的真实分类和数量；不会上传或覆盖你的素材。</p>
          </div>
          <button type="button" className="commerce-modal-close" aria-label="关闭文件系统" onClick={onClose}>
            <IconX size={15} />
          </button>
        </header>

        <div className="commerce-fs-list">
          {groups.map((group) => (
            <div key={group.name} className="commerce-fs-row">
              <span className="commerce-fs-icon" aria-hidden="true">
                <IconFolder size={15} />
              </span>
              <div className="commerce-fs-info">
                <strong>{group.name}</strong>
                <small>{group.subtitle}</small>
              </div>
              <button
                type="button"
                className="commerce-fs-link-btn"
                onClick={() => {
                  onClose()
                  onOpenLibrary()
                }}
              >
                打开素材库
              </button>
            </div>
          ))}
        </div>

        <footer className="commerce-fs-foot">
          <button
            type="button"
            className="commerce-fs-primary-btn"
            onClick={() => {
              onClose()
              onOpenLibrary()
            }}
          >
            打开完整素材库（{activeAssets.length} 个素材）
          </button>
        </footer>
      </div>
    </dialog>
  )
}

function AddPlanDialog({
  open,
  onClose,
  onCreate,
}: {
  open: boolean
  onClose: () => void
  onCreate: (plan: ScheduledPlan) => void
}) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const lightDismiss = useDialogLightDismiss()
  const [name, setName] = useState('')
  const [eventText, setEventText] = useState('')
  const [triggerMode, setTriggerMode] = useState<'cron' | 'interval' | 'once'>('cron')
  const [scheduleExpr, setScheduleExpr] = useState('0 8 * * *')
  const [timezone, setTimezone] = useState('')
  const [handleMode, setHandleMode] = useState<'main_event' | 'isolated_chat'>('main_event')

  useEffect(() => {
    const el = dialogRef.current
    if (!el) return
    if (open && !el.open) el.showModal()
    if (!open && el.open) el.close()
  }, [open])

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault()
    if (!name.trim()) return
    onCreate({
      id: crypto.randomUUID(),
      name: name.trim(),
      eventText: eventText.trim() || '整理本周商品主图，列出待补拍的角度。',
      triggerMode,
      scheduleExpr: scheduleExpr.trim() || '0 8 * * *',
      timezone: timezone.trim() || 'Asia/Shanghai',
      handleMode,
      status: 'scheduled',
      createdAt: Date.now(),
    })
    setName('')
    setEventText('')
    onClose()
  }

  return (
    <dialog
      ref={dialogRef}
      className="commerce-modal-dialog"
      aria-labelledby="commerce-add-plan-title"
      {...({ closedby: 'any' } as Record<string, string>)}
      onCancel={(e) => { e.preventDefault(); onClose() }}
      onClose={onClose}
      onPointerDown={lightDismiss.onPointerDown}
      onPointerUp={lightDismiss.onPointerUp}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <form className="commerce-plan-form" onSubmit={handleSubmit}>
        <header className="commerce-plan-form-head">
          <div>
            <h2 id="commerce-add-plan-title">安排一项工作</h2>
            <p>先写工作内容，再设置触发方式。计划保存在本机，服务运行时才会执行。</p>
          </div>
          <button type="button" className="commerce-modal-close" aria-label="关闭安排计划" onClick={onClose}>
            <IconX size={15} />
          </button>
        </header>

        <label className="commerce-plan-field">
          <span>1 · 工作名称</span>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="如：每日竞品价格巡检"
            required
            autoFocus
          />
        </label>

        <label className="commerce-plan-field">
          <span>系统事件文本</span>
          <textarea
            rows={4}
            value={eventText}
            onChange={(e) => setEventText(e.target.value)}
            placeholder="整理本周商品主图，列出待补拍的角度。"
          />
        </label>

        <div className="commerce-plan-field">
          <span>2 · 何时执行</span>
          <div className="commerce-plan-pills" role="group" aria-label="触发方式">
            {(
              [
                ['cron', 'Cron 表达式', '0 8 * * *'],
                ['interval', '间隔', '每 6 小时'],
                ['once', '一次性', '2026-12-01 09:00'],
              ] as const
            ).map(([mode, label, sample]) => (
              <button
                key={mode}
                type="button"
                className={`commerce-plan-pill ${triggerMode === mode ? 'active' : ''}`}
                onClick={() => {
                  setTriggerMode(mode)
                  setScheduleExpr(sample)
                }}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="commerce-plan-schedule-row">
            <input
              aria-label="执行时间表达式"
              value={scheduleExpr}
              onChange={(e) => setScheduleExpr(e.target.value)}
              placeholder="0 8 * * *"
            />
            <input
              aria-label="时区"
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
              placeholder="时区（可选，如 Asia/Shanghai）"
            />
          </div>
        </div>

        <div className="commerce-plan-field">
          <span>3 · 如何处理</span>
          <div className="commerce-plan-pills" role="group" aria-label="处理方式">
            <button
              type="button"
              className={`commerce-plan-pill ${handleMode === 'main_event' ? 'active' : ''}`}
              onClick={() => setHandleMode('main_event')}
            >
              系统事件（主会话）
            </button>
            <button
              type="button"
              className={`commerce-plan-pill ${handleMode === 'isolated_chat' ? 'active' : ''}`}
              onClick={() => setHandleMode('isolated_chat')}
            >
              对话（独立会话）
            </button>
          </div>
        </div>

        <footer className="commerce-plan-form-foot">
          <button type="button" className="btn" onClick={onClose}>取消</button>
          <button type="submit" className="commerce-plan-submit" disabled={!name.trim()}>创建</button>
        </footer>
      </form>
    </dialog>
  )
}

export function CommerceTaskCenter({
  recentLinks,
  onBack,
  onViewReport,
}: {
  recentLinks: string[]
  onBack: () => void
  onViewReport: (url: string, report?: string) => void
}) {
  const [subTab, setSubTab] = useState<'scheduled' | 'collect'>('scheduled')
  const [filter, setFilter] = useState<'all' | 'scheduled' | 'paused'>('all')
  const [plans, setPlans] = useState<ScheduledPlan[]>(() => loadScheduledPlans())
  const [records, setRecords] = useState<ProductCollectRecord[]>(() => loadCollectRecords())
  const [addOpen, setAddOpen] = useState(false)

  const scheduledCount = plans.filter((p) => p.status === 'scheduled').length
  const pausedCount = plans.filter((p) => p.status === 'paused').length
  const visiblePlans = plans.filter((p) => filter === 'all' || p.status === filter)

  const combinedRecords = useMemo(() => {
    const known = new Set(records.map((r) => r.url))
    const extras: ProductCollectRecord[] = recentLinks
      .filter((url) => !known.has(url))
      .map((url) => ({
        id: `recent-${url}`,
        url,
        title: commerceHost(url),
        summary: '已读取商品页部分可见内容；未返回的模块不会使用演示数据填充。',
        updatedAt: 0,
      }))
    return [...records, ...extras]
  }, [records, recentLinks])

  function handleCreatePlan(plan: ScheduledPlan) {
    const next = [plan, ...plans]
    setPlans(next)
    saveScheduledPlans(next)
  }

  function handleTogglePlan(id: string) {
    const next = plans.map((item) =>
      item.id === id
        ? { ...item, status: item.status === 'scheduled' ? 'paused' as const : 'scheduled' as const }
        : item,
    )
    setPlans(next)
    saveScheduledPlans(next)
  }

  function handleDeletePlan(id: string) {
    const next = plans.filter((item) => item.id !== id)
    setPlans(next)
    saveScheduledPlans(next)
  }

  return (
    <div className="commerce-task-center">
      <header className="commerce-tc-head">
        <div>
          <span className="commerce-eyebrow">TASK CENTER</span>
          <h1>任务管理</h1>
          <p>在商品分析台统一管理定时任务和商品采集任务。</p>
        </div>
        <button type="button" className="commerce-tc-back" onClick={onBack}>
          <IconChevronLeft size={14} /> 返回工作应用
        </button>
      </header>

      <nav className="commerce-tc-tabs" role="tablist" aria-label="任务管理分类">
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'scheduled'}
          className={`commerce-tc-tab ${subTab === 'scheduled' ? 'active' : ''}`}
          onClick={() => setSubTab('scheduled')}
        >
          定时任务
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'collect'}
          className={`commerce-tc-tab ${subTab === 'collect' ? 'active' : ''}`}
          onClick={() => setSubTab('collect')}
        >
          商品采集任务
        </button>
      </nav>

      {subTab === 'scheduled' ? (
        <section className="commerce-tc-body">
          <div className="commerce-tc-plan-top">
            <div>
              <h2>工作计划</h2>
              <p>安排资料整理与分析，让每次执行都有记录。</p>
            </div>
          </div>

          <div className="commerce-tc-toolbar">
            <div className="commerce-tc-filter-group" role="group" aria-label="按状态筛选计划">
              <button
                type="button"
                className={filter === 'all' ? 'active' : ''}
                onClick={() => setFilter('all')}
              >
                全部 <span>{plans.length}</span>
              </button>
              <button
                type="button"
                className={filter === 'scheduled' ? 'active' : ''}
                onClick={() => setFilter('scheduled')}
              >
                已安排 <span>{scheduledCount}</span>
              </button>
              <button
                type="button"
                className={filter === 'paused' ? 'active' : ''}
                onClick={() => setFilter('paused')}
              >
                已暂停 <span>{pausedCount}</span>
              </button>
            </div>
            <div className="commerce-tc-actions">
              <button
                type="button"
                className="commerce-tc-refresh"
                onClick={() => setPlans(loadScheduledPlans())}
              >
                <IconReload size={14} /> 刷新
              </button>
              <button
                type="button"
                className="commerce-tc-add-btn"
                onClick={() => setAddOpen(true)}
              >
                <IconPlus size={14} /> 添加计划
              </button>
            </div>
          </div>

          <div className="commerce-tc-list-head">
            <strong>计划清单</strong>
            <span>查看下一次执行与最近结果</span>
          </div>

          {visiblePlans.length === 0 ? (
            <div className="commerce-tc-empty-card">
              <h3>从一项工作开始安排</h3>
              <p>可以定期整理素材、发送工作提醒，或交给指定助手处理。</p>
              <button
                type="button"
                className="commerce-tc-add-btn"
                onClick={() => setAddOpen(true)}
              >
                添加计划
              </button>
            </div>
          ) : (
            <ul className="commerce-tc-plan-list">
              {visiblePlans.map((plan) => (
                <li key={plan.id} className="commerce-tc-plan-item">
                  <div className="commerce-tc-plan-main">
                    <div className="commerce-tc-plan-title">
                      <strong>{plan.name}</strong>
                      <span className={`commerce-plan-badge is-${plan.status}`}>
                        {plan.status === 'scheduled' ? '已安排' : '已暂停'}
                      </span>
                    </div>
                    <p>{plan.eventText}</p>
                    <small>
                      触发：{plan.scheduleExpr}（{plan.timezone}） ·{' '}
                      {plan.handleMode === 'main_event' ? '系统事件（主会话）' : '对话（独立会话）'}
                    </small>
                  </div>
                  <div className="commerce-tc-plan-ops">
                    <button type="button" className="btn small" onClick={() => handleTogglePlan(plan.id)}>
                      {plan.status === 'scheduled' ? '暂停' : '恢复'}
                    </button>
                    <button
                      type="button"
                      className="btn small"
                      aria-label={`删除计划 ${plan.name}`}
                      onClick={() => handleDeletePlan(plan.id)}
                    >
                      <IconTrash size={13} />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}

          <AddPlanDialog
            open={addOpen}
            onClose={() => setAddOpen(false)}
            onCreate={handleCreatePlan}
          />
        </section>
      ) : (
        <section className="commerce-tc-collect-body">
          {combinedRecords.length === 0 ? (
            <div className="commerce-tc-empty-card">
              <h3>暂无商品采集任务</h3>
              <p>在工作区打开商品链接或分析商品后，采集与分析记录会自动保存在这里。</p>
              <button type="button" className="commerce-tc-add-btn" onClick={onBack}>
                返回打开商品链接
              </button>
            </div>
          ) : (
            <ul className="commerce-collect-list">
              {combinedRecords.map((item) => (
                <li key={item.id} className="commerce-collect-row">
                  <span className="commerce-collect-icon" aria-hidden="true">↗</span>
                  <div className="commerce-collect-copy">
                    <strong>{item.title}</strong>
                    <small>{item.summary}</small>
                  </div>
                  <button
                    type="button"
                    className="commerce-fs-link-btn"
                    onClick={() => {
                      setRecords(loadCollectRecords())
                      onViewReport(item.url, item.report)
                    }}
                  >
                    查看报告
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  )
}

export function CommerceMoreMenu({
  open,
  zoomPercent,
  recentLinks,
  onClose,
  onNewTab,
  onOpenLink,
  onClearHistory,
  onZoomChange,
}: {
  open: boolean
  zoomPercent: number
  recentLinks: string[]
  onClose: () => void
  onNewTab: () => void
  onOpenLink: (url: string) => void
  onClearHistory: () => void
  onZoomChange: (next: number) => void
}) {
  const pushToast = useWorkbench((state) => state.pushToast)
  const [submenu, setSubmenu] = useState<'none' | 'history' | 'bookmarks'>('none')
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    function handleOutside(event: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        onClose()
      }
    }
    function handleEsc(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('mousedown', handleOutside)
    document.addEventListener('keydown', handleEsc)
    return () => {
      document.removeEventListener('mousedown', handleOutside)
      document.removeEventListener('keydown', handleEsc)
    }
  }, [open, onClose])

  if (!open) return null

  return (
    <div ref={menuRef} className="commerce-more-menu" aria-label="浏览器更多操作">
      <button
        type="button"
        className="commerce-more-item"
        onClick={() => {
          onClose()
          onNewTab()
        }}
      >
        <span>打开新的标签页</span>
        <kbd>Ctrl T</kbd>
      </button>

      <button
        type="button"
        className={`commerce-more-item ${submenu === 'history' ? 'is-expanded' : ''}`}
        onClick={() => setSubmenu((v) => (v === 'history' ? 'none' : 'history'))}
      >
        <span>历史记录</span>
        <IconChevronRight size={14} />
      </button>
      {submenu === 'history' && (
        <div className="commerce-more-sublist">
          {recentLinks.length === 0 ? (
            <span className="commerce-more-empty">暂无最近浏览记录</span>
          ) : (
            recentLinks.slice(0, 6).map((url) => (
              <button
                key={url}
                type="button"
                className="commerce-more-subitem"
                onClick={() => {
                  onClose()
                  onOpenLink(url)
                }}
              >
                {commerceHost(url)}
              </button>
            ))
          )}
        </div>
      )}

      <button
        type="button"
        className={`commerce-more-item ${submenu === 'bookmarks' ? 'is-expanded' : ''}`}
        onClick={() => setSubmenu((v) => (v === 'bookmarks' ? 'none' : 'bookmarks'))}
      >
        <span>书签和清单</span>
        <IconChevronRight size={14} />
      </button>
      {submenu === 'bookmarks' && (
        <div className="commerce-more-sublist">
          {commerceSourceGroups.slice(0, 2).flatMap((g) => g.sources).map((src) => (
            <button
              key={src.url}
              type="button"
              className="commerce-more-subitem"
              onClick={() => {
                onClose()
                onOpenLink(src.url)
              }}
            >
              {src.name} · {commerceHost(src.url)}
            </button>
          ))}
        </div>
      )}

      <button
        type="button"
        className="commerce-more-item"
        onClick={() => {
          onClose()
          pushToast({
            title: '导入浏览器数据',
            body: '当前商品分析台使用独立干净会话；如需导入链接请点击「+ 添加链接」。',
            tone: 'success',
          })
        }}
      >
        <span>导入浏览器数据...</span>
      </button>

      <button
        type="button"
        className="commerce-more-item"
        onClick={() => {
          onClose()
          pushToast({
            title: '密码管理',
            body: '内置商品网页使用系统 WebView2 安全隔离凭据，不在明文配置中保存站点密码。',
            tone: 'success',
          })
        }}
      >
        <span>密码管理</span>
      </button>

      <hr className="commerce-more-sep" />

      <button
        type="button"
        className="commerce-more-item"
        onClick={() => {
          onClearHistory()
          onClose()
          pushToast({ title: '已清除浏览数据', body: '最近访问记录已清空。', tone: 'success' })
        }}
      >
        <span>删除浏览数据...</span>
        <kbd>Ctrl Shift Del</kbd>
      </button>

      <hr className="commerce-more-sep" />

      <div className="commerce-more-zoom">
        <span>缩放</span>
        <div className="commerce-more-zoom-ctrl">
          <button type="button" aria-label="缩小页面" onClick={() => onZoomChange(Math.max(70, zoomPercent - 10))}>−</button>
          <span>{zoomPercent}%</span>
          <button type="button" aria-label="放大页面" onClick={() => onZoomChange(Math.min(150, zoomPercent + 10))}>+</button>
          <button type="button" aria-label="重置缩放" title="重置为 100%" onClick={() => onZoomChange(100)}>⛶</button>
        </div>
      </div>
    </div>
  )
}
