import type { ImsgMsg, ImsgThread } from '@boathouse/protocol'
import type { WidgetType } from '../types.js'

// ---- small validators (same strictness as google/widgets.ts: clamp strings, cap lists, no actions) ----
const rec = (v: unknown): Record<string, unknown> => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('data must be an object')
  return v as Record<string, unknown>
}
const t = (v: unknown, max: number, name = 'field'): string => {
  if (typeof v !== 'string') throw new Error(`"${name}" must be a string`)
  return v.slice(0, max)
}
const num = (v: unknown, name = 'field'): number => {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`"${name}" must be a number`)
  return v
}
const list = <T>(v: unknown, max: number, f: (x: unknown) => T, name = 'list'): T[] => {
  if (!Array.isArray(v)) throw new Error(`"${name}" must be a list`)
  return v.slice(0, max).map(f)
}

export const THREADS_MAX = 30
export const MSGS_MAX = 50
export const MSG_TEXT_MAX = 2000

const thread = (v: unknown): ImsgThread => {
  const d = rec(v)
  return {
    id: t(d.id, 300, 'id'), title: t(d.title ?? '', 200), handles: list(d.handles ?? [], 20, (h) => t(h, 200, 'handle'), 'handles'),
    isGroup: !!d.isGroup, lastAt: num(d.lastAt, 'lastAt'), unread: Math.max(0, Math.floor(num(d.unread ?? 0, 'unread'))), last: t(d.last ?? '', 200),
  }
}
const message = (v: unknown): ImsgMsg => {
  const d = rec(v)
  return {
    id: num(d.id, 'id'), thread: t(d.thread ?? '', 300), fromMe: !!d.fromMe, sender: t(d.sender ?? '', 200), at: num(d.at, 'at'),
    text: t(d.text ?? '', MSG_TEXT_MAX), attachments: Math.max(0, Math.floor(num(d.attachments ?? 0, 'attachments'))),
  }
}
const stale = (d: Record<string, unknown>) => (d.stale ? { stale: true } : {})

export interface ThreadsData { threads: ImsgThread[]; stale?: boolean }
export interface ThreadData { thread: ImsgThread; messages: ImsgMsg[]; stale?: boolean }

/** Read-only views of data the tool already returned: no actions, so they never reach the widget action route. */
export const imessageWidgets: Record<string, WidgetType> = {
  'imessage.threads': {
    parse: (v): ThreadsData => { const d = rec(v); return { threads: list(d.threads, THREADS_MAX, thread, 'threads'), ...stale(d) } },
    actions: {},
  },
  'imessage.thread': {
    parse: (v): ThreadData => { const d = rec(v); return { thread: thread(d.thread), messages: list(d.messages, MSGS_MAX, message, 'messages'), ...stale(d) } },
    actions: {},
  },
}
