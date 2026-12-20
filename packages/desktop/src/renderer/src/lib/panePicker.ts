import type { StageItem } from './stage'

/** What the empty pane's picker lists: your tabs first, then each Bot's own tabs (the strip's order and split: components/BrowserStrip.tsx), minus tabs already on show, filtered by the search. Pure: the UI is components/PanePicker.tsx. */
export interface PickerSection { key: string; /** Null: your own tabs (no heading beyond "Your tabs"). */ botId: string | null; items: StageItem[] }

const KIND_LABEL: Record<string, string> = {
  web: 'Web page', botweb: 'Bot browser', browser: 'Bot browser', file: 'File', canvas: 'Canvas', viewer: 'Viewer', preview: 'Preview', dlview: 'Download', downloads: 'Downloads', history: 'History',
  code: 'Coding session', codeview: 'Code view', terminal: 'Terminal', computer: 'Computer', subagent: 'Subagent', newtab: 'New tab', pane: 'Panel',
}
/** The small type label on a card. */
export const kindLabel = (i: Pick<StageItem, 'kind'>): string => KIND_LABEL[i.kind] ?? i.kind

/** Every word of `q` appears in the tab's title, address or type (case-insensitive). An empty query matches all. */
export function matchesQuery(q: string, ...fields: (string | undefined)[]): boolean {
  const hay = fields.filter(Boolean).join(' ').toLowerCase()
  return q.toLowerCase().split(/\s+/).filter(Boolean).every((w) => hay.includes(w))
}

/**
 * `tabs` (the strip's order: yours, then the Bots' pages) as picker sections. A tab dropped from the list: already on show (`shown`), a blank New tab (the picker has its own), or not matching `q`.
 * `theirs`: the strip's "Bot side" test (a Bot's page, or one it drives); `who`: the Bot a Bot-side tab belongs to. Each Bot gets one section, in first-seen order; empty sections go.
 */
export function pickerSections(o: { tabs: readonly StageItem[]; shown: ReadonlySet<string>; query: string; title(i: StageItem): string; url(i: StageItem): string | undefined; theirs(i: StageItem): boolean; who(i: StageItem): string }): PickerSection[] {
  const ok = (i: StageItem) => !o.shown.has(i.id) && i.kind !== 'newtab' && matchesQuery(o.query, o.title(i), o.url(i), kindLabel(i))
  const out: PickerSection[] = []
  const mine = o.tabs.filter((i) => !o.theirs(i) && ok(i))
  if (mine.length) out.push({ key: 'mine', botId: null, items: mine })
  for (const i of o.tabs) {
    if (!o.theirs(i) || !ok(i)) continue
    const botId = o.who(i)
    const sec = out.find((s) => s.botId === botId)
    if (sec) sec.items.push(i); else out.push({ key: `bot:${botId}`, botId, items: [i] })
  }
  return out
}

/** Where the highlight starts: the first match while searching, else the New tab card (index 0 of the options, which lead with it). */
export const startIndex = (query: string, nOptions: number): number => (query.trim() && nOptions > 1 ? 1 : 0)

/** Which option an arrow key moves to from `from`, given every option's box (reading order). Left/Right step by one; Up/Down go to the nearest box above or below by horizontal centre. Null: nowhere to go. */
export function moveActive(from: number, key: 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown', boxes: readonly { left: number; top: number; width: number; height: number }[]): number | null {
  if (key === 'ArrowLeft') return from > 0 ? from - 1 : null
  if (key === 'ArrowRight') return from < boxes.length - 1 ? from + 1 : null
  const a = boxes[from]
  if (!a) return null
  const cx = a.left + a.width / 2, up = key === 'ArrowUp'
  const cand = boxes.map((b, i) => ({ b, i })).filter(({ b }) => (up ? b.top < a.top - 1 : b.top > a.top + 1))
  if (!cand.length) return null
  const row = cand.reduce((m, { b }) => (Math.abs(b.top - a.top) < Math.abs(m - a.top) ? b.top : m), cand[0]!.b.top) // the nearest row
  return cand.filter(({ b }) => Math.abs(b.top - row) <= 1).reduce((m, c) => (Math.abs(c.b.left + c.b.width / 2 - cx) < Math.abs(m.b.left + m.b.width / 2 - cx) ? c : m)).i
}
