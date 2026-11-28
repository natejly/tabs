import type { PanelItem } from './panel'

/** Item types that can leave the main window: documents, canvases, files, attachments and ui. Never meetings or code sessions. */
export const POP_TYPES = ['canvas', 'doc', 'file', 'attachment', 'ui'] as const
export type PopType = (typeof POP_TYPES)[number]
export type PopItem = PanelItem & { type: PopType }

const SAFE_ID = /^[\w.:-]{1,128}$/
export const canPopOut = (type: string): type is PopType => (POP_TYPES as readonly string[]).includes(type)

/** Validates untrusted input (IPC arg, URL hash): allowed type, short safe id, bounded strings. Null when invalid. */
export function parsePopItem(raw: unknown): PopItem | null {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null
  if (!r || typeof r.type !== 'string' || !canPopOut(r.type) || typeof r.id !== 'string' || !SAFE_ID.test(r.id)) return null
  const item: PopItem = { type: r.type, id: r.id, title: typeof r.title === 'string' ? r.title.slice(0, 200) : r.id }
  if (typeof r.version === 'number' && Number.isInteger(r.version) && r.version >= 0) item.version = r.version
  if (typeof r.kind === 'string' && r.kind.length <= 40) item.kind = r.kind
  return item
}

/** One window per item. */
export const popKey = (i: Pick<PanelItem, 'type' | 'id'>): string => `${i.type}:${i.id}`

/** `#/pop/<type>/<id>?t=<title>&k=<kind>` (the title and kind only seed the viewer; it refetches the real ones). */
export function popHash(i: PopItem): string {
  const q = new URLSearchParams({ t: i.title })
  if (i.kind) q.set('k', i.kind)
  return `#/pop/${i.type}/${encodeURIComponent(i.id)}?${q}`
}

export function parsePopHash(hash: string): PopItem | null {
  const m = /^#\/pop\/([a-z]+)\/([^/?]+)(?:\?(.*))?$/.exec(hash)
  if (!m) return null
  let id: string
  try { id = decodeURIComponent(m[2]!) } catch { return null }
  const q = new URLSearchParams(m[3] ?? '')
  return parsePopItem({ type: m[1], id, title: q.get('t') ?? undefined, kind: q.get('k') ?? undefined })
}

/** The canvas SSE message this pop-out should react to (a write to its own item), else null. */
export function popRefetch(m: { channel: string; data: unknown }, item: Pick<PanelItem, 'id'>): { type: 'updated'; id: string; version: number } | { type: 'deleted'; id: string } | null {
  if (m.channel !== 'canvas') return null
  const d = m.data as { type?: string; id?: string; version?: number }
  if (d.id !== item.id) return null
  if (d.type === 'deleted') return { type: 'deleted', id: d.id }
  return d.type === 'updated' && typeof d.version === 'number' ? { type: 'updated', id: d.id, version: d.version } : null
}

/** Opens the item in its own window; false when there is no desktop bridge (the caller shows it fullscreen in place). `onFail`: the window could not open (main rejected), so never fail silently. */
export function popOut(item: PanelItem, onFail?: () => void): boolean {
  const d = typeof window !== 'undefined' ? window.desktop : undefined
  const p = canPopOut(item.type) ? parsePopItem(item) : null
  if (!d?.popOut || !p) return false
  void d.popOut(p).catch((e) => { console.error('[popout] failed:', e); onFail?.() })
  return true
}
