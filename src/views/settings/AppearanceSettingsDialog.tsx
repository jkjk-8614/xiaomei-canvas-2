import { mountMoye } from '../../moye/skin'
import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import { isTauri } from '@tauri-apps/api/core'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import { api } from '../../api'
import { useDialogLightDismiss } from '../../components/dialogLightDismiss'
import { IconCheck, IconX } from '../../components/NavIcons'
import { useSettings } from '../../globalSettings'
import { applyPreferencesToDom, resolveFontBase, useWorkbench } from '../../store'
import type { AppearancePreferences } from '../../types'
import {
  CanvasSettings,
  GridSettings,
  InteractionSettings,
  SegmentedChoices,
  SettingsRow,
  SettingsSection,
  SoundSettings,
} from './GlobalSettingsPanels'
import './AppearanceSettingsDialog.css'

const SKINS = [
  { value: 'dark', label: '暗色背景' },
  { value: 'soft', label: '柔和护眼' },
  { value: 'paper', label: '暖纸复古' },
  { value: 'light', label: '亮色背景' },
  { value: 'pink', label: '奶油粉彩' },
  { value: 'moye', label: '墨夜' },
] as const

const ACCENTS = [
  { value: 'ink', label: '墨黑' },
  { value: 'teal', label: '青色' },
  { value: 'green', label: '护眼绿' },
  { value: 'purple', label: '紫色' },
  { value: 'orange', label: '橙色' },
  { value: 'pink', label: '亮粉色' },
] as const

const INTERFACE_SCALES = [90, 100, 110] as const

const CANVAS_BACKGROUNDS = [
  { value: 'dots', label: '点阵网格' },
  { value: 'lines', label: '十字方格' },
  { value: 'solid', label: '纯色背景' },
] as const

const NAV_PAGES = [
  {
    id: '画布功能',
    label: '画布功能',
    icon: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  },
  {
    id: '画布外观',
    label: '画布外观',
    icon: 'M3 3h18v18H3z M9 3v18 M15 3v18 M3 9h18 M3 15h18',
  },
  {
    id: '交互',
    label: '交互',
    icon: 'M4 3l16 8-7 2-2 7z',
  },
  {
    id: '提示音',
    label: '提示音',
    icon: 'M4 17h16l-2-4V9a6 6 0 0 0-12 0v4z M10 20q2 3 4 0',
  },
] as const

