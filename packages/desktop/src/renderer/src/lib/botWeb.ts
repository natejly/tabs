import { useSyncExternalStore } from 'react'

/**
 * The Bot's browser tabs (kind `botweb`). A tab's `ref` is the key main minted when the Bot's browser asked for a page. The webview itself lives in
 * components/BotWebHost.tsx (one per key, mounted for as long as the tab exists, shown wherever the tab's pane is); this is the small store between
 * the host, main's requests and the tab's pane.
 */
export interface BotWebEntry { key: string; agentId: string; url: string; /** The guest webContents id once mounted: the relay's tab id is `t<this>`. */ wc?: number }
/** Where a page is, read from its own webview (the Bot's feed only knows the tab the Bot last acted on). */
export interface BotWebPage { url: string; title: string; canBack: boolean; canForward: boolean }
/** The Bot just clicked or typed here: the element's box in page pixels, drawn as a ring for a moment. `n` makes a repeat on the same box a new act. */
export interface BotWebAct { kind: 'click' | 'type'; /** Generic label from main ("Clicking", "Typing"). */ caption: string; rect: { x: number; y: number; w: number; h: number }; at: number; n: number }
/** Where on the page (in page-box pixels) a click landed while the Bot drives: the Take over prompt anchors there. */
export interface BotWebPrompt { x: number; y: number }
interface Slice { /** The relay socket is down: no cursor, edge or Driving mark until the next act. */ down: boolean; entries: BotWebEntry[]; held: Record<string, boolean>; pages: Record<string, BotWebPage>; acts: Record<string, BotWebAct>; hover: Record<string, boolean>; prompt: Record<string, BotWebPrompt> }
let state: Slice = { down: false, entries: [], held: {}, pages: {}, acts: {}, hover: {}, prompt: {} }
const subs = new Set<() => void>()
const set = (s: Slice) => { state = s; subs.forEach((f) => f()) }
const slots = new Map<string, HTMLElement>()

export const addBotWeb = (e: BotWebEntry): void => { if (!state.entries.some((x) => x.key === e.key)) set({ ...state, entries: [...state.entries, e] }) }
const without = <T,>(m: Record<string, T>, key: string): Record<string, T> => Object.fromEntries(Object.entries(m).filter(([k]) => k !== key))
export const removeBotWeb = (key: string): void => { slots.delete(key); claims.delete(key); heldBy.delete(key); ctls.delete(key); set({ ...state, entries: state.entries.filter((x) => x.key !== key), held: without(state.held, key), pages: without(state.pages, key), acts: without(state.acts, key), hover: without(state.hover, key), prompt: without(state.prompt, key) }) }
export function setBotWebPage(key: string, p: BotWebPage): void { const o = state.pages[key]; if (!o || o.url !== p.url || o.title !== p.title || o.canBack !== p.canBack || o.canForward !== p.canForward) set({ ...state, pages: { ...state.pages, [key]: p } }) }
export function setBotWebAct(key: string, a: Pick<BotWebAct, 'kind' | 'caption' | 'rect'>): void { set({ ...state, down: false, acts: { ...state.acts, [key]: { ...a, at: Date.now(), n: (state.acts[key]?.n ?? 0) + 1 } } }) }
/** A click or key on a page the Bot drives opens the Take over prompt at `p`; `null` closes it. */
export function setBotWebPrompt(key: string, p: BotWebPrompt | null): void { if (p || state.prompt[key]) set({ ...state, prompt: p ? { ...state.prompt, [key]: p } : without(state.prompt, key) }) }
/** The relay closed: drop every act (cursor, ring, caption) and mark presence down. */
export const clearBotWebPresence = (): void => set({ ...state, down: true, acts: {}, prompt: {} })
/** The pointer is over the page's (view-only) stage: the "You're watching" hint shows. */
export function setBotWebHover(key: string, on: boolean): void { if (!!state.hover[key] !== on) set({ ...state, hover: { ...state.hover, [key]: on } }) }
/** The webview's own back, forward and reload, for the owner while holding the page (the address stays read only). */
export interface BotWebCtl { back(): void; forward(): void; reload(): void; /** A still of the page (data URL), taken from this webview, so always the Bot's own session. Rejects while the webview is not attached. */ capture(): Promise<string> }
const ctls = new Map<string, BotWebCtl>()
export const registerBotWebCtl = (key: string, c: BotWebCtl): (() => void) => { ctls.set(key, c); return () => { if (ctls.get(key) === c) ctls.delete(key) } }
export const botWebCtl = (key: string): BotWebCtl | undefined => ctls.get(key)
/** The layer the webviews are drawn in: popovers over a page render here too (the page is above the rest of the window). */
let layerEl: HTMLElement | null = null
export const setBotWebLayer = (el: HTMLElement | null): void => { layerEl = el; subs.forEach((f) => f()) }
export const botWebLayer = (): HTMLElement | null => layerEl
/**
 * `r` (a viewport rect, as getBoundingClientRect gives) in the layer's own CSS pixels. Compact text size sets CSS `zoom` on <html>: rects come back in viewport pixels,
 * but left/top/width/height written inside the zoomed root are scaled again, so a page placed from raw rects drew at 0.93 size and offset. The layer's rendered size over its layout size is that zoom.
 */
