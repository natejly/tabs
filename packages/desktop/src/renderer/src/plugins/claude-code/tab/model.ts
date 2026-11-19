import { controlOf, type CodeEvent, type CodePhase, type CodeSession, type EntryBody } from '@boathouse/protocol'
import { visible } from './clean'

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
  | { kind: 'owner'; seq: number; text: string; queued: boolean; first?: boolean }
  | { kind: 'typed'; seq: number; text: string }
  | { kind: 'bot'; seq: number; text: string; botId?: string }
  | { kind: 'note'; seq: number; text: string }
  | { kind: 'turn'; seq: number; text: string }

const short = (s: string, n = 140): string => { const one = s.replace(/\s+/g, ' ').trim(); return one.length > n ? `${one.slice(0, n - 1)}…` : one }
const target = (i: Record<string, unknown>): string | undefined => str(i.file_path) ?? str(i.path) ?? str(i.pattern) ?? str(i.query) ?? str(i.url) ?? str(i.description)

/** Events to transcript rows: a tool result folds into its call; each text event is its own message; status churn is dropped (the header says it). */
export function buildRows(events: CodeEvent[]): Row[] {
  const rows: Row[] = []
  const byId = new Map<string, ToolRow>()
  for (const e of events) {
    switch (e.kind) {
      case 'text': {
        rows.push({ kind: 'text', seq: e.seq, text: e.text }) // one event is one message: gluing two replies together ran their words into each other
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
      case 'note': {
        // Who sent it is the server's structured `from`, never the wording: a Bot's message must not be drawn as the owner's.
        const m = /^(?:Owner|Bot|Relay|Terminal)( \(queued\))?: ([\s\S]*)$/.exec(e.text)
        if (e.from === 'owner' && m) rows.push({ kind: 'owner', seq: e.seq, text: m[2]!, queued: !!m[1], ...(e.first ? { first: true } : {}) })
        else if (e.from === 'terminal' && m) rows.push({ kind: 'typed', seq: e.seq, text: m[2]! }) // reached the TUI some way Boathouse did not send it: not claimed as the owner's
        else if (e.from === 'bot' && m) rows.push({ kind: 'bot', seq: e.seq, text: m[2]!, ...(e.botId ? { botId: e.botId } : {}) })
        else rows.push({ kind: 'note', seq: e.seq, text: e.text })
        break
      }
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

/** The gate's own approval entry, as the tab's card shows it: the command or change is the card's inline preview (above the Details that hold the worker-written intent), bidi marks are visible. Nothing here comes from the shorter wait record. */
export function approvalView(a: Approval): Approval {
  // The raw command is the card's preview. The server's derived lines (where it runs, `Steps:`) are shown apart from it, under Details.
  const command = visible(a.command ?? a.detail ?? '').trim()
  const derived = a.command !== undefined ? visible(a.detail ?? '').trim() : ''
  const summary = visible(a.summary)
  const presentation = a.presentation ?? { title: visible(a.title), summary, ...(command || derived ? { fields: [...(command ? [{ label: /(^|\.)Bash$/.test(a.toolName ?? '') ? 'Command' : 'Change', value: command }] : []), ...(derived ? [{ label: 'Details', value: derived }] : [])] } : {}) }
  return { ...a, title: visible(a.title), summary, ...(a.intent ? { intent: visible(a.intent) } : {}), detail: a.presentation ? a.detail : '', presentation } as Approval
}

/** The server has no such route (too old): 405/501, or a bare 404. A 404 that names something ("No such Bot", "No such session") is a real answer, shown as it is. */
export function routeMissing(e: unknown): boolean {
  const x = e as { status?: number; message?: string } | null
  return x?.status === 405 || x?.status === 501 || (x?.status === 404 && /^(404 )?(not found|cannot (get|post).*)?$/i.test((x.message ?? '').trim()))
}

/** A run of consecutive tool rows, for the collapsible "Ran 3 commands, edited 2 files" header. */
export function summarize(tools: ToolRow[]): string {
  const cmds = tools.filter((t) => t.command).length
  const edits = new Set(tools.filter((t) => t.file).map((t) => t.file)).size
  const other = tools.length - cmds - tools.filter((t) => t.file).length
  const n = (k: number, one: string, many = `${one}s`) => `${k} ${k === 1 ? one : many}`
  return [cmds && `Ran ${n(cmds, 'command')}`, edits && `${cmds ? 'edited' : 'Edited'} ${n(edits, 'file')}`, other > 0 && `${cmds || edits ? 'used' : 'Used'} ${n(other, 'other tool', 'other tools')}`].filter(Boolean).join(', ')
}
