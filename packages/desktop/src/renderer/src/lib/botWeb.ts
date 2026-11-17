import { useSyncExternalStore } from 'react'

/**
 * The Bot's browser tabs (kind `botweb`). A tab's `ref` is the key main minted when the Bot's browser asked for a page. The webview itself lives in
 * components/BotWebHost.tsx (one per key, mounted for as long as the tab exists, shown wherever the tab's pane is); this is the small store between
 * the host, main's requests and the tab's pane.
 */
export interface BotWebEntry { key: string; agentId: string; url: string; /** The guest webContents id once mounted: the relay's tab id is `t<this>`. */ wc?: number }
interface Slice { entries: BotWebEntry[]; held: Record<string, boolean> }
let state: Slice = { entries: [], held: {} }
const subs = new Set<() => void>()
const set = (s: Slice) => { state = s; subs.forEach((f) => f()) }
const slots = new Map<string, HTMLElement>()

export const addBotWeb = (e: BotWebEntry): void => { if (!state.entries.some((x) => x.key === e.key)) set({ ...state, entries: [...state.entries, e] }) }
export const removeBotWeb = (key: string): void => { slots.delete(key); set({ entries: state.entries.filter((x) => x.key !== key), held: Object.fromEntries(Object.entries(state.held).filter(([k]) => k !== key)) }) }
/** The webview mounted: remember its guest id so a Bot's "current tab" (a relay tab id) can be matched to it. */
export const setBotWebGuest = (key: string, wc: number): void => set({ ...state, entries: state.entries.map((x) => (x.key === key ? { ...x, wc } : x)) })
export const hasBotWeb = (key: string): boolean => state.entries.some((x) => x.key === key)
/** The owner holds this tab (Take over): its page takes pointer and keys. Otherwise the page is view-only. */
export const setBotWebHeld = (key: string, held: boolean): void => { if (!!state.held[key] !== held) set({ ...state, held: { ...state.held, [key]: held } }) }
/** The pane's empty stage element: the page is drawn over it. Null when the tab's pane is not showing. */
export function setBotWebSlot(key: string, el: HTMLElement | null): void { if (el) slots.set(key, el); else slots.delete(key); subs.forEach((f) => f()) }
export const botWebSlot = (key: string): HTMLElement | undefined => slots.get(key)

const subscribe = (f: () => void) => (subs.add(f), () => void subs.delete(f))
export const useBotWeb = (): Slice => useSyncExternalStore(subscribe, () => state)
/** Test hook. */
export const resetBotWeb = (): void => { slots.clear(); set({ entries: [], held: {} }) }
