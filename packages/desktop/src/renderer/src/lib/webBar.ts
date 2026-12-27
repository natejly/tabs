import { useSyncExternalStore, type ReactNode } from 'react'
import type { MenuEntry } from '../ui'
import { emit } from './bus'
import { chordText } from './shortcuts'
import { t } from '../../../shared/i18n'

/** What a page tab shows in the one-row toolbar (the top rail): its address, loading state and actions. The page (WebTab) publishes it while mounted; the rail reads the front tab's. */
export interface WebBar {
  url: string
  title: string
  loading: boolean
  /** Whether the page can go back and forward (a pinned tile's menu greys out what cannot run). */
  nav: { back: boolean; fwd: boolean }
  /** An HTML file shown as a page: it has no address to open elsewhere and no sign-ins, and View source swaps the page for the file's text. */
  file?: { name: string; source(): void }
  /** Saved Chrome logins that match this page, and sign-in shares for this site, for the ⋯ menu. */
  /** The device toolbar is open, and the tab's colour scheme override. */
  device: boolean
  appearance: 'system' | 'light' | 'dark'
  /** The tab is being recorded to a video file. */
  recording: boolean
  /** The page's zoom in percent (100 = actual size). */
  zoom: number
  /** The coding session (its title) the toolbar's pick, markup and screenshots go to: set while one is open in this Bot's tabs. */
  code?: string
  saved: { id: string; label: string; host: string }[]
  shared: { id: string; label: string }[]
  act: {
    back(): void; forward(): void; reload(): void; stop(): void; find(): void
    copyLink(): void; openInChrome(): void; inspect(): void; print(): void; hardReload(): void; clearCookies(): void; clearCache(): void; viewSource(): void; savePage(): void; savePdf(): void; settings(): void; importLogins(): void
    fill(id: string): void; stopSharing(id: string): void
    /** The toolbar Bot chip's two actions; in Full the rail's Bot chip carries them in its menu. */
    ask(): void; hand(): void
    zoom(op: 'in' | 'out' | 'reset'): void
    pickBot(): void
    toggleDevice(): void; capture(): void; record(): void; setAppearance(m: 'system' | 'light' | 'dark'): void
  }
}
const bars = new Map<string, WebBar>()
const subs = new Set<() => void>()
export function setWebBar(tabId: string, bar: WebBar | null): void {
  if (bar) bars.set(tabId, bar); else bars.delete(tabId)
  subs.forEach((f) => f())
}
/** The page's published toolbar actions, outside React (a pinned tile's Reload). */
export const webBarOf = (tabId: string): WebBar | undefined => bars.get(tabId)
export const useWebBar = (tabId: string | null | undefined): WebBar | undefined =>
  useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), () => (tabId ? bars.get(tabId) : undefined))

const MAC = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform)
const key = (id: string): { shortcut?: string } => { const k = chordText(id, MAC); return k ? { shortcut: k } : {} }
/**
 * The ⋯ menu at the end of the toolbar row, in Chrome's order: windows, then your things (passwords, history, downloads, bookmarks), zoom, this page (print, find, save, more tools), Settings.
 * No `bar`: the New tab, which has no page, so only the parts that need none. `zoomRow` draws the zoom line (components/ZoomRow.tsx).
 */
