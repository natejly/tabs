import { controlOf, type CodeEvent, type CodePhase, type CodeSession, type EntryBody, type PendingApproval } from '@boathouse/protocol'

/** Pure logic of the coding tab: what the header, transcript and composer show. The components render this and decide nothing. */

export type Approval = Extract<EntryBody, { kind: 'approval' }>

/** The stored phase, else one derived from the process state (a record from before `phase` existed). */
export function phaseOf(s: Pick<CodeSession, 'phase' | 'state' | 'live' | 'files'>): CodePhase {
  if (s.phase) return s.phase
  if (s.state === 'waiting') return 'needs_you'
  if (s.state === 'failed') return 'failed'
  if (s.state === 'stopped') return 'stopped'
  if (s.state === 'queued' || s.state === 'running' || s.live) return 'running'
  return s.files.length ? 'ready' : 'no_changes'
}

/** Only the generic ACP engine cannot force an agent to ask (docs/coding-orchestration.md); the others enforce Ask first themselves. Mirrors the server's `enforcesAsk` capability. */
export const enforcesAsk = (s: Pick<CodeSession, 'engine'>): boolean => s.engine !== 'acp'

export interface ControlView {
  /** The owner holds control: they may send; the Bot reads only. */
  mine: boolean
  label: string
  action: 'take' | 'give'
  actionLabel: string
  /** The Bot a Give hands back to (the one that started the session). */
  giveTo: string
}
/** "Kite is driving" with Take over, or "You're driving" with Hand to Kite. */
export function controlView(s: CodeSession, botName: (id: string) => string): ControlView {
  const c = controlOf(s)
  return c.holder === 'owner'
    ? { mine: true, label: "You're driving", action: 'give', actionLabel: `Hand to ${botName(s.agentId)}`, giveTo: s.agentId }
    : { mine: false, label: `${botName(c.botId ?? s.agentId)} is driving`, action: 'take', actionLabel: 'Take over', giveTo: s.agentId }
}

/** A session is needs-you when it waits on an approval, a question or a post-restart resume. */
export const needsYou = (s: Pick<CodeSession, 'waiting' | 'state'>): boolean => s.state === 'waiting' && !!s.waiting

const EDIT_TOOLS = /^(Edit|Write|MultiEdit|NotebookEdit|apply_patch|edit|write|patch)$/i
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v : undefined)
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {})

/** The shell command of a tool call (Bash, or an engine's equivalent). */
export function commandOf(name: string, input: unknown): string | undefined {
  const i = obj(input)
  const c = i.command ?? i.cmd
  if (Array.isArray(c)) return c.map(String).join(' ')
  return /^(bash|shell|exec|command)/i.test(name) || typeof c === 'string' ? str(c) : undefined
}
/** The file a write-type tool call edits, relative or absolute as the engine gave it. */
export function editedFile(name: string, input: unknown): string | undefined {
  if (!EDIT_TOOLS.test(name)) return undefined
  const i = obj(input)
  return str(i.file_path) ?? str(i.path) ?? str(i.filePath) ?? str(i.notebook_path)
}

export type ToolRow = { kind: 'tool'; seq: number; id: string; name: string; command?: string; file?: string; summary: string; status: 'running' | 'ok' | 'error'; tail?: string }
export type Row =
  | { kind: 'text'; seq: number; text: string }
  | ToolRow
  | { kind: 'note'; seq: number; text: string }
  | { kind: 'turn'; seq: number; text: string }

const short = (s: string, n = 140): string => { const one = s.replace(/\s+/g, ' ').trim(); return one.length > n ? `${one.slice(0, n - 1)}…` : one }
const target = (i: Record<string, unknown>): string | undefined => str(i.file_path) ?? str(i.path) ?? str(i.pattern) ?? str(i.query) ?? str(i.url) ?? str(i.description)

/** Events to transcript rows: a tool result folds into its call; consecutive text events merge; status churn is dropped (the header says it). */
export function buildRows(events: CodeEvent[]): Row[] {
  const rows: Row[] = []
  const byId = new Map<string, ToolRow>()
  for (const e of events) {
    switch (e.kind) {
      case 'text': {
        const last = rows.at(-1)
        if (last?.kind === 'text') last.text += e.text
        else rows.push({ kind: 'text', seq: e.seq, text: e.text })
        break
      }
      case 'tool_use': {
        const command = commandOf(e.name, e.input)
        const file = editedFile(e.name, e.input)
        const t = target(obj(e.input))
        const row: ToolRow = { kind: 'tool', seq: e.seq, id: e.id, name: e.name, ...(command ? { command } : {}), ...(file ? { file } : {}), summary: short(command ?? (file ? `Edited ${file}` : `${e.name}${t ? ` ${t}` : ''}`)), status: 'running' }
        byId.set(e.id, row)
        rows.push(row)
        break
      }
      case 'tool_result': {
        const r = byId.get(e.toolUseId)
        if (r) { r.status = e.isError ? 'error' : 'ok'; if (e.tail) r.tail = e.tail }
        break
      }
      case 'note': rows.push({ kind: 'note', seq: e.seq, text: e.text }); break
      case 'result': rows.push({ kind: 'turn', seq: e.seq, text: `Turn finished · $${e.costUsd.toFixed(2)}` }); break
      case 'status': break
    }
  }
  return rows
}

/** Edited files of a run, deduped, in first-edit order. */
export const editedFiles = (rows: Row[]): string[] => [...new Set(rows.flatMap((r) => (r.kind === 'tool' && r.file ? [r.file] : [])))]

/** Queue count after new events: one queued message is consumed per finished turn; nothing stays queued once the run is not live. */
export const queueAfter = (queued: number, ev: { turnsEnded: number; live: boolean }): number => (ev.live ? Math.max(0, queued - ev.turnsEnded) : 0)

/** A pending approval as the card component wants it, built from the session's wait plus what the gate says is pending (it has the hash the answer must echo). */
export function approvalFor(w: NonNullable<CodeSession['waiting']>, p: PendingApproval): Approval {
  const detail = (w.detail ?? '').trim()
  const summary = (p.intent ?? '').trim() || p.summary || w.title // the why, when the gate has one, is the card's line (not folded behind Details)
  // The command or change is the card's inline preview. Nothing is left to disclose, so the card has no Details.
  const presentation = { title: p.title || w.title, summary, ...(detail && !summary.includes(detail) ? { fields: [{ label: w.toolName === 'Bash' ? 'Command' : 'Change', value: detail }] } : {}) }
  return {
    kind: 'approval', approvalId: w.approvalId!, toolUseId: '', surface: p.surface, title: p.title || w.title, summary: p.summary || w.title,
    detail: '', presentation, status: 'pending', actionHash: p.actionHash, ...(p.expiresAt ? { expiresAt: p.expiresAt } : {}), ...(w.canAlways ? { remember: 'Always allow for this session' } : {}),
  } as Approval
}
