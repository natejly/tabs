import type { WidgetType } from '../types.js'
import { controlFor } from './control.js'
import { HANDOFF_REASONS } from './handoff.js'
import { filesWidgets, DELIVERED, list, n, plainName, rec, s } from '../files/widgets.js'

export interface NewFilesData { bot: string; files: { path: string; name: string; size: number }[]; source?: string }
export interface HandoffData { agentId: string; reason: string; message: string }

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
  // Cards already in transcripts keep this type (no row migration); new deliveries post files.delivered. The desktop and iOS alias it.
  'computer.delivered': filesWidgets[DELIVERED]!,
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
