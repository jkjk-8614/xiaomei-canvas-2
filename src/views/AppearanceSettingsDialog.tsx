import { useEffect, useRef, useState, type RefObject } from 'react'
import { isTauri } from '@tauri-apps/api/core'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import { api } from '../api'
import { useDialogLightDismiss } from '../components/dialogLightDismiss'
import { IconCheck, IconX } from '../components/NavIcons'
import { applyPreferencesToDom, resolveFontBase, useWorkbench } from '../store'
import type { AppearancePreferences } from '../types'
import { CanvasSettings, GridSettings, InteractionSettings, SoundSettings } from './GlobalSettingsPanels'
import './AppearanceSettingsDialog.css'

const SKINS = [
  { value: 'dark', label: '暗色背景' },
  { value: 'soft', label: '柔和护眼' },
  { value: 'paper', label: '暖纸复古' },
  { value: 'light', label: '亮色背景' },
  { value: 'pink', label: '奶油粉彩' },
] as const

const ACCENTS = [
  { value: 'ink', label: '墨黑' },
  { value: 'teal', label: '青色' },
  { value: 'green', label: '护眼绿' },
  { value: 'purple', label: '紫色' },
  { value: 'orange', label: '橙色' },
  { value: 'pink', label: '亮粉色' },
] as const

const INTERFACE_SCALES = [90, 100, 110]

const CANVAS_BACKGROUNDS = [
  { value: 'dots', label: '点阵网格' },
  { value: 'lines', label: '十字方格' },
  { value: 'solid', label: '纯色背景' },
] as const

const DEFAULT_APPEARANCE: AppearancePreferences = {
  themeMode: 'light',
  uiFont: 'system',
  uiScale: 16,
  interfaceScale: 100,
  accentColor: 'teal',
  canvasGridStyle: 'dots',
}

const PREVIEW_APPEARANCE_KEY = 'xm_preview_appearance'

function readPreviewAppearance(): AppearancePreferences {
  try {
    const raw = localStorage.getItem(PREVIEW_APPEARANCE_KEY)
    if (!raw) return DEFAULT_APPEARANCE
    return { ...DEFAULT_APPEARANCE, ...(JSON.parse(raw) as Partial<AppearancePreferences>) }
  } catch {
    return DEFAULT_APPEARANCE
  }
}

function setInterfaceScale(scale: number) {
  return getCurrentWebview().setZoom(scale / 100)
}

