import type { AppearancePreferences } from '../types'
import { createMoye } from './index.mjs'

const storageKey = 'xm_moye_palette'
let theme: ReturnType<typeof createMoye> | undefined
let loadError = ''

function getTheme() {
  if (!theme) {
    try {
      const raw = localStorage.getItem(storageKey)
      theme = createMoye({
        initial: raw === null ? undefined : JSON.parse(raw),
        save: (state: unknown) => localStorage.setItem(storageKey, JSON.stringify(state)),
      })
    } catch {
      loadError = '墨夜配色读取失败，暂用默认配色。已保留原数据，暂停保存。'
      theme = createMoye({ save: () => false })
    }
  }
  return theme
}

// Keep the native dark selectors and embedded editors on their supported base theme.
export function applySkin(skin: AppearancePreferences['themeMode']) {
  const root = document.documentElement
  const base = skin === 'moye' ? 'dark' : skin
  root.dataset.theme = base
  if (root.dataset.skin !== skin) root.dataset.skin = skin
  if (skin === 'moye') getTheme()
  return base
}

export function mountMoye(host: HTMLDivElement | null) {
  if (!host) return
  const appearance = getTheme()
  if (loadError) {
    host.textContent = loadError
    return
  }
  const detach = appearance.mount(host)
  return () => { detach() }
}
