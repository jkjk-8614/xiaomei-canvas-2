import { useEffect, useId, useRef, useState, type RefObject } from 'react'
import { isTauri } from '@tauri-apps/api/core'
import type { api } from '../../api'
import { IconChevronRight, IconTrash, IconX } from '../../components/NavIcons'
import { sourceNameFor } from './commerceSources'
import { commerceHistoryTitle, parseCommerceBookmarkFile, type CommerceBookmark, type CommerceVisit } from './commerceStorage'

export type BrowserDialog = 'history' | 'bookmarks' | 'import' | 'passwords' | 'clear'

const titles: Record<BrowserDialog, string> = {
  history: '浏览历史',
  bookmarks: '书签和清单',
  import: '导入浏览器数据',
  passwords: '密码管理',
  clear: '删除浏览数据',
}

export function CommerceMoreMenu({
  trigger, zoomPercent, fullscreen, onClose, onNewTab, onOpenDialog, onZoomChange, onFullscreen,
}: {
  trigger: RefObject<HTMLButtonElement | null>
  zoomPercent: number
  fullscreen: boolean
  onClose: () => void
  onNewTab: () => void
  onOpenDialog: (dialog: BrowserDialog) => void
  onZoomChange: (next: number) => void
  onFullscreen: () => void
}) {
  const menu = useRef<HTMLDivElement>(null)

  useEffect(() => {
    function handleOutside(event: PointerEvent) {
      const target = event.target as Node
      if (!menu.current?.contains(target) && !trigger.current?.contains(target)) onClose()
    }
    function handleEscape(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      event.preventDefault()
      onClose()
      trigger.current?.focus()
    }
    document.addEventListener('pointerdown', handleOutside)
    document.addEventListener('keydown', handleEscape)
    return () => {
      document.removeEventListener('pointerdown', handleOutside)
      document.removeEventListener('keydown', handleEscape)
    }
  }, [onClose, trigger])

  return (
    <div ref={menu} className="commerce-more-menu" role="group" aria-label="浏览器更多操作">
      <button type="button" className="commerce-more-item" onClick={onNewTab} aria-keyshortcuts="Control+T">
        <span>打开新的标签页</span><kbd>Ctrl T</kbd>
      </button>
      {(['history', 'bookmarks', 'import', 'passwords'] as const).map((item) => (
        <button key={item} type="button" className="commerce-more-item" aria-haspopup="dialog" onClick={() => onOpenDialog(item)}>
          <span>{item === 'history' ? '历史记录' : titles[item]}</span>
          {(item === 'history' || item === 'bookmarks') && <IconChevronRight size={14} />}
        </button>
      ))}
      <hr className="commerce-more-sep" />
      <button type="button" className="commerce-more-item" aria-haspopup="dialog" onClick={() => onOpenDialog('clear')} aria-keyshortcuts="Control+Shift+Delete">
        <span>删除浏览数据…</span><kbd>Ctrl Shift Del</kbd>
      </button>
      <hr className="commerce-more-sep" />
      <div className="commerce-more-zoom">
        <span>缩放</span>
        <div className="commerce-more-zoom-ctrl">
          <button type="button" aria-label="缩小页面" disabled={zoomPercent <= 70} onClick={() => onZoomChange(zoomPercent - 10)}>−</button>
          <button type="button" className="commerce-zoom-value" aria-label={`当前缩放 ${zoomPercent}%，重置为 100%`} title="重置缩放" onClick={() => onZoomChange(100)}>{zoomPercent}%</button>
          <button type="button" aria-label="放大页面" disabled={zoomPercent >= 150} onClick={() => onZoomChange(zoomPercent + 10)}>+</button>
          <button type="button" aria-label={fullscreen ? '退出全屏' : '全屏'} title={fullscreen ? '退出全屏' : '全屏'} onClick={onFullscreen}>⛶</button>
        </div>
      </div>
    </div>
  )
}

type BrowsingData = { history: boolean; siteData: boolean; cache: boolean }

