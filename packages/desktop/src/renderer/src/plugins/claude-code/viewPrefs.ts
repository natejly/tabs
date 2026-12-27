/** A diff or file toolbar keeps its own choice in this browser; changing the matching setting drops it, so the setting takes effect. */
export const VIEW_PREF_KEYS: Record<string, string> = {
  diffLayout: 'boathouse.diff.layout', diffWrap: 'boathouse.diff.wrap', diffIgnoreWs: 'boathouse.diff.ignoreWs', diffContext: 'boathouse.diff.context',
  diffColorblind: 'boathouse.diff.colorblind', diffHideTests: 'boathouse.diff.hideTests', fileWrap: 'fv.wrap',
}
const CHANGED = 'boathouse:view-setting'
export interface ViewSetting { setting: string; key: string; value: unknown }

export function viewSettingChanged(setting: string, value: unknown): void {
  const key = VIEW_PREF_KEYS[setting]
  if (!key) return
  try { localStorage.removeItem(key) } catch { /* nothing remembered */ }
  window.dispatchEvent(new CustomEvent<ViewSetting>(CHANGED, { detail: { setting, key, value } }))
}

/** For a view already open while the setting changes. */
export function onViewSetting(fn: (s: ViewSetting) => void): () => void {
  const l = (e: Event) => fn((e as CustomEvent<ViewSetting>).detail)
  window.addEventListener(CHANGED, l)
  return () => window.removeEventListener(CHANGED, l)
}
