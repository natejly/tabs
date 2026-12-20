/** What each coding-session row in the Sessions list shows, and where (T3's customizable thread rows). Stored as the claude-code plugin setting `rowLayout`: JSON of line -> ["id" | "id:form"]. */
export const ROW_LINES = ['top', 'middle', 'bottom', 'hidden'] as const
export type RowLine = (typeof ROW_LINES)[number]
export const ROW_ITEMS = ['title', 'status', 'state', 'project', 'branch', 'provider', 'pullRequest', 'time', 'spacer'] as const
export type RowItem = (typeof ROW_ITEMS)[number]
export const ROW_ITEM_LABELS: Record<RowItem, string> = { title: 'Title', status: 'Status pill', state: 'State', project: 'Project', branch: 'Branch', provider: 'Provider', pullRequest: 'Pull request', time: 'Time', spacer: 'Spacer' }
/** Items with more than one look; the first form is the default. */
export const ROW_FORMS: Partial<Record<RowItem, { value: string; label: string }[]>> = {
  title: [{ value: 'truncate', label: 'One line' }, { value: 'wrap', label: 'Wrap' }],
  branch: [{ value: 'wide', label: 'Icon and name' }, { value: 'compact', label: 'Icon only' }],
  provider: [{ value: 'other', label: 'Only other than Claude Code' }, { value: 'always', label: 'Always' }],
}
export type RowLayout = Record<RowLine, string[]>
export const DEFAULT_ROW_LAYOUT: RowLayout = { top: ['title', 'status'], middle: [], bottom: ['state', 'project', 'branch', 'provider', 'time'], hidden: ['pullRequest', 'spacer'] }

const known = (id: string) => (ROW_ITEMS as readonly string[]).includes(id)
/** A stored value read tolerantly: unknown or repeated items drop, an item left out returns to its default line, the title never hides. Anything unreadable is the default. */
export function parseRowLayout(raw: unknown): RowLayout {
  let obj: Record<string, unknown> = {}
  try { const v = typeof raw === 'string' ? (raw.trim() ? JSON.parse(raw) : {}) : raw; if (v && typeof v === 'object') obj = v as Record<string, unknown> } catch { /* default */ }
  const out: RowLayout = { top: [], middle: [], bottom: [], hidden: [] }
  const placed = new Set<RowItem>()
  for (const line of ROW_LINES) {
    const list = Array.isArray(obj[line]) ? (obj[line] as unknown[]) : []
    for (const v of list) {
      if (typeof v !== 'string') continue
      const [id = '', form] = v.split(':')
      if (!known(id) || placed.has(id as RowItem)) continue
      const forms = ROW_FORMS[id as RowItem]
      if (form !== undefined && !forms?.some((f) => f.value === form)) continue
      if (id === 'title' && line === 'hidden') continue
      placed.add(id as RowItem)
      out[line].push(form ? `${id}:${form}` : id)
    }
  }
  const stored = Object.keys(obj).length > 0
  for (const line of ROW_LINES) for (const v of DEFAULT_ROW_LAYOUT[line]) if (!placed.has(v as RowItem)) { placed.add(v as RowItem); out[stored && v !== 'title' ? 'hidden' : line].push(v) } // an item the owner never placed: its default line, or hidden once rows were arranged (nothing appears by surprise)
  if (!out.top.length && !out.middle.length && !out.bottom.length) out.top.push('title')
  return out
}
export const splitItem = (v: string): { id: RowItem; form?: string } => { const [id = '', form] = v.split(':'); return { id: id as RowItem, ...(form ? { form } : {}) } }
