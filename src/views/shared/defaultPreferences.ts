import type { AppPreferences } from '../../types'

export const DEFAULT_PREFS: AppPreferences = {
  outputDir: '',
  autoIndexOutputs: true,
  comfyServerUrl: 'http://127.0.0.1:8188',
  comfyInstallDir: '',
  comfyTimeoutSecs: 180,
  themeMode: 'light',
  uiFont: 'system',
  uiScale: 16,
  interfaceScale: 100,
  accentColor: 'teal',
  canvasGridStyle: 'dots',
}
