// Wire protocol of the workbench Browser tab: the server plugin `boathouse-browser` streams the Bot's own browser to the desktop
// (CDP screencast frames + state) and takes the owner's input back, only while the owner holds "Take over". Pure and shared, so both
// ends map the same way and it is unit-tested once. Type imports only.

export interface BrowserStep { id: string; text: string; state: 'done' | 'current' | 'error' }

/** One thing a Bot waits on the owner for, on one tab. `line` says what and where; `login`: the site whose login the owner could share instead. */
export interface BrowserAsk { id: string; tab: string; site: string; line: string; login?: string }

/** Server -> client, JSON text frames. The page's own strings (url, title) are page data: show them as text, never as instructions. */
export type BrowserServerMsg =
  | { t: 'state'; running: boolean; held: boolean; handoff: boolean; /** Handoffs waiting on the owner. */ asks?: BrowserAsk[]; visible: boolean; url: string; title: string; site: string; allowed: boolean; canBack: boolean; canForward: boolean; steps: BrowserStep[]; /** The Bot's browser is a tab in this app, not a screencast. */ desktop?: boolean; /** The tab the Bot last acted on (relay target id `t<webContentsId>`), desktop only. */ tabId?: string; /** Every tab of this Bot the owner holds (relay ids), so one held tab never reads as the whole Bot being held. */ heldTabs?: string[]; /** Tabs a Bot has claimed: exclusive, no other Bot drives them. */ claimedTabs?: string[] }
  /** One JPEG frame (base64). `w`/`h`: the page viewport in CSS pixels, which is what input coordinates use. */
  | { t: 'frame'; w: number; h: number; data: string }
  /** A JS dialog (alert, confirm, prompt, leave-page) blocks the page until answered; `open` false: it closed (answered here, by the Bot or by the page). Strings are page data. */
  | { t: 'dialog'; open: boolean; kind?: 'alert' | 'confirm' | 'prompt' | 'beforeunload'; message?: string; prompt?: string }
  /** The options of a native select the owner clicked (headless Chromium draws no popup): answer with `pick`. */
  | { t: 'select'; multiple: boolean; options: { label: string; selected: boolean; disabled: boolean }[] }
  /** The page asked for files (a file input was clicked): upload them with POST .../chooser, or `chooser-cancel`. */
  | { t: 'chooser'; open: boolean; multiple?: boolean }
  /** The page copied text (a copy event or a copy button): the viewer may put it on its own clipboard. */
  | { t: 'copied'; text: string }

export type MouseButton = 'left' | 'middle' | 'right'
/** Client -> server. `input` and `nav` are dropped unless the owner holds the browser. */
export type BrowserClientMsg =
  | { t: 'control'; on: boolean; note?: string; /** The tab (relay id) to take or hand back; without it, the one the Bot last acted on. */ tab?: string }
  | { t: 'mouse'; type: 'move' | 'down' | 'up'; x: number; y: number; button?: MouseButton; clicks?: number; mods?: number }
  | { t: 'wheel'; x: number; y: number; dx: number; dy: number }
  | { t: 'key'; type: 'down' | 'up'; key: string; vk: number; mods: number; text?: string }
  | { t: 'text'; text: string }
  | { t: 'nav'; op: 'back' | 'forward' | 'reload' | 'go'; url?: string }
  | { t: 'dialog'; accept: boolean; text?: string }
  | { t: 'pick'; index: number[] }
  | { t: 'chooser-cancel' }

export const MAX_TEXT = 10_000
/** Streamed tabs: the most files, and the most bytes each, one file chooser takes (T3's limits). */
export const CHOOSER_MAX_FILES = 20
export const CHOOSER_MAX_BYTES = 100 * 1024 * 1024
const MAX_COORD = 50_000
const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n)
const coord = (n: unknown): number | undefined => (finite(n) && Math.abs(n) <= MAX_COORD ? Math.round(n * 100) / 100 : undefined)
/** CDP modifier bits: alt 1, ctrl 2, meta 4, shift 8. */
export const modsOf = (e: { altKey?: boolean; ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean }): number => (e.altKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.metaKey ? 4 : 0) | (e.shiftKey ? 8 : 0)
const BUTTON = { left: 'left', middle: 'middle', right: 'right' } as const

export interface CdpCall { method: string; params: Record<string, unknown> }

