import { useSyncExternalStore } from 'react'
import type { MenuEntry } from '../ui'
import { emit } from './bus'

/** What a page tab shows in the one-row toolbar (the top rail): its address, loading state and actions. The page (WebTab) publishes it while mounted; the rail reads the front tab's. */
export interface WebBar {
  url: string
  title: string
  loading: boolean
  /** Whether the page can go back and forward (a pinned tile's menu and the ⋯ menu grey out what cannot run). */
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
  /** The coding session (its title) a pick, markup or screenshot can go to: set while one is open in this Bot's tabs. */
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
    pickCode(): void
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

const MOD = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform) ? '⌘' : 'Ctrl+'
/** The page's ⋯ menu, shown at the end of the toolbar row. */
export const webMoreItems = (bar: WebBar): MenuEntry[] => [
  { label: 'Back', icon: 'chevronLeft', shortcut: `${MOD}[`, disabled: !bar.nav.back, onSelect: bar.act.back },
  { label: 'Forward', icon: 'chevron', shortcut: `${MOD}]`, disabled: !bar.nav.fwd, onSelect: bar.act.forward },
  'sep',
  { label: 'Find in page', icon: 'search', shortcut: `${MOD}F`, onSelect: bar.act.find },
  { label: bar.loading ? 'Stop loading' : 'Reload', icon: 'routines', shortcut: `${MOD}R`, disabled: !bar.url, onSelect: bar.loading ? bar.act.stop : bar.act.reload },
  ...(bar.file ? [] : [{ label: 'Open in Chrome', icon: 'globe', disabled: !bar.url, onSelect: bar.act.openInChrome } as MenuEntry]),
  { label: bar.file ? 'Copy file path' : 'Copy link', icon: 'copy', disabled: !bar.url, onSelect: bar.act.copyLink },
  ...(bar.file ? [{ label: 'View source', icon: 'code', onSelect: bar.file.source } as MenuEntry] : []),
  ...(bar.file ? [] : [{ label: 'Print…', icon: 'file', disabled: !bar.url, onSelect: bar.act.print } as MenuEntry, { label: 'Hard reload', icon: 'routines', shortcut: `${MOD}⇧R`, disabled: !bar.url, onSelect: bar.act.hardReload } as MenuEntry, { label: 'Clear cookies and site data', icon: 'x', disabled: !bar.url, onSelect: bar.act.clearCookies } as MenuEntry, { label: 'Clear cache', icon: 'x', onSelect: bar.act.clearCache } as MenuEntry, { label: 'View page source', icon: 'code', disabled: !bar.url, onSelect: bar.act.viewSource } as MenuEntry]),
  ...(bar.file ? [] : [
    { label: 'Capture screenshot', icon: 'image', desc: 'Shift-click to record the tab instead', disabled: !bar.url, onSelect: bar.act.capture } as MenuEntry,
    ...(bar.code ? [{ label: `Point at an element for ${bar.code}`, icon: 'pick', disabled: !bar.url, onSelect: bar.act.pickCode } as MenuEntry] : []),
    { label: bar.recording ? 'Stop recording' : 'Record screen', icon: 'image', disabled: !bar.url && !bar.recording, onSelect: bar.act.record } as MenuEntry,
    { label: 'Device toolbar', icon: 'laptop', checked: bar.device, onSelect: bar.act.toggleDevice } as MenuEntry,
    { label: 'Appearance', icon: 'canvas', sub: (['system', 'light', 'dark'] as const).map((m): MenuEntry => ({ label: m[0]!.toUpperCase() + m.slice(1), checked: bar.appearance === m, onSelect: () => bar.act.setAppearance(m) })) } as MenuEntry,
  ]),
  ...(bar.file ? [] : [{ label: `Zoom in (${bar.zoom}%)`, icon: 'plus', shortcut: `${MOD}+`, onSelect: () => bar.act.zoom('in') } as MenuEntry, { label: 'Zoom out', icon: 'minus', shortcut: `${MOD}-`, onSelect: () => bar.act.zoom('out') } as MenuEntry, { label: 'Actual size', icon: 'search', shortcut: `${MOD}0`, onSelect: () => bar.act.zoom('reset') } as MenuEntry]),
  ...(bar.file ? [] : [{ label: 'Save page as…', icon: 'download', disabled: !bar.url, onSelect: bar.act.savePage } as MenuEntry, { label: 'Save as PDF…', icon: 'file', disabled: !bar.url, onSelect: bar.act.savePdf } as MenuEntry]),
  { label: 'Inspect', icon: 'code', onSelect: bar.act.inspect },
  'sep',
  { label: 'New window', icon: 'plus', shortcut: `${MOD}⌥N`, onSelect: () => emit('new-window', { private: false }) },
  { label: 'New private window', icon: 'plus', shortcut: `${MOD}⌥⇧N`, onSelect: () => emit('new-window', { private: true }) },
  { label: 'Bookmarks', icon: 'pin', onSelect: () => emit('bookmarks', { act: 'manager' }) },
  { label: 'History', icon: 'clock', shortcut: `${MOD}Y`, onSelect: () => emit('open-history') },
  { label: 'Downloads', icon: 'download', shortcut: `${MOD}⇧J`, onSelect: () => emit('open-downloads') },
  { label: 'Settings', icon: 'settings', shortcut: `${MOD},`, onSelect: bar.act.settings },
  'sep',
  ...(bar.file ? [] : [{ label: 'Import sign-ins…', icon: 'key', onSelect: bar.act.importLogins } as MenuEntry]),
  ...(bar.saved.length ? ['sep' as const, ...bar.saved.map((l): MenuEntry => ({ label: `Fill ${l.label} · ${l.host}`, icon: 'key', onSelect: () => bar.act.fill(l.id) }))] : []),
  ...(bar.shared.length ? ['sep' as const, ...bar.shared.map((g): MenuEntry => ({ label: `Stop sharing: ${g.label}`, onSelect: () => bar.act.stopSharing(g.id) }))] : []),
]