export function CommerceBrowserDialog({
  kind, history, bookmarks, currentPage, profileAction, onSaveBookmarks, onOpenLink, onClearHistory, onClose,
}: {
  kind: BrowserDialog
  history: CommerceVisit[]
  bookmarks: CommerceBookmark[]
  currentPage?: CommerceBookmark
  profileAction: typeof api.commerceProfileAction
  onSaveBookmarks: (items: CommerceBookmark[]) => void
  onOpenLink: (url: string) => void
  onClearHistory: () => void
  onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const desktop = isTauri()
  const [busy, setBusy] = useState(kind === 'passwords' && desktop)
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean }>()
  const [savePasswords, setSavePasswords] = useState<boolean>()
  const [confirmPasswords, setConfirmPasswords] = useState(false)
  const [data, setData] = useState<BrowsingData>({ history: true, siteData: false, cache: false })
  const [file, setFile] = useState<File>()

  useEffect(() => {
    if (dialog.current && !dialog.current.open) dialog.current.showModal()
  }, [])

  useEffect(() => {
    if (kind !== 'passwords' || !desktop) return
    let mounted = true
    void profileAction('password_status').then((enabled) => {
      if (mounted) setSavePasswords(enabled)
    }).catch((error) => {
      if (mounted) setFeedback({ text: String(error), error: true })
    }).finally(() => {
      if (mounted) setBusy(false)
    })
    return () => { mounted = false }
  }, [desktop, kind, profileAction])

  async function perform(operation: () => Promise<void>) {
    setBusy(true)
    setFeedback(undefined)
    try {
      await operation()
    } catch (error) {
      setFeedback({ text: error instanceof Error ? error.message : String(error), error: true })
    } finally {
      setBusy(false)
    }
  }

  async function importBookmarks() {
    if (!file) return
    if (file.size > 20 * 1024 * 1024) throw new Error('书签文件不能超过 20 MB。')
    const imported = parseCommerceBookmarkFile(await file.text())
    if (!imported.length) throw new Error('文件中没有可导入的 HTTP 或 HTTPS 书签。请选择浏览器导出的书签 HTML 文件。')
    const existing = new Set(bookmarks.filter((item) => !item.readLater).map((item) => item.url))
    const added = imported.filter((item) => !existing.has(item.url))
    if (added.length) onSaveBookmarks([...bookmarks, ...added])
    setFeedback({ text: added.length ? `已导入 ${added.length} 个书签。` : '文件中的书签已存在。' })
  }

  function linkRow(url: string, title: string, remove?: () => void) {
    return (
      <li key={url} className="commerce-browser-list-row">
        <button type="button" className="commerce-browser-list-link" title={`${title}\n${url}`} onClick={() => onOpenLink(url)}>
          <strong>{title}</strong><small>{url}</small>
        </button>
        {remove && <button type="button" className="commerce-modal-close" aria-label={`移除 ${title}`} onClick={remove}><IconTrash size={14} /></button>}
      </li>
    )
  }

  function addCurrentPage(readLater: boolean) {
    if (!currentPage) return
    try {
      onSaveBookmarks([{ ...currentPage, readLater }, ...bookmarks])
    } catch {
      setFeedback({ text: '无法保存链接。请检查本地存储后重试。', error: true })
    }
  }

  const savedIn = (readLater: boolean) => bookmarks.some((item) => item.url === currentPage?.url && Boolean(item.readLater) === readLater)

  return (
    <dialog
      ref={dialog}
      className="commerce-modal-dialog"
      aria-labelledby={titleId}
      onCancel={(event) => { event.preventDefault(); if (!busy) onClose() }}
    >
      <div className="commerce-add-source-card commerce-browser-settings">
        <header className="commerce-add-source-head">
          <h2 id={titleId}>{titles[kind]}</h2>
          <button type="button" className="commerce-modal-close" aria-label="关闭" autoFocus disabled={busy} onClick={onClose}><IconX size={15} /></button>
        </header>

        {kind === 'history' && (history.length ? (
          <ul className="commerce-browser-list">{history.map((visit) => linkRow(visit.url, commerceHistoryTitle(visit, sourceNameFor(visit.url))))}</ul>
        ) : <p className="commerce-add-source-desc">暂无浏览记录。</p>)}

        {kind === 'bookmarks' && (
          <>
            {currentPage && (
              <div className="commerce-browser-settings-actions">
                <button type="button" className="btn" disabled={savedIn(false)} onClick={() => addCurrentPage(false)}>{savedIn(false) ? '已加书签' : '为当前网页加书签'}</button>
                <button type="button" className="btn" disabled={savedIn(true)} onClick={() => addCurrentPage(true)}>{savedIn(true) ? '已加入稍后阅读' : '加入稍后阅读'}</button>
              </div>
            )}
            <div className="commerce-bookmark-groups">
              {[false, true].map((readLater) => {
                const items = bookmarks.filter((item) => Boolean(item.readLater) === readLater)
                return (
                  <section key={String(readLater)}>
                    <h3>{readLater ? '稍后阅读' : '书签'}</h3>
                    {items.length ? <ul className="commerce-browser-list">{items.map((item) => linkRow(item.url, item.title, () => {
                      void perform(async () => onSaveBookmarks(bookmarks.filter((entry) => entry !== item)))
                    }))}</ul> : <p className="commerce-add-source-desc">{readLater ? '暂无待看网页。' : '暂无书签。'}</p>}
                  </section>
                )
              })}
            </div>
          </>
        )}

        {kind === 'import' && (
          <>
            <p className="commerce-add-source-desc">选择从 Chrome、Edge 或其他浏览器导出的书签 HTML 文件。导入的链接会出现在书签中。</p>
            <input type="file" aria-label="书签 HTML 文件" accept=".html,.htm,text/html" disabled={busy} onChange={(event) => { setFile(event.target.files?.[0]); setFeedback(undefined) }} />
            <div className="commerce-browser-settings-actions">
              <button type="button" className="commerce-fs-primary-btn" disabled={busy || !file} onClick={() => void perform(importBookmarks)}>{busy ? '正在导入…' : '导入书签'}</button>
            </div>
          </>
        )}

        {kind === 'passwords' && (desktop ? (
          <>
            <p className="commerce-add-source-desc">网页登录时可由 WebView2 提示保存密码。关闭提示后，已保存的密码仍可自动填充。</p>
            <label className="commerce-browser-checkbox">
              <input type="checkbox" checked={savePasswords === true} disabled={busy || savePasswords === undefined} onChange={(event) => {
                const enabled = event.target.checked
                void perform(async () => setSavePasswords(await profileAction(enabled ? 'password_enable' : 'password_disable')))
              }} /> 提示保存网站密码
            </label>
            {confirmPasswords && <p className="commerce-add-source-desc">删除后，已保存的网站密码将无法自动填充。</p>}
            <div className="commerce-browser-settings-actions">
              {confirmPasswords && <button type="button" className="btn" disabled={busy} onClick={() => setConfirmPasswords(false)}>取消删除</button>}
              <button type="button" className="btn" disabled={busy} onClick={() => {
                if (!confirmPasswords) return setConfirmPasswords(true)
                void perform(async () => {
                  await profileAction('clear_passwords')
                  setConfirmPasswords(false)
                  setFeedback({ text: '已删除内置浏览器保存的网站密码。' })
                })
              }}>{confirmPasswords ? '确认删除密码' : '删除已保存的密码…'}</button>
            </div>
          </>
        ) : <p className="commerce-add-source-desc">请在小美画布 Windows 桌面版中管理网站密码。</p>)}

        {kind === 'clear' && (
          <>
            <label className="commerce-browser-checkbox"><input type="checkbox" checked={data.history} disabled={busy} onChange={(event) => setData({ ...data, history: event.target.checked })} /> 浏览历史</label>
            {desktop && <>
              <label className="commerce-browser-checkbox"><input type="checkbox" checked={data.siteData} disabled={busy} onChange={(event) => setData({ ...data, siteData: event.target.checked })} /> Cookie 和网站数据（会退出网站登录）</label>
              <label className="commerce-browser-checkbox"><input type="checkbox" checked={data.cache} disabled={busy} onChange={(event) => setData({ ...data, cache: event.target.checked })} /> 缓存</label>
            </>}
            <div className="commerce-browser-settings-actions">
              <button type="button" className="btn" disabled={busy} onClick={onClose}>取消</button>
              <button type="button" className="commerce-fs-primary-btn" disabled={busy || !Object.values(data).some(Boolean)} onClick={() => void perform(async () => {
                if (desktop) await profileAction('clear_data', data)
                if (data.history) onClearHistory()
                setFeedback({ text: '已删除所选浏览数据。' })
              })}>{busy ? '正在删除…' : '删除所选数据'}</button>
            </div>
          </>
        )}
        {feedback && <p className="commerce-add-source-desc" role={feedback.error ? 'alert' : 'status'}>{feedback.text}</p>}
      </div>
    </dialog>
  )
}