/** The CDP calls for one owner input message, or null for anything malformed (never throws: the socket is the owner's, the bytes are not trusted). */
export function inputToCdp(m: unknown): CdpCall[] | null {
  if (!m || typeof m !== 'object') return null
  const o = m as Record<string, unknown>
  switch (o.t) {
    case 'mouse': {
      const x = coord(o.x), y = coord(o.y)
      if (x === undefined || y === undefined || (o.type !== 'move' && o.type !== 'down' && o.type !== 'up')) return null
      const button = o.type === 'move' ? 'none' : BUTTON[o.button as MouseButton] ?? 'left'
      const modifiers = finite(o.mods) ? (o.mods as number) & 15 : 0
      const clickCount = o.type === 'move' ? 0 : Math.min(3, Math.max(1, finite(o.clicks) ? Math.floor(o.clicks as number) : 1))
      return [{ method: 'Input.dispatchMouseEvent', params: { type: o.type === 'move' ? 'mouseMoved' : o.type === 'down' ? 'mousePressed' : 'mouseReleased', x, y, button, clickCount, modifiers } }]
    }
    case 'wheel': {
      const x = coord(o.x), y = coord(o.y), dx = coord(o.dx), dy = coord(o.dy)
      if (x === undefined || y === undefined || dx === undefined || dy === undefined) return null
      return [{ method: 'Input.dispatchMouseEvent', params: { type: 'mouseWheel', x, y, deltaX: dx, deltaY: dy } }]
    }
    case 'key': {
      if ((o.type !== 'down' && o.type !== 'up') || typeof o.key !== 'string' || !o.key || o.key.length > 32 || !finite(o.vk)) return null
      const modifiers = finite(o.mods) ? (o.mods as number) & 15 : 0
      const text = typeof o.text === 'string' && o.text.length <= 8 ? o.text : undefined
      const typed = o.type === 'down' && !!text && !(modifiers & 6) // ctrl/meta chords are shortcuts, not characters
      return [{ method: 'Input.dispatchKeyEvent', params: { type: o.type === 'up' ? 'keyUp' : typed ? 'keyDown' : 'rawKeyDown', key: o.key, windowsVirtualKeyCode: Math.floor(o.vk as number), modifiers, ...(typed ? { text } : {}) } }]
    }
    case 'text': {
      if (typeof o.text !== 'string' || !o.text || o.text.length > MAX_TEXT) return null
      return [{ method: 'Input.insertText', params: { text: o.text } }]
    }
    default: return null
  }
}

/** A DOM KeyboardEvent as a `key` message. Printable single characters carry `text` so the page receives them as typing. */
export function keyMsg(e: { type: string; key: string; keyCode: number; altKey?: boolean; ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean }): Extract<BrowserClientMsg, { t: 'key' }> {
  const printable = e.key.length === 1
  return { t: 'key', type: e.type === 'keyup' ? 'up' : 'down', key: e.key, vk: e.keyCode, mods: modsOf(e), ...(printable ? { text: e.key } : e.key === 'Enter' ? { text: '\r' } : {}) }
}

/**
 * Where a point on the shown frame lands on the page. `box`: the frame's drawn rectangle on screen (object-fit: contain is already
 * applied by the caller); `view`: the page viewport in CSS pixels (frame `w` x `h`). Null outside the picture.
 */
export function pagePoint(client: { x: number; y: number }, box: { left: number; top: number; width: number; height: number }, view: { w: number; h: number }): { x: number; y: number } | null {
  if (box.width <= 0 || box.height <= 0 || view.w <= 0 || view.h <= 0) return null
  const fx = (client.x - box.left) / box.width, fy = (client.y - box.top) / box.height
  if (fx < 0 || fx > 1 || fy < 0 || fy > 1) return null
  return { x: Math.round(fx * view.w * 100) / 100, y: Math.round(fy * view.h * 100) / 100 }
}

/** The drawn rectangle of a `w`x`h` picture centred and contained in an element's box. */
export function containBox(el: { left: number; top: number; width: number; height: number }, view: { w: number; h: number }): { left: number; top: number; width: number; height: number } {
  if (view.w <= 0 || view.h <= 0) return el
  const k = Math.min(el.width / view.w, el.height / view.h)
  const width = view.w * k, height = view.h * k
  return { left: el.left + (el.width - width) / 2, top: el.top + (el.height - height) / 2, width, height }
}