type SettingsPageId = (typeof NAV_PAGES)[number]['id']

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
  const [page, setPage] = useState<SettingsPageId>('画布功能')
  const [prefs, setPrefs] = useState<AppearancePreferences | null>(null)
  const [error, setError] = useState('')
  const persisted = useRef<AppearancePreferences | null>(null)
  const pending = useRef(Promise.resolve())
  const latestUpdate = useRef(0)
  const bodyRef = useRef<HTMLDivElement>(null)
  const navRefs = useRef<(HTMLButtonElement | null)[]>([])
  const lightDismiss = useDialogLightDismiss()
  const scheme = useSettings((s) => s.scheme)
  const soundEnabled = useSettings((s) => s.success || s.failure)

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
      return () => {
        cancelled = true
      }
    }
    void api
      .getAppPreferences()
      .then((loaded) => {
        if (cancelled) return
        persisted.current = loaded
        setPrefs(loaded)
        applyPreferencesToDom(loaded)
        pending.current = setInterfaceScale(loaded.interfaceScale).catch(() => {
          if (!cancelled) setError('窗口缩放没生效，请重选一次。')
        })
      })
      .catch(() => {
        if (!cancelled) {
          persisted.current = DEFAULT_APPEARANCE
          setPrefs(DEFAULT_APPEARANCE)
          applyPreferencesToDom(DEFAULT_APPEARANCE)
        }
      })
    return () => {
      cancelled = true
    }
  }, [])

  function selectPage(next: SettingsPageId) {
    setPage(next)
    if (bodyRef.current) bodyRef.current.scrollTop = 0
  }

  function handleNavKeyDown(event: KeyboardEvent<HTMLElement>, index: number) {
    let nextIndex = -1
    if (event.key === 'ArrowDown' || event.key === 'ArrowRight') {
      nextIndex = (index + 1) % NAV_PAGES.length
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') {
      nextIndex = (index - 1 + NAV_PAGES.length) % NAV_PAGES.length
    } else if (event.key === 'Home') {
      nextIndex = 0
    } else if (event.key === 'End') {
      nextIndex = NAV_PAGES.length - 1
    }
    if (nextIndex < 0) return
    event.preventDefault()
    selectPage(NAV_PAGES[nextIndex].id)
    navRefs.current[nextIndex]?.focus()
  }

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
        const message = `设置保存失败，请重试。${detail}`
        setError(message)
        if (!dialogRef.current?.open) useWorkbench.setState({ bannerError: message })
      }
      if (updateId === latestUpdate.current && persisted.current) {
        setPrefs(persisted.current)
        applyPreferencesToDom(persisted.current)
      }
    })
  }

  const activeMeta = NAV_PAGES.find((item) => item.id === page) ?? NAV_PAGES[0]
  const schemeBadge = scheme === '当前画布' ? '默认' : scheme

  return (
    <dialog
      ref={dialogRef}
      className="appearance-dialog"
      aria-labelledby="appearance-title"
      {...({ closedby: 'any' } as Record<string, string>)}
      onPointerDown={lightDismiss.onPointerDown}
      onPointerUp={lightDismiss.onPointerUp}
    >
      <div className="gs-shell">
        <aside className="gs-sidebar">
          <div className="gs-sidebar-top">
            <h1 id="appearance-title">全局设置</h1>
            <button
              type="button"
              className="appearance-close gs-mobile-close"
              aria-label="关闭全局设置"
              onClick={() => dialogRef.current?.close()}
            >
              <IconX size={16} />
            </button>
          </div>
          <nav aria-label="全局设置分类">
            {NAV_PAGES.map((item, index) => (
              <button
                key={item.id}
                ref={(node) => {
                  navRefs.current[index] = node
                }}
                type="button"
                className="gs-nav-item"
                aria-current={page === item.id ? 'page' : undefined}
                onClick={() => selectPage(item.id)}
                onKeyDown={(event) => handleNavKeyDown(event, index)}
              >
                <span className="gs-nav-icon" aria-hidden="true">
                  <svg
                    width="17"
                    height="17"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.75"
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  >
                    <path d={item.icon} />
                  </svg>
                </span>
                <span className="gs-nav-label">{item.label}</span>
                {item.id === '交互' && (
                  <span className="gs-nav-tag" aria-label={`当前交互方案：${schemeBadge}`}>
                    {schemeBadge}
                  </span>
                )}
                {item.id === '提示音' && soundEnabled && (
                  <span className="gs-nav-dot" aria-hidden="true" title="提示音已开启" />
                )}
              </button>
            ))}
          </nav>
        </aside>

        <section className="gs-main" aria-labelledby="gs-page-heading">
          <header className="gs-page-header">
            <h2 id="gs-page-heading">{activeMeta.label}</h2>
            <button
              type="button"
              className="appearance-close gs-desktop-close"
              aria-label="关闭全局设置"
              onClick={() => dialogRef.current?.close()}
            >
              <IconX size={16} />
            </button>
          </header>

          <div ref={bodyRef} className="appearance-body" key={page}>
            {error && (
              <p className="gs-inline-error" role="alert">
                {error}
              </p>
            )}
            {page === '提示音' && <SoundSettings />}
            {page === '交互' && <InteractionSettings />}
            {!prefs && !error && (page === '画布功能' || page === '画布外观') && (
              <p className="gs-loading" role="status">
                正在加载设置…
              </p>
            )}
            {prefs && page === '画布功能' && (
              <CanvasSettings
                notifications={!!prefs.taskNotifications}
                notify={() => update({ taskNotifications: !prefs.taskNotifications })}
                kind={prefs.notificationKind ?? 'all'}
                selectKind={(notificationKind) => update({ notificationKind })}
              />
            )}
            {prefs && page === '画布外观' && (
              <>
                <SettingsSection title="画布背景">
                  <SettingsRow title="背景样式" hint="切换画布底层网格或纯色背景。">
                    <SegmentedChoices
                      items={CANVAS_BACKGROUNDS.map((item) => item.label)}
                      current={
                        CANVAS_BACKGROUNDS.find((item) => item.value === prefs.canvasGridStyle)
                          ?.label ?? '点阵网格'
                      }
                      ariaLabel="背景样式"
                      onChoose={(label) => {
                        const matched = CANVAS_BACKGROUNDS.find((item) => item.label === label)
                        if (matched) update({ canvasGridStyle: matched.value })
                      }}
                    />
                  </SettingsRow>
                  <GridSettings dots={prefs.canvasGridStyle === 'dots'} />
                </SettingsSection>

                <SettingsSection title="主题颜色">
                  <div className="gs-block-row">
                    <div className="gs-row-copy">
                      <span className="gs-row-title">界面皮肤</span>
                      <p className="gs-row-hint">切换整体配色，选奶油粉彩时会自动配亮粉色。</p>
                    </div>
                    <div className="nx-appearance-skins" role="group" aria-label="界面皮肤">
                      {SKINS.map(({ value, label }) => (
                        <button
                          key={value}
                          type="button"
                          className="nx-appearance-skin"
                          data-skin={value}
                          aria-pressed={prefs.themeMode === value}
                          onClick={() =>
                            update(
                              value === 'pink'
                                ? { themeMode: value, accentColor: 'pink' }
                                : { themeMode: value },
                            )
                          }
                        >
                          <span className="appearance-preview" aria-hidden="true">
                            <i />
                          </span>
                          <span className="nx-appearance-skin-label">
                            <span>{label}</span>
                            {prefs.themeMode === value && <IconCheck size={14} />}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>

                  {prefs.themeMode === 'moye' ? (
                    <div className="gs-block-row" ref={mountMoye} />
                  ) : (
                    <SettingsRow title="界面主色" hint="按钮、开关和选中项的高亮颜色。">
                      <div className="appearance-accents" role="group" aria-label="界面主色">
                        {ACCENTS.map(({ value, label }) => {
                          const active = prefs.accentColor === value
                          return (
                            <button
                              key={value}
                              type="button"
                              data-accent={value}
                              className="appearance-swatch"
                              aria-label={label}
                              title={label}
                              aria-pressed={active}
                              onClick={() => update({ accentColor: value })}
                            >
                              {active && <IconCheck size={14} />}
                            </button>
                          )
                        })}
                      </div>
                    </SettingsRow>
                  )}
                </SettingsSection>

                <SettingsSection title="字体与缩放">
                  <div className="gs-block-row gs-field-grid">
                    <label className="nx-appearance-field">
                      <span className="gs-row-title">界面字体</span>
                      <select
                        value={prefs.uiFont}
                        onChange={(event) =>
                          update({ uiFont: event.target.value as AppearancePreferences['uiFont'] })
                        }
                      >
                        <option value="system">系统默认</option>
                        <option value="sans">清晰黑体</option>
                        <option value="rounded">柔和圆体</option>
                        <option value="serif">宋体</option>
                      </select>
                    </label>
                    <label className="nx-appearance-field">
                      <span className="gs-row-title">字体大小</span>
                      <select
                        value={resolveFontBase(prefs.uiScale)}
                        onChange={(event) => update({ uiScale: Number(event.target.value) })}
                      >
                        <option value={14}>较小（14px）</option>
                        <option value={16}>标准（16px）</option>
                        <option value={18}>较大（18px）</option>
                        <option value={20}>超大（20px）</option>
                      </select>
                    </label>
                  </div>

                  <SettingsRow
                    title="窗口缩放"
                    hint={`整体放大或缩小软件界面（当前 ${prefs.interfaceScale}%）。`}
                  >
                    <SegmentedChoices
                      items={INTERFACE_SCALES.map((s) => `${s}%`)}
                      current={`${prefs.interfaceScale}%`}
                      ariaLabel="窗口缩放"
                      onChoose={(label) => {
                        const parsed = Number.parseInt(label, 10)
                        if (Number.isFinite(parsed)) update({ interfaceScale: parsed })
                      }}
                    />
                  </SettingsRow>
                </SettingsSection>
              </>
            )}
          </div>
        </section>
      </div>
    </dialog>
  )
}