export const webMoreItems = (bar: WebBar | null, zoomRow?: ReactNode): MenuEntry[] => {
  const page = bar && !bar.file ? bar : null // a web page (not a file shown as one)
  const off = !bar?.url
  return [
    { label: t('New tab'), icon: 'plus', ...key('thread'), onSelect: () => emit('new-tab') },
    { label: t('New window'), icon: 'panel', ...key('newwindow'), onSelect: () => emit('new-window', { private: false }) },
    { label: t('New private window'), icon: 'eyeoff', ...key('privatewindow'), onSelect: () => emit('new-window', { private: true }) },
    'sep',
    ...(page ? [{ label: t('Passwords and sign-ins'), icon: 'key', sub: [
      ...page.saved.map((l): MenuEntry => ({ label: t('Fill {name} · {host}', { name: l.label, host: l.host }), icon: 'key', onSelect: () => page.act.fill(l.id) })),
      { label: t('Import sign-ins…'), icon: 'arrowIn', onSelect: page.act.importLogins },
      ...page.shared.map((g): MenuEntry => ({ label: t('Stop sharing: {name}', { name: g.label }), icon: 'ban', onSelect: () => page.act.stopSharing(g.id) })),
    ] } as MenuEntry] : []),
    { label: t('History'), icon: 'clock', ...key('history'), onSelect: () => emit('open-history') },
    { label: t('Downloads'), icon: 'download', ...key('downloads'), onSelect: () => emit('open-downloads') },
    { label: t('Bookmarks'), icon: 'star', onSelect: () => emit('bookmarks', { act: 'manager' }) },
    'sep',
    ...(page && zoomRow ? [{ label: t('Zoom'), node: zoomRow } as MenuEntry, 'sep' as const] : []),
    ...(page ? [
      { label: t('Print…'), icon: 'file', disabled: off, onSelect: page.act.print },
      { label: t('Find in page'), icon: 'search', ...key('find'), onSelect: page.act.find },
      { label: t('Open in Chrome'), icon: 'globe', disabled: off, onSelect: page.act.openInChrome },
      { label: t('Save and share'), icon: 'share', sub: [
        { label: t('Copy link'), icon: 'copy', disabled: off, onSelect: page.act.copyLink },
        { label: t('Save page as…'), icon: 'download', disabled: off, onSelect: page.act.savePage },
        { label: t('Save as PDF…'), icon: 'file', disabled: off, onSelect: page.act.savePdf },
        { label: t('Capture screenshot'), icon: 'image', desc: t('Shift-click to record the tab instead'), disabled: off, onSelect: page.act.capture },
        { label: page.recording ? t('Stop recording') : t('Record screen'), icon: 'image', disabled: off && !page.recording, onSelect: page.act.record },
      ] },
      { label: t('More tools'), icon: 'tool', sub: [
        ...(page.code ? [{ label: t('Point at an element for the Bot'), icon: 'pick', disabled: off, onSelect: page.act.pickBot } as MenuEntry] : []),
        { label: t('Device toolbar'), icon: 'laptop', checked: page.device, onSelect: page.act.toggleDevice },
        { label: t('Appearance'), icon: 'canvas', sub: ([['system', t('System')], ['light', t('Light')], ['dark', t('Dark')]] as const).map(([m, label]): MenuEntry => ({ label, checked: page.appearance === m, onSelect: () => page.act.setAppearance(m) })) },
        'sep',
        { label: t('Hard reload'), icon: 'routines', ...key('hardreload'), disabled: off, onSelect: page.act.hardReload },
        { label: t('Clear cache'), icon: 'x', onSelect: page.act.clearCache },
        { label: t('Clear cookies and site data'), icon: 'x', disabled: off, onSelect: page.act.clearCookies },
        'sep',
        { label: t('View page source'), icon: 'code', disabled: off, onSelect: page.act.viewSource },
        { label: t('Inspect'), icon: 'code', onSelect: page.act.inspect },
      ] },
      'sep',
    ] as MenuEntry[] : bar?.file ? [
      { label: t('Find in page'), icon: 'search', ...key('find'), onSelect: bar.act.find },
      { label: t('Copy file path'), icon: 'copy', disabled: off, onSelect: bar.act.copyLink },
      { label: t('View source'), icon: 'code', onSelect: bar.file.source },
      { label: t('Inspect'), icon: 'code', onSelect: bar.act.inspect },
      'sep',
    ] as MenuEntry[] : []),
    { label: t('Settings'), icon: 'settings', ...key('settings'), onSelect: bar ? bar.act.settings : () => emit('navigate', 'settings:browser') },
  ]
}
