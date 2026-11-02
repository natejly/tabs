import type { AuditEvent } from '@boathouse/protocol'

// H6: pure helpers for the Activity page.
export type AuditCategory =
  | 'tool' | 'approval' | 'settings' | 'routine' | 'heartbeat' | 'budget' | 'stop' | 'bridge' | 'auth' | 'credential' | 'system'

export const AUDIT_CATEGORIES: AuditCategory[] = [
  'tool', 'approval', 'settings', 'routine', 'heartbeat', 'budget', 'stop', 'bridge', 'auth', 'credential', 'system',
]

export function auditCategory(kind: string): AuditCategory {
  const k = kind.toLowerCase()
  if (k.startsWith('tool')) return 'tool'
  if (k.startsWith('approval')) return 'approval'
  if (k.startsWith('settings')) return 'settings'
  if (k.startsWith('routine')) return 'routine'
  if (k.startsWith('heartbeat') || k === 'no_reply' || k === 'digest' || k.startsWith('proactive')) return 'heartbeat'
  if (k.startsWith('budget')) return 'budget'
  if (k.startsWith('kill') || k.startsWith('stop')) return 'stop'
  if (k.startsWith('bridge')) return 'bridge'
  if (k.startsWith('auth')) return 'auth'
  if (k.startsWith('credential')) return 'credential'
  return 'system'
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined)
const clip = (s: string, n = 140) => { const t = s.replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t }
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})

/** One-line human summary derived from an event's `data`. */
export function summarizeAudit(ev: Pick<AuditEvent, 'kind' | 'data'>): string {
  const d = obj(ev.data)
  const input = obj(d.input)
  switch (ev.kind) {
    case 'tool_call': {
      const detail = str(input.command) ?? str(input.path) ?? str(input.query) ?? str(input.url) ?? str(input.text)
      const tail = [str(d.status), str(d.authorizedBy) && `by ${d.authorizedBy}`, str(input.device) && `on ${input.device}`].filter(Boolean).join(' · ')
      return clip([str(d.tool) ?? 'tool', detail, tail && `(${tail})`].filter(Boolean).join(' '))
    }
    case 'settings_change': {
      const keys = Object.keys(obj(d.changes))
      return keys.length ? `Changed ${keys.join(', ')}` : 'Settings changed'
    }
    case 'kill_switch': return d.action === 'resume' ? 'Resumed' : 'Stopped all agents'
    case 'approval_decided':
      return clip(`${str(d.surface) ?? 'approval'} ${str(d.status) ?? ''}${str(d.decidedBy) ? ` by ${d.decidedBy}` : ''}${str(d.reason) ? ` — ${d.reason}` : ''}`)
    case 'heartbeat': return str(d.result) === 'error' ? `Heartbeat failed: ${str(d.error) ?? 'error'}` : `Heartbeat: ${str(d.result) ?? 'ran'}`
    case 'bridge_request': return clip(`${str(d.type) ?? 'request'} ${str(d.command) ?? str(d.path) ?? ''}`)
    case 'budget_refusal': return clip(str(d.message) ?? 'Daily spend limit reached')
  }
  const first = str(d.reason) ?? str(d.message) ?? str(d.error) ?? str(d.why) ?? str(d.name) ?? str(d.tool) ?? str(d.command) ?? str(d.path) ?? str(d.rule)
  if (first) return clip(first)
  return Object.keys(d).join(', ')
}

export interface AuditFilter { agentId?: string; category?: AuditCategory | 'all'; query?: string; automated?: boolean }

export const UNDO_WINDOW_MS = 30 * 60_000
/** A write the Bot did on its own (standing rule or auto-review, no approval card), or the undo record of one. */
export const isAutomated = (e: Pick<AuditEvent, 'kind' | 'data'>): boolean =>
  e.kind === 'tool_undoable' || (e.kind === 'tool_call' && e.data.status === 'done' && !!e.data.surface && (e.data.authorizedBy === 'standing' || e.data.authorizedBy === 'auto-review' || e.data.authorizedBy === 'auto-mode'))
/** The entry id to undo, while the window is open and nothing undid it yet. */
export function undoableEntry(e: AuditEvent, all: AuditEvent[], now: number): string | undefined {
  const id = e.kind === 'tool_undoable' ? e.data.entryId : undefined
  if (typeof id !== 'string' || now > e.ts + UNDO_WINDOW_MS) return undefined
  return all.some((x) => x.kind === 'tool_undone' && x.data.entryId === id) ? undefined : id
}

export function filterAudit(events: AuditEvent[], f: AuditFilter): AuditEvent[] {
  const q = f.query?.trim().toLowerCase()
  return events.filter((e) => {
    if (f.agentId && e.agentId !== f.agentId) return false
    if (f.automated && !isAutomated(e)) return false
    if (f.category && f.category !== 'all' && auditCategory(e.kind) !== f.category) return false
    if (q && !`${e.kind} ${summarizeAudit(e)} ${JSON.stringify(e.data)}`.toLowerCase().includes(q)) return false
    return true
  })
}

/** Badge modifier class per category. */
export const AUDIT_BADGE: Record<AuditCategory, string> = {
  tool: 'info', approval: 'accent', settings: '', routine: 'accent', heartbeat: 'ok',
  budget: 'warn', stop: 'bad', bridge: '', auth: 'bad', credential: 'warn', system: '',
}
