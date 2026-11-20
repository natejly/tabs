import { clampHalf, clampRatio, HALF_DEFAULT, RATIO_DEFAULT } from './stage'

/**
 * One window layout per Bot (or crew), so switching Bots in the rail and reopening the app bring each one's layout back. Pure record logic;
 * the wiring is in components/Stage.tsx. Open tabs, the active tab and the split already stay per owner (lib/browserTabs.ts, items' botId).
 * A Bot with no record keeps the layout on screen (what every Bot shared before this existed).
 */
export interface BotLayout {
  /** The Stage (⌘I) is out. */
  shown: boolean
  /** Full view; while hidden, what ⌘I brings back. */
  full: boolean
  /** The Stage's share of the window beside the chat, and the first pane's share of a split. */
  ratio: number
  half: number
  /** Full view's chat: open (window or sidebar), and docked as the right sidebar. */
  drawer: boolean
  expanded: boolean
  /** The docked sidebar's width (null: the default). */
  side: number | null
}
export const LAYOUT_KEY = 'boathouse.botLayouts'
const MAX = 200
const bool = (v: unknown, d: boolean): boolean => (typeof v === 'boolean' ? v : d)
const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/** One stored entry, or null when it is not a layout. Missing or bad fields fall back to the defaults; numbers are clamped. */
export function readLayout(v: unknown): BotLayout | null {
  if (!v || typeof v !== 'object') return null
  const o = v as Record<string, unknown>
  if (typeof o.shown !== 'boolean') return null
  return { shown: o.shown, full: bool(o.full, false), ratio: fin(o.ratio) ? clampRatio(o.ratio) : RATIO_DEFAULT, half: fin(o.half) ? clampHalf(o.half) : HALF_DEFAULT,
    drawer: bool(o.drawer, false), expanded: bool(o.expanded, false), side: fin(o.side) && o.side > 0 ? o.side : null }
}

/** The stored map. Anything but the current version, or with a bad entry, is ignored (that entry or the whole record). */
export function parseLayouts(raw: string | null): Record<string, BotLayout> {
  try {
    const o = JSON.parse(raw ?? '') as { v?: unknown; bots?: unknown }
    if (o?.v !== 1 || !o.bots || typeof o.bots !== 'object') return {}
    const out: Record<string, BotLayout> = {}
    for (const [id, v] of Object.entries(o.bots as Record<string, unknown>).slice(0, MAX)) { const l = readLayout(v); if (l) out[id] = l }
    return out
  } catch { return {} }
}
export const stringifyLayouts = (m: Record<string, BotLayout>): string => JSON.stringify({ v: 1, bots: m })

export const sameLayout = (a: BotLayout | undefined, b: BotLayout): boolean =>
  !!a && a.shown === b.shown && a.full === b.full && a.ratio === b.ratio && a.half === b.half && a.drawer === b.drawer && a.expanded === b.expanded && a.side === b.side

/** `m` with `id` set to `l`, and entries of owners that no longer exist dropped (`known` empty = not loaded yet: keep all). */
export function putLayout(m: Record<string, BotLayout>, id: string, l: BotLayout, known: ReadonlySet<string>): Record<string, BotLayout> {
  const out: Record<string, BotLayout> = {}
  for (const [k, v] of Object.entries(m)) if (k !== id && (!known.size || known.has(k))) out[k] = v
  out[id] = l
  return out
}

type Store = Pick<Storage, 'getItem' | 'setItem'>
export const loadLayouts = (st: Store = localStorage): Record<string, BotLayout> => { try { return parseLayouts(st.getItem(LAYOUT_KEY)) } catch { return {} } }
export const saveLayouts = (m: Record<string, BotLayout>, st: Store = localStorage): void => { try { st.setItem(LAYOUT_KEY, stringifyLayouts(m)) } catch { /* private mode */ } }
