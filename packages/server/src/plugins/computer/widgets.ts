import type { WidgetType } from '../types.js'
import { controlFor } from './control.js'
import { HANDOFF_REASONS } from './handoff.js'

const rec = (v: unknown): Record<string, unknown> => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('data must be an object')
  return v as Record<string, unknown>
}
const s = (v: unknown, max: number, name: string): string => {
  if (typeof v !== 'string' || !v) throw new Error(`"${name}" must be a string`)
  return v.slice(0, max)
}
const n = (v: unknown, name: string): number => {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`"${name}" must be a number`)
  return v
}
const list = (v: unknown, max: number, name: string): unknown[] => {
  if (!Array.isArray(v)) throw new Error(`"${name}" must be a list`)
  return v.slice(0, max)
}

/** A file name the model or a hostile Bot picked, as display text: no control or bidi characters, at most 120 chars. */
export const plainName = (v: string): string => v.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || 'file'

export interface DeliveredData { files: { id: string; name: string; size: number; kind: string; version: number }[]; zipped?: boolean; note?: string }
export interface NewFilesData { bot: string; files: { path: string; name: string; size: number }[]; source?: string }
export interface HandoffData { agentId: string; reason: string; message: string }

const parseDelivered = (v: unknown): DeliveredData => {
  const d = rec(v)
  return {
    files: list(d.files, 50, 'files').map((x) => ({ id: s(rec(x).id, 100, 'id'), name: plainName(s(rec(x).name, 400, 'name')), size: n(rec(x).size, 'size'), kind: s(rec(x).kind, 20, 'kind'), version: n(rec(x).version, 'version') })),
    ...(d.zipped ? { zipped: true } : {}),
    ...(typeof d.note === 'string' && d.note ? { note: d.note.slice(0, 500) } : {}),
  }
}
const parseNewFiles = (v: unknown): NewFilesData => {
  const d = rec(v)
  return {
    bot: s(d.bot, 100, 'bot'),
    files: list(d.files, 50, 'files').map((x) => ({ path: s(rec(x).path, 600, 'path'), name: plainName(s(rec(x).name, 400, 'name')), size: n(rec(x).size, 'size') })),
    ...(typeof d.source === 'string' && d.source ? { source: d.source.slice(0, 100) } : {}),
  }
}

/** The indexes the owner ticked in "Pick…" ("0,2"), checked against the stored list. */
export function picked(d: NewFilesData, sel: unknown): string[] {
  const idx = [...new Set(String(sel ?? '').split(',').filter(Boolean).map(Number))]
  if (!idx.length || idx.some((i) => !Number.isInteger(i) || i < 0 || i >= d.files.length)) throw new Error('Pick at least one of the listed files')
  return idx.map((i) => d.files[i]!.path)
}

const REASONS = new Set<string>(HANDOFF_REASONS)
const parseHandoff = (v: unknown): HandoffData => {
  const d = rec(v)
  const reason = s(d.reason, 20, 'reason')
  if (!REASONS.has(reason)) throw new Error('"reason" must be login, 2fa, captcha, payment or help')
  return { agentId: s(d.agentId, 80, 'agentId'), reason, message: s(d.message, 500, 'message') }
}

export const computerWidgets: Record<string, WidgetType> = {
  'computer.handoff': {
    parse: parseHandoff,
    actions: {
      cancel: { run: async (ctx, w) => (controlFor(ctx).cancelHandoff((w.body.data as HandoffData).agentId), { state: 'done', note: 'Cancelled' }) },
    },
  },
  // Open / Save as / Reveal run in the app against the stored file rows; the server has nothing to do for them.
  'computer.delivered': { parse: parseDelivered, actions: {} },
  'computer.newfiles': {
    parse: parseNewFiles,
    actions: {
      deliverAll: { tool: 'deliver', toInput: (d: NewFilesData) => ({ paths: d.files.map((f) => f.path), _source: d.source }), done: { state: 'done', note: 'Delivered' } },
      pick: {
        input: { sel: { type: 'string', max: 400 } },
        tool: 'deliver',
        toInput: (d: NewFilesData, i) => ({ paths: picked(d, i.sel), _source: d.source }),
        done: { state: 'done', note: 'Delivered' },
      },
      dismiss: { run: async () => ({ state: 'done', note: 'Dismissed' }) },
    },
  },
}