export function AppearanceSettingsDialog({ dialogRef }: { dialogRef: RefObject<HTMLDialogElement | null> }) {
  const [page, setPage] = useState('画布功能')
  const [prefs, setPrefs] = useState<AppearancePreferences | null>(null)
  const [error, setError] = useState('')
  const persisted = useRef<AppearancePreferences | null>(null)
  const pending = useRef(Promise.resolve())
  const latestUpdate = useRef(0)
  const lightDismiss = useDialogLightDismiss()

  useEffect(() => {
    let cancelled = false
    if (!isTauri()) {
      const fallback = readPreviewAppearance()
      persisted.current = fallback
      Promise.resolve().then(() => {
        if (cancelled) return
        setPrefs(fallback)
        applyPreferencesToDom(fallback)
      })
      return () => { cancelled = true }
    }
    void api.getAppPreferences().then((loaded) => {
      if (cancelled) return
      persisted.current = loaded
      setPrefs(loaded)
      applyPreferencesToDom(loaded)
      pending.current = setInterfaceScale(loaded.interfaceScale).catch(() => {
        if (!cancelled) setError('无法应用界面缩放，请重新选择缩放比例。')
      })
    }).catch(() => {
      if (!cancelled) {
        persisted.current = DEFAULT_APPEARANCE
        setPrefs(DEFAULT_APPEARANCE)
        applyPreferencesToDom(DEFAULT_APPEARANCE)
      }
    })
    return () => { cancelled = true }
  }, [])

  function update(patch: Partial<AppearancePreferences>) {
    if (!prefs) return
    const updateId = ++latestUpdate.current
    const next = { ...prefs, ...patch }
    setError('')
    setPrefs(next)
    applyPreferencesToDom(next)
    if (!isTauri()) {
      persisted.current = next
      try {
        localStorage.setItem(PREVIEW_APPEARANCE_KEY, JSON.stringify(next))
      } catch {
        // ignore storage quota
      }
      return
    }
    pending.current = pending.current.then(async () => {
      try {
        if (patch.interfaceScale !== undefined) await setInterfaceScale(patch.interfaceScale)
        persisted.current = await api.saveAppPreferences(patch)
      } catch (err) {
        let detail = err instanceof Error ? err.message : String(err)
        if (patch.interfaceScale !== undefined && persisted.current) {
          try {
            await setInterfaceScale(persisted.current.interfaceScale)
          } catch (restoreError) {
            detail += ` ${String(restoreError)}`
          }
        }
        const message = `全局设置更新失败。请重新选择后重试。 ${detail}`
        setError(message)
        if (!dialogRef.current?.open) useWorkbench.setState({ bannerError: message })
      }
      if (updateId === latestUpdate.current && persisted.current) {
        setPrefs(persisted.current)
        applyPreferencesToDom(persisted.current)
      }
    })
  }

  return (
    <dialog
      ref={dialogRef}
      className="appearance-dialog"
      aria-labelledby="appearance-title"
      {...({ closedby: 'any' } as Record<string, string>)}
      onPointerDown={lightDismiss.onPointerDown}
      onPointerUp={lightDismiss.onPointerUp}
    >
      <header className="appearance-header">
        <h2 id="appearance-title">全局设置</h2>
        <button type="button" className="appearance-close" aria-label="关闭全局设置" onClick={() => dialogRef.current?.close()}>
          <IconX size={16} />
        </button>
      </header>
      <div className="gs-layout">
      <nav aria-label="全局设置分类">
        {['画布功能', '画布', '交互', '提示音'].map((name, i) =>
          <button key={name} aria-current={page === name ? 'page' : undefined} onClick={() => setPage(name)}>
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">
              <path d={['M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z','M3 3h18v18H3z M9 3v18 M15 3v18 M3 9h18 M3 15h18','M4 3l16 8-7 2-2 7z','M4 17h16l-2-4V9a6 6 0 0 0-12 0v4z M10 20q2 3 4 0'][i]} />
            </svg>{name}
          </button>)}
      </nav>
      <div className="appearance-body" key={page}>
        <h3>{page}</h3>
        {page === '提示音' && <SoundSettings />}
        {page === '交互' && <InteractionSettings />}
        {error && <p className="appearance-error" role="alert">{error}</p>}
        {!prefs && !error && <p role="status">正在读取全局设置…</p>}
        {prefs && page === '画布功能' && <CanvasSettings notifications={!!prefs.taskNotifications}
          notify={() => update({ taskNotifications: !prefs.taskNotifications })}
          kind={prefs.notificationKind ?? 'all'} selectKind={notificationKind => update({ notificationKind })} />}
        {prefs && page === '画布' && <>
          <fieldset>
            <legend>画布背景样式</legend>
            <div className="segmented appearance-options">
              {CANVAS_BACKGROUNDS.map(({ value, label }) => (
                <button key={value} type="button" aria-pressed={prefs.canvasGridStyle === value}
                  onClick={() => update({ canvasGridStyle: value })}>
                  {label}
                </button>
              ))}
            </div>
          </fieldset>
          <GridSettings dots={prefs.canvasGridStyle === 'dots'} />
          <fieldset>
            <legend>皮肤设置</legend>
            <div className="nx-appearance-skins">
              {SKINS.map(({ value, label }) => (
                <button key={value} type="button" className="nx-appearance-skin"
                  data-skin={value} aria-pressed={prefs.themeMode === value}
                  onClick={() => update(value === 'pink' ? { themeMode: value, accentColor: 'pink' } : { themeMode: value })}>
                  <span className="appearance-preview" aria-hidden="true"><i /></span>
                  <span className="nx-appearance-skin-label">
                    {label}
                    {prefs.themeMode === value && <IconCheck size={16} />}
                  </span>
                </button>
              ))}
            </div>
          </fieldset>
          <label className="nx-appearance-field">
            <span>界面字体</span>
            <select value={prefs.uiFont} onChange={(event) => update({ uiFont: event.target.value as AppearancePreferences['uiFont'] })}>
              <option value="system">系统默认</option>
              <option value="sans">清晰黑体</option>
              <option value="rounded">柔和圆体</option>
              <option value="serif">宋体</option>
            </select>
          </label>
          <label className="nx-appearance-field">
            <span>字体大小</span>
            <select value={resolveFontBase(prefs.uiScale)} onChange={(event) => update({ uiScale: Number(event.target.value) })}>
              <option value={14}>较小（14px）</option>
              <option value={16}>标准（16px）</option>
              <option value={18}>较大（18px）</option>
              <option value={20}>超大（20px）</option>
            </select>
          </label>
          <fieldset>
            <legend>界面主色</legend>
            <div className="appearance-accents">
              {ACCENTS.map(({ value, label }) => (
                <button key={value} type="button" data-accent={value} className="appearance-swatch"
                  aria-label={label} title={label} aria-pressed={prefs.accentColor === value}
                  onClick={() => update({ accentColor: value })} />
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend>界面缩放比例（当前 {prefs.interfaceScale}%）</legend>
            <div className="segmented appearance-options">
              {INTERFACE_SCALES.map((scale) => (
                <button key={scale} type="button" aria-pressed={prefs.interfaceScale === scale}
                  onClick={() => update({ interfaceScale: scale })}>
                  {scale}%
                </button>
              ))}
            </div>
          </fieldset>
        </>}
      </div>
      </div>
    </dialog>
  )
}