export function inLayer(r: DOMRect, layer: HTMLElement): { left: number; top: number; width: number; height: number } {
  const l = layer.getBoundingClientRect(), k = layer.offsetWidth > 0 ? l.width / layer.offsetWidth : 1
  return { left: Math.round((r.left - l.left) / k), top: Math.round((r.top - l.top) / k), width: Math.round(r.width / k), height: Math.round(r.height / k) }
}
/** The webview mounted: remember its guest id so a Bot's "current tab" (a relay tab id) can be matched to it. */
export const setBotWebGuest = (key: string, wc: number): void => set({ ...state, entries: state.entries.map((x) => (x.key === key ? { ...x, wc } : x)) })
/** The key of the page this Bot's relay tab id (`t<webContentsId>`) belongs to. */
export const botWebKeyOfTab = (agentId: string, tabId: string | undefined): string | undefined => state.entries.find((x) => x.agentId === agentId && x.wc !== undefined && `t${x.wc}` === tabId)?.key
export const botWebEntry = (key: string): BotWebEntry | undefined => state.entries.find((x) => x.key === key)
export const botWebHeld = (key: string): boolean => !!state.held[key]
export const hasBotWeb = (key: string): boolean => state.entries.some((x) => x.key === key)
/** The owner holds this tab (Take over): its page takes pointer and keys. Otherwise the page is view-only. */
const heldBy = new Map<string, Map<string, true>>()
/** `who`: the view saying so. A page can be shown by two views while one replaces the other; the page is held while any mounted view says so, and a view that unmounts clears only its own say. */
export const setBotWebHeld = (key: string, held: boolean, who = ''): void => {
  const m = heldBy.get(key) ?? new Map<string, true>()
  if (held) m.set(who, true); else m.delete(who)
  heldBy.set(key, m)
  const any = m.size > 0
  if (!!state.held[key] !== any) set({ ...state, held: { ...state.held, [key]: any } })
}
/**
 * A page's stage claims its slot, and only its own claim is ever released: two views of one page can be mounted at once (a Take over reveals the page's own tab while
 * the Bot's followed view is still up), and the one that unmounts must not take the slot from the one that stays. The latest claim shows; releasing hands the slot to the one before.
 */
const claims = new Map<string, HTMLElement[]>()
export function claimBotWebSlot(key: string, el: HTMLElement): () => void {
  claims.set(key, [...(claims.get(key) ?? []), el]); slots.set(key, el); subs.forEach((f) => f())
  return () => {
    const rest = (claims.get(key) ?? []).filter((x) => x !== el)
    if (rest.length) { claims.set(key, rest); slots.set(key, rest[rest.length - 1]!) } else { claims.delete(key); if (slots.get(key) === el) slots.delete(key) }
    subs.forEach((f) => f())
  }
}
/** The slot to draw over: the newest claim that is on show; a claimant parked in a kept (hidden) item never takes the page from a visible one. */
export const botWebSlot = (key: string): HTMLElement | undefined => {
  const all = claims.get(key) ?? []
  for (let i = all.length - 1; i >= 0; i--) if (!all[i]!.closest('.kept, .stage.off')) return all[i]
  return slots.get(key)
}

const subscribe = (f: () => void) => (subs.add(f), () => void subs.delete(f))
export const useBotWeb = (): Slice => useSyncExternalStore(subscribe, () => state)
/** Test hook. */
export const botWebSnapshot = (): Slice => state
export const resetBotWeb = (): void => { slots.clear(); ctls.clear(); set({ down: false, entries: [], held: {}, pages: {}, acts: {}, hover: {}, prompt: {} }) }
