import type { WidgetType } from '../types.js'

export const rec = (v: unknown): Record<string, unknown> => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('data must be an object')
  return v as Record<string, unknown>
}
export const s = (v: unknown, max: number, name: string): string => {
  if (typeof v !== 'string' || !v) throw new Error(`"${name}" must be a string`)
  return v.slice(0, max)
}
export const n = (v: unknown, name: string): number => {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`"${name}" must be a number`)
  return v
}
export const list = (v: unknown, max: number, name: string): unknown[] => {
  if (!Array.isArray(v)) throw new Error(`"${name}" must be a list`)
  return v.slice(0, max)
}

/** A file name the model or a hostile Bot picked, as display text: no control or bidi characters, at most 120 chars. */
export const plainName = (v: string): string => v.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || 'file'

export interface DeliveredData { files: { id: string; name: string; size: number; kind: string; version: number }[]; zipped?: boolean; note?: string }

/** The most files one card lists. A tool that may write more has to say so itself: the rest would go without a word. */
export const CARD_FILES = 200

export const parseDelivered = (v: unknown): DeliveredData => {
  const d = rec(v)
  return {
    files: list(d.files, CARD_FILES, 'files').map((x) => ({ id: s(rec(x).id, 100, 'id'), name: plainName(s(rec(x).name, 400, 'name')), size: n(rec(x).size, 'size'), kind: s(rec(x).kind, 20, 'kind'), version: n(rec(x).version, 'version') })),
    ...(d.zipped ? { zipped: true } : {}),
    ...(typeof d.note === 'string' && d.note ? { note: d.note.slice(0, 500) } : {}),
  }
}

export const DELIVERED = 'files.delivered'
// Open / Save as / Reveal run in the app against the stored file rows; the server has nothing to do for them.
export const filesWidgets: Record<string, WidgetType> = { [DELIVERED]: { parse: parseDelivered, actions: {} } }
