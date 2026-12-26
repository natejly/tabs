import { useMemo, useSyncExternalStore } from 'react'
import { scopedThemeId } from '@boathouse/protocol'
import { useApp } from '../../context'
import { scopedTheme } from '../../lib/appearance'
import './codetab.css'

const watch = (cb: () => void): (() => void) => { const o = new MutationObserver(cb); o.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] }); return () => o.disconnect() }
const base = (): 'light' | 'dark' => (document.documentElement.dataset.theme === 'light' ? 'light' : 'dark')

/** The attributes that paint a coding surface (the Coding page, a session, its views) in the coding theme. A theme pair flips with the app, also when the OS flips it. */
export function useCodeTheme(): ReturnType<typeof scopedTheme> {
  const { settings } = useApp()
  const b = useSyncExternalStore(watch, base)
  return useMemo(() => scopedTheme(settings.codeTheme ? scopedThemeId(settings.codeTheme, b) : '', settings), [settings, b])
}
