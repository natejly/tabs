import { type CodeAskNote, type CodeAttachmentRef, type CodeMediaRef, type CodeEvent, type CodePhase, type CodeSession, type EntryBody } from '@boathouse/protocol'
import { isStatusNote, visible } from './clean'
import type { AskRow } from './asks'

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

/** Claude Code and Codex enforce Ask first; Cursor's print mode and Grok's headless mode have no approval hook, so the agent decides. Mirrors the server's `enforcesAsk` capability. */
export const enforcesAsk = (s: Pick<CodeSession, 'engine'>): boolean => s.engine !== 'cursor-cli' && s.engine !== 'grok' && s.engine !== 'acp'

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

export type ToolRow = { kind: 'tool'; seq: number; id: string; name: string; command?: string; file?: string; summary: string; status: 'running' | 'ok' | 'error'; tail?: string; /** The subagent that made the call. */ agent?: string; /** The raw call input, and the Task/Agent call it ran inside (the timeline reads both). */ input?: unknown; parent?: string; /** The subagent's own model, as its messages reported it. */ model?: string; /** A background agent whose launch result came back: still running until its task ends. */ launched?: true; /** seq of the result event that settled it. */ endSeq?: number; /** Approval notes folded into this call (timeline.ts foldNotes): one quiet line each. */ notes?: string[]; /** Auto-approval audit lines (Skip permissions): shown as the row's tooltip, never as rows of their own. */ audit?: string[]; /** The server kept only the end of the output (see CodeEvent tool_result.cut). */ cut?: number; partial?: boolean; /** Pictures the tool returned (tool_result.images). */ images?: CodeAttachmentRef[] }
export type ThoughtRow = { kind: 'thought'; seq: number; text: string; /** A subagent's spoken message (a text event), not its thinking: shown open, as markdown. */ reply?: true; agent?: string; parent?: string; model?: string }
/** A proposed plan. `proposed` = an engine that does not wait on it (Codex) is waiting for a message; `shown` = a progress plan (ACP), nothing to answer. */
export type PlanStatus = 'pending' | 'unanswered' | 'proposed' | 'accepted' | 'rejected' | 'answered' | 'shown'
export type PlanRow = { kind: 'plan'; seq: number; id: string; text: string; status: PlanStatus }
export type Row =
  | { kind: 'text'; seq: number; text: string; /** When the engine said it (the hover time under a reply). */ at?: number }
  | ToolRow
  | PlanRow
  | ThoughtRow
  | { kind: 'owner'; seq: number; text: string; queued: boolean; at?: number; /** A slash command the engine runs, not words to it. */ cmd?: boolean; /** The session ended before the server could deliver it (a `queue` event said so); the bubble offers to send it again. */ undelivered?: boolean; first?: boolean; attachments?: CodeAttachmentRef[]; /** Sent into a running turn; `cut` = the step that was running and got interrupted. */ steer?: boolean; cut?: string; /** The step it was sent during finished normally: the words were read after it, nothing was interrupted. */ after?: string; /** Still waiting for the running step to end. */ waiting?: true }
  | { kind: 'typed'; seq: number; text: string }
  | { kind: 'imported'; seq: number; text: string }
  | { kind: 'bot'; seq: number; text: string; botId?: string; attachments?: CodeAttachmentRef[]; /** An outside agent's own name (it is not a Bot here). */ name?: string }
  | { kind: 'note'; seq: number; text: string; /** The question card it is about, and the files sent with its answers (asks.ts folds these). */ ask?: CodeAskNote; attachments?: CodeAttachmentRef[] }
  | AskRow
  /** A Claude Code workflow started: its block groups the agents the script runs and offers the script and Stop entire workflow (WorkflowBlock). */
  | { kind: 'workflow'; seq: number; taskId: string; name: string; description: string }
  /** Files the agent deliberately sent the owner (its send_to_owner tool). */
  | { kind: 'media'; seq: number; items: CodeMediaRef[]; caption?: string }
  /** An MCP App view the session's server linked to a call. */
  | { kind: 'mcpapp'; seq: number; ref: string; title: string }
  /** A background task or subagent: one short line while it runs (`running`), one line when it ends, the long detail behind an expander. */
  | { kind: 'task'; seq: number; text: string; key: string; running?: true; detail?: string }
  | { kind: 'turn'; seq: number; text: string; failed?: boolean; /** A stopped turn: the owner message it was answering, for Retry. */ retry?: string }
  /** A system divider: context compacted, a fresh session after /clear, a handoff. */
  | ({ kind: 'divider'; seq: number } & Divider)

const tokens = (v: string): string => { const n = Number(v); return Number.isFinite(n) && n >= 1000 ? `${Math.round(n / 1000)}k` : v }
/** A break or lifecycle event in the conversation drawn as a divider: `open` = a session to Open chat, `limit` = a usage-limit wait (Resume now while it holds), `pending` = still going (folds into the result that follows). */
export type Divider = { text: string; detail?: string; open?: string; openParent?: true; limit?: true; pending?: true; /** Cut off by a restart and not continued: Resume while the session is closed. */ resume?: true; /** The worktree setup card: the action, how it went and the tail of its output. */ setup?: { state: 'running' | 'done' | 'failed'; log?: string } }
/** A server note that marks a break in the conversation, as a divider (the same texts clearctx.ts, sdkmsgs.ts, handoff.ts, delegate.ts and runner.ts write). */
export function dividerOf(text: string): Divider | undefined {
  let m = /^Conversation compacted \(([^)]*)\): (\S+) \u2192 (\S+) tokens/.exec(text)
  if (m) return { text: 'Context compacted', detail: `${tokens(m[2]!)} \u2192 ${tokens(m[3]!)} tokens${m[1] === 'auto' || m[1] === 'manual' ? '' : ` (${m[1]})`}` }
  if (/^Context cleared\./.test(text)) return { text: 'New session' }
  if (/^Continued from .* with a handoff digest/.test(text)) return { text: 'Context handoff', detail: text.replace(/^Continued from /, 'From ').replace(/ with a handoff digest.*$/, '') }
  if (text === 'Compacting the conversation') return { text: 'Compacting\u2026', pending: true }
  if ((m = /^Compacting the context (before its cache expires|after .+ idle)$/.exec(text))) return { text: 'Compacting\u2026', detail: m[1]!, pending: true }
  if ((m = /^Compaction failed(?:: ([\s\S]*))?$/.exec(text))) return { text: 'Compaction failed', ...(m[1] ? { detail: short(m[1], 120) } : {}) }
  if ((m = /^Usage limit reached\. (Retry after|Snoozed until) (.+)$/.exec(text))) return { text: 'Usage limit reached', detail: `${m[1]} ${m[2]}`, limit: true }
  if ((m = /^Interrupted by a restart: ([\s\S]+)$/.exec(text))) return { text: 'Interrupted by a restart', ...(m[1] === 'Resume continues it' ? {} : { detail: m[1]! }) /* the button says it */, ...(/Resume/.test(m[1]!) ? { resume: true } : {}) }
  if ((m = /^Background work stopped by a restart: (.+)$/.exec(text))) return { text: 'Background work stopped by a restart', detail: m[1]! }
  if ((m = /^Forked from "([\s\S]*)" \(session (\S+)\)/.exec(text))) return { text: 'Forked from conversation', detail: m[1]!, open: m[2]! }
  if ((m = /^Forked into session (\S+) \((.*)\)\.$/.exec(text))) return { text: 'Conversation fork', detail: m[2]!, open: m[1]! }
  if ((m = /^Started by session "([\s\S]*)"$/.exec(text))) return { text: 'Created thread', detail: m[1]!, openParent: true } // a helper's first row: the session that started it
  if ((m = /^Worktree ready: (\S+) in (.+)$/.exec(text))) return { text: 'Worktree created', detail: m[1]! }
  if ((m = /^Worktree setup \u00b7 ([^\n]*)(?:\n([\s\S]*))?$/.exec(text))) return { text: 'Worktree setup', detail: m[1]!, setup: { state: /: running/.test(m[1]!) ? 'running' : /: done/.test(m[1]!) ? 'done' : 'failed', ...(m[2]?.trim() ? { log: m[2].trim() } : {}) } }
}
/** A result divider takes the "Compacting" one right before it (and its reason): one row says what happened. */
export function pushDivider(rows: Row[], seq: number, d: Divider): void {
  const prev = rows.at(-1)
  if (prev?.kind === 'divider' && prev.pending) {
    rows.pop()
    d = { ...d, ...(d.pending ? { detail: d.detail ?? prev.detail } : { detail: [d.detail, prev.detail].filter(Boolean).join(' \u00b7 ') || undefined }) }
    if (!d.detail) delete d.detail
  }
  rows.push({ kind: 'divider', seq, ...d })
}
const short = (s: string, n = 140): string => { const one = s.replace(/\s+/g, ' ').trim(); return one.length > n ? `${one.slice(0, n - 1)}…` : one }
const target = (i: Record<string, unknown>): string | undefined => str(i.file_path) ?? str(i.path) ?? str(i.pattern) ?? str(i.query) ?? str(i.url) ?? str(i.description)

const TASK_NOTE = /^Task (started|[a-z]+): ([\s\S]+)$/i
/** "Task started: D" becomes a Running line; "Task completed: D (summary)" replaces it with one Finished line, the summary behind an expander. */
export function taskRow(rows: Row[], seq: number, text: string): void {
  const [, what, rest] = TASK_NOTE.exec(text)!
  if (what!.toLowerCase() === 'started') { rows.push({ kind: 'task', seq, text: `Running: ${short(rest!, 80)}`, key: rest!, running: true }); return }
  const i = rows.findLastIndex((r) => r.kind === 'task' && r.running && (rest === r.key || rest!.startsWith(`${r.key} (`)))
  const key = i >= 0 ? (rows[i] as Extract<Row, { kind: 'task' }>).key : rest!
  if (i >= 0) rows.splice(i, 1)
  const detail = rest!.length > key.length ? rest!.slice(key.length).replace(/^ \(([\s\S]*)\)$/, '$1') : i < 0 && rest!.length > 80 ? rest : undefined
  if (/^(completed|done|finished)$/i.test(what!)) return // a finished task folds into the turn's summary; only a failure or stop keeps a line
  rows.push({ kind: 'task', seq, text: `${what![0]!.toUpperCase()}${what!.slice(1).toLowerCase()}: ${short(key, 80)}`, key, ...(detail ? { detail } : {}) })
}

/** Older logs kept a cut JSON string for a big Agent input: pull the two short fields the card needs back out of it. */
const salvage = (v: unknown): unknown => typeof v !== 'string' || !v.startsWith('{') ? v : Object.fromEntries(['description', 'subagent_type'].flatMap((k) => { const m = new RegExp(`"${k}":"((?:[^"\\\\]|\\\\.)*)"`).exec(v); try { return m ? [[k, JSON.parse(`"${m[1]}"`)]] : [] } catch { return [] } }))
/** Where the last turn ended, and where the last process died (a stop or failure, or a fresh start's brief): what a call made before it can no longer be running. */
export function boundaries(events: CodeEvent[]): { turnEnd: number; dead: number } {
  let turnEnd = -1, dead = -1
  for (const e of events) {
    if (e.kind === 'result') turnEnd = e.seq
    else if (e.kind === 'status' ? e.state === 'stopped' || e.state === 'failed' : e.kind === 'note' && (e.first || /^(?:Server restarted|Interrupted by a restart|Background work stopped by a restart)/.test(e.text))) dead = e.seq
  }
  return { turnEnd, dead }
}
/**
 * Subagents running now. A foreground one runs until its result, and dies with its turn (any `result` event after its call: a Stop, a steer, a failure). A background one
 * runs until its task_end, and dies with its process: a later stop/failure status or a fresh start's brief means the old process (and its agents) is gone.
 * `live` = a turn is running, `open` = the session's process is up.
 */
export const runningAgents = (events: CodeEvent[], live: boolean, open: boolean): ToolRow[] => {
  const { turnEnd, dead } = boundaries(events)
  return buildRows(events, {}).filter((r): r is ToolRow => r.kind === 'tool' && (r.name === 'Agent' || r.name === 'Task') && !r.parent && r.status === 'running' && (r.launched ? open && r.seq > dead : live && r.seq > turnEnd))
}
/** The model each subagent's own messages reported, by its Agent call's id (the first one that said). */
export const reportedModels = (events: CodeEvent[]): Map<string, string> => {
  const m = new Map<string, string>()
  for (const e of events) if ((e.kind === 'tool_use' || e.kind === 'text' || e.kind === 'thinking') && e.parent && e.model && !m.has(e.parent)) m.set(e.parent, e.model)
  return m
}
/** Foreground subagents a queued message waits behind (0 when nothing is queued): background ones do not hold delivery. */
export const foregroundWait = (events: CodeEvent[], o: { queued: boolean; live: boolean; open: boolean }): number => (o.queued ? runningAgents(events, o.live, o.open).filter((r) => !r.launched).length : 0)
export const agentCount = (n: number): string => `${n} ${n === 1 ? 'agent' : 'agents'}`
const isLaunch = (r: ToolRow, tail: string): boolean => (r.name === 'Task' || r.name === 'Agent') && (/async agent launched/i.test(tail) || (obj(r.input).run_in_background === true && /running in the background/i.test(tail))) // run_in_background is the default now, so the input rarely says it: the launch text does; a foreground agent's own report saying "in the background" is not a launch

/** Events to transcript rows: a tool result folds into its call; each text event is its own message; status churn is dropped (the header says it). */
/** A held message takes its chronological place when it is delivered (where the log says so), not where it was typed. */
const toEnd = (rows: Row[], r: Row): void => { const i = rows.indexOf(r); if (i >= 0) { rows.splice(i, 1); rows.push(r) } } // held ones are pinned last later, by the timeline

export function buildRows(events: CodeEvent[], o: { engine?: string; /** The owner stopped: what waits keeps waiting although nothing runs. */ paused?: boolean } = {}): Row[] {
  const rows: Row[] = []
  const steers = new Map<Extract<Row, { kind: 'owner' }>, ToolRow>() // the step each steer was sent during: whether it was really interrupted is known only from how that step ended
  const byId = new Map<string, ToolRow>()
  const ended = new Map<string, Extract<CodeEvent, { kind: 'task_end' }>>() // a task_end that came before its call's launch result (or while the call is not drawn): applied when the launch lands
  const plans = new Map<string, PlanRow>()
  let shown = false // ACP: the first progress plan of a turn draws a read-only plan card
  let busy = false // the session's last logged state is a turn in flight
  const held: Extract<Row, { kind: 'owner' }>[] = [] // queued messages the server still holds; its `queue` events release them (never a guess from turn ends)
  let seenStatus = false
  for (const e of events) {
    switch (e.kind) {
      case 'text': {
        if (e.agent || e.parent) { rows.push({ kind: 'thought', seq: e.seq, text: e.text, reply: true, ...(e.agent ? { agent: e.agent } : {}), ...(e.parent ? { parent: e.parent } : {}), ...(e.model ? { model: e.model } : {}) }); break } // a subagent's words belong in its card
        rows.push({ kind: 'text', seq: e.seq, text: e.text, at: e.at }) // one event is one message: gluing two replies together ran their words into each other
        break
      }
      case 'thinking': rows.push({ kind: 'thought', seq: e.seq, text: e.text, ...(e.agent ? { agent: e.agent } : {}), ...(e.parent ? { parent: e.parent } : {}), ...(e.model ? { model: e.model } : {}) }); break
      case 'tool_use': {
        if (e.name === 'ExitPlanMode') {
          const row: PlanRow = { kind: 'plan', seq: e.seq, id: e.id, text: str(obj(e.input).plan) ?? '', status: 'pending' }
          plans.set(e.id, row); rows.push(row)
          break
        }
        if (e.name === 'TodoWrite') { // the checklist above the composer shows it; ACP's first one per turn is also its plan
          const todos = todosFrom(e.input)
          if (o.engine === 'acp' && !e.agent && !shown && todos.length) { shown = true; rows.push({ kind: 'plan', seq: e.seq, id: e.id, text: todos.map((t) => `- [${t.status === 'completed' ? 'x' : ' '}] ${t.content}`).join('\n'), status: 'shown' }) }
          break
        }
        if (TASK_LIST_TOOLS.has(e.name)) break // bookkeeping, like TodoWrite: the checklist above the composer is the session's view of it
        const input = e.name === 'Agent' || e.name === 'Task' ? salvage(e.input) : e.input
        const command = commandOf(e.name, e.input)
        const file = editedFile(e.name, e.input)
        const t = target(obj(input))
        const sub = e.name === 'Task' || e.name === 'Agent' ? str(obj(input).subagent_type) : undefined
        const row: ToolRow = { kind: 'tool', seq: e.seq, id: e.id, name: e.name, ...(command ? { command } : {}), ...(file ? { file } : {}), summary: short(command ?? (file ? `Edited ${file}` : sub ? `Subagent ${sub}${t ? `: ${t}` : ''}` : `${e.name}${t ? ` ${t}` : ''}`)), status: 'running', input, ...(e.agent ? { agent: e.agent } : {}), ...(e.parent ? { parent: e.parent } : {}), ...(e.model ? { model: e.model } : {}) }
        byId.set(e.id, row)
        rows.push(row)
        break
      }
      case 'tool_result': {
        const p = plans.get(e.toolUseId)
        if (p) { p.status = e.isError ? 'rejected' : /^Plan proposed/.test(e.tail) ? 'proposed' : 'accepted'; break }
        const r = byId.get(e.toolUseId)
        if (r && isLaunch(r, e.tail) && !e.isError) { r.launched = true; if (e.images?.length) r.images = e.images; const end = ended.get(e.toolUseId); if (end) { r.status = /^(completed|done|finished)$/i.test(end.status) ? 'ok' : 'error'; r.endSeq = end.seq; if (end.summary) r.tail = end.summary }; break } // a background agent only started: it ends with its task_end
        if (r) { r.status = e.isError ? 'error' : 'ok'; r.endSeq = e.seq; if (e.tail) r.tail = e.tail; if (e.cut !== undefined) r.cut = e.cut; if (e.partial) r.partial = true; if (e.images?.length) r.images = e.images }
        break
      }
      case 'task_end': {
        const r = byId.get(e.toolUseId)
        if (!r?.launched) ended.set(e.toolUseId, e)
        if (r && r.launched) { r.status = /^(completed|done|finished)$/i.test(e.status) ? 'ok' : 'error'; r.endSeq = e.seq; if (e.summary) r.tail = e.summary }
        break
      }
      case 'note': {
        if (e.workflow) { rows.push({ kind: 'workflow', seq: e.seq, taskId: e.workflow.taskId, name: e.workflow.name, description: e.workflow.description }); break }
        if (isStatusNote(e)) break // status is a notice and a notification, not chat (older logs still carry the rows)
        // Who sent it is the server's structured `from`, never the wording: a Bot's message must not be drawn as the owner's.
        const m = /^(?:Owner|Bot|Relay|Terminal)( \(queued\))?: ([\s\S]*)$/.exec(e.text)
        if (e.from === 'imported') rows.push({ kind: 'imported', seq: e.seq, text: e.text }) // a line from the native CLI's own history: shown as that, never as something the owner sent here
        else if (e.from === 'owner' && m) {
          const steer = !m[1] && !e.first && busy
          const cut = steer ? [...byId.values()].findLast((r) => r.status === 'running') : undefined
          const row: Extract<Row, { kind: 'owner' }> = { kind: 'owner', seq: e.seq, text: m[2]!, queued: !!m[1], at: e.at, ...(e.cmd ? { cmd: true } : {}), ...(e.first ? { first: true } : {}), ...(steer ? { steer: true } : {}), ...(e.attachments?.length ? { attachments: e.attachments } : {}) }
          const dup = !row.queued && !e.first && held.find((h) => h.queued && h.text === row.text) // the same words, logged again when they went in: one bubble, updated in place
          if (dup) { dup.queued = false; toEnd(rows, dup); break }
          if (row.queued) held.push(row)
          if (cut) steers.set(row, cut)
          rows.push(row)
        }
        else if (e.from === 'terminal' && m) rows.push({ kind: 'typed', seq: e.seq, text: m[2]! }) // reached the TUI some way Tabs did not send it: not claimed as the owner's
        else if (e.from === 'bot' && m) rows.push({ kind: 'bot', seq: e.seq, text: m[2]!, ...(e.botId ? { botId: e.botId } : {}), ...(e.name ? { name: e.name } : {}), ...(e.attachments?.length ? { attachments: e.attachments } : {}) })
        else if (!e.from && TASK_NOTE.test(e.text)) taskRow(rows, e.seq, e.text) // the server logs the whole command or result; the tab shows a line
        else { const d = e.from === 'owner' || e.from === 'bot' ? undefined : dividerOf(e.text); if (d) pushDivider(rows, e.seq, d); else rows.push({ kind: 'note', seq: e.seq, text: e.text, ...(e.ask ? { ask: e.ask, ...(e.attachments ? { attachments: e.attachments } : {}) } : {}) }) }
        break
      }
      case 'mcp_app': rows.push({ kind: 'mcpapp', seq: e.seq, ref: e.ref, title: e.title }); break
      case 'media': rows.push({ kind: 'media', seq: e.seq, items: e.items, ...(e.caption ? { caption: e.caption } : {}) }); break
      case 'result': {
        shown = false
        const row: Extract<Row, { kind: 'turn' }> = { kind: 'turn', seq: e.seq, text: e.failed ? 'Failed' : e.stopped ? 'Stopped' : '', ...(e.failed ? { failed: true } : {}), ...(e.stopped ? (() => { const o = rows.findLast((r) => r.kind === 'owner' && !r.queued); return o ? { retry: (o as Extract<Row, { kind: 'owner' }>).text } : {} })() : {}) }
        const prev = rows.at(-1)
        if (prev?.kind === 'turn') { if (e.stopped || e.failed) rows[rows.length - 1] = row; break } // two results with nothing between (Stop sends a second, zeroed one): one row, the one that says why
        rows.push(row)
        break
      }
      case 'status': {
        seenStatus = true
        busy = e.state === 'running' || e.state === 'waiting' || e.state === 'queued'
        break
      }
      case 'queue': { // the server delivered held messages (one joined message), or gave up on them
        if (e.state === 'withdrawn') { const i = held.findIndex((h) => h.seq === e.of); if (i >= 0) { const [h] = held.splice(i, 1); const r = rows.indexOf(h!); if (r >= 0) rows.splice(r, 1) } break } // the owner took it back (Edit or Remove): the bubble goes
        for (let n = 0; n < e.count; n++) { const h = held.shift(); if (!h) break; if (h.queued) toEnd(rows, h); h.queued = false; if (e.state === 'dropped' && !e.stopped) h.undelivered = true }
        break
      }
    }
  }
  if (seenStatus && !busy && !o.paused) for (const h of held) h.queued = false // an old log, from before the server said so: nothing stays queued once the session is not running
  const live = rows.filter((r): r is Extract<Row, { kind: 'task' }> => r.kind === 'task' && !!r.running) // one status line that updates in place, at the foot of the turn
  if (live.length > 1) { for (const r of live.slice(0, -1)) rows.splice(rows.indexOf(r), 1); const l = live.at(-1)!; l.text = `${l.text} (+${live.length - 1} more tasks running)` }
  for (const [row, t] of steers) { if (t.status === 'error') row.cut = short(t.summary, 60); else if (t.status === 'running') row.waiting = true; else row.after = short(t.summary, 60) }
  if (seenStatus && !busy) for (let i = rows.length - 1; i >= 0; i--) { const r = rows[i]!; if (r.kind === 'task' && r.running) rows.splice(i, 1) } // a task of a session that stopped is not running
  // A plan an engine did not wait on is answered once the owner has written after it.
  rows.forEach((r, i) => { if (r.kind === 'plan' && r.status === 'proposed' && rows.slice(i + 1).some((x) => x.kind === 'owner')) r.status = 'answered' }) // a Bot's message is not the owner's answer
  return rows
}

/** One checklist item, in Claude's TodoWrite shape (Codex and ACP plans are mapped to it by the server). */
export type Todo = { content: string; status: 'pending' | 'in_progress' | 'completed'; activeForm?: string }
export function todosFrom(input: unknown): Todo[] {
  const a = obj(input).todos
  if (!Array.isArray(a)) return []
  return a.slice(0, 50).flatMap((t): Todo[] => {
    const x = obj(t)
    const content = str(x.content)
    return content ? [{ content, status: x.status === 'in_progress' || x.status === 'completed' ? x.status : 'pending', ...(str(x.activeForm) ? { activeForm: str(x.activeForm)! } : {}) }] : []
  })
}
/** Claude Code's task-list tools (they replaced TodoWrite): bookkeeping the checklist shows, so they are not transcript rows. `Task` (a subagent) and TaskOutput/TaskStop (background work) are not among them. */
export const TASK_LIST_TOOLS: ReadonlySet<string> = new Set(['TaskCreate', 'TaskUpdate', 'TaskList', 'TaskGet'])
/**
 * The task list built from TaskCreate and TaskUpdate calls in order. A create's id is in its result ("Task #3 created"); until that arrives it is the next number.
 * An update names its task by `taskId`; status `deleted` removes it.
 */
function taskTodos(events: CodeEvent[], from: number): Todo[] {
  const items: { id: string; todo: Todo }[] = []
  const created = new Map<string, { id: string; todo: Todo }>()
  let n = 0
  for (let i = from; i < events.length; i++) {
    const e = events[i]!
    if (e.kind === 'tool_result') { const it = created.get(e.toolUseId), m = /Task #(\d+)/.exec(e.tail); if (it && m && !e.isError) { it.id = m[1]!; n = Math.max(n, Number(m[1])) } else if (it && e.isError) items.splice(items.indexOf(it), 1); continue }
    if (e.kind !== 'tool_use' || e.agent) continue
    const x = obj(e.input)
    if (e.name === 'TaskCreate') {
      const content = str(x.subject) ?? str(x.description)
      if (!content) continue
      const it = { id: String(++n), todo: { content, status: 'pending' as const, ...(str(x.activeForm) ? { activeForm: str(x.activeForm)! } : {}) } }
      items.push(it); created.set(e.id, it)
    } else if (e.name === 'TaskUpdate') {
      const at = items.findIndex((it) => it.id === String(x.taskId ?? ''))
      if (at < 0) continue
      if (x.status === 'deleted') { items.splice(at, 1); continue }
      const cur = items[at]!.todo
      items[at]!.todo = { ...cur, ...(x.status === 'pending' || x.status === 'in_progress' || x.status === 'completed' ? { status: x.status } : {}), ...(str(x.subject) ? { content: str(x.subject)! } : {}), ...(str(x.activeForm) ? { activeForm: str(x.activeForm)! } : {}) }
    }
  }
  return items.slice(0, 50).map((it) => it.todo)
}
/** The live checklist: the session's own latest TodoWrite, or the task list it has built since with TaskCreate / TaskUpdate (a subagent's list is its own). */
export function todosOf(events: CodeEvent[]): Todo[] {
  let write = -1, task = -1
  for (let i = events.length - 1; i >= 0 && (write < 0 || task < 0); i--) {
    const e = events[i]!
    if (e.kind !== 'tool_use' || e.agent) continue
    if (write < 0 && e.name === 'TodoWrite') write = i
    if (task < 0 && (e.name === 'TaskCreate' || e.name === 'TaskUpdate')) task = i
  }
  if (task > write) return taskTodos(events, write + 1)
  return write >= 0 ? todosFrom((events[write] as Extract<CodeEvent, { kind: 'tool_use' }>).input) : []
}
/** "2 of 5 done" plus the item in progress, for the checklist's collapsed line. */
export function todoSummary(todos: Todo[]): { done: number; total: number; current?: string } {
  const cur = todos.find((t) => t.status === 'in_progress')
  return { done: todos.filter((t) => t.status === 'completed').length, total: todos.length, ...(cur ? { current: cur.activeForm ?? cur.content } : {}) }
}

/** The text of the latest plan an engine proposed (Claude's ExitPlanMode, Codex's plan item). */
export function lastPlanText(events: CodeEvent[]): string | undefined {
  for (let i = events.length - 1; i >= 0; i--) { const e = events[i]!; if (e.kind === 'tool_use' && e.name === 'ExitPlanMode') return str(obj(e.input).plan) }
  return undefined
}

/** The rows the transcript draws: a pending plan row is hidden only while the session waits on that very plan (the ask at the foot of the tab shows it); one nobody waits on stays, as not answered. `waitingPlan` = the waiting call's id, or '*' when the id is unknown (the latest plan). */
export function drawable(rows: Row[], waitingPlan: string | undefined): Row[] {
  const last = rows.findLast((r): r is PlanRow => r.kind === 'plan')?.id
  return rows.filter((r) => !(r.kind === 'plan' && r.status === 'pending' && waitingPlan !== undefined && (waitingPlan === '*' ? r.id === last : r.id === waitingPlan)))
}

/** The plan of the ExitPlanMode call `toolUseId` (the one the session waits on), not the newest: a later call must not stand in for it. */
export function planTextFor(events: CodeEvent[], toolUseId: string | undefined): string | undefined {
  if (!toolUseId) return undefined
  const e = events.find((x) => x.kind === 'tool_use' && x.name === 'ExitPlanMode' && x.id === toolUseId)
  return e && e.kind === 'tool_use' ? str(obj(e.input).plan) : undefined
}

/** The plan the session waits on (a Claude ExitPlanMode ask): its approval id, so an answer names the ask it saw. */
export const planAskId = (s: Pick<CodeSession, 'waiting'>): string | undefined => (s.waiting?.kind === 'approval' && s.waiting.toolName === 'ExitPlanMode' ? s.waiting.approvalId : undefined)

/** Queue count after new events: the server's `queue` events say how many it delivered or dropped; the count then follows its own number on the next read. */
export const queueAfter = (queued: number, events: CodeEvent[]): number => Math.max(0, events.reduce((n, e) => (e.kind === 'queue' ? n - e.count : n), queued))

/** The gate's own approval entry, as the tab's card shows it: the command or change is the card's inline preview (above the Details that hold the worker-written intent), bidi marks are visible. Nothing here comes from the shorter wait record. */
export function approvalView(a: Approval): Approval {
  // The raw command is the card's preview. The server's derived lines (where it runs, `Steps:`) are shown apart from it, under Details.
  const command = visible(a.command ?? a.detail ?? '').trim()
  const derived = a.command !== undefined ? visible(a.detail ?? '').trim() : ''
  const summary = visible(a.summary)
  const presentation = a.presentation ?? { title: visible(a.title), summary, ...(command || derived ? { fields: [...(command ? [{ label: /(^|\.)Bash$/.test(a.toolName ?? '') ? 'Command' : 'Change', value: command }] : []), ...(derived ? [{ label: 'Details', value: derived }] : [])] } : {}) }
  return { ...a, title: visible(a.title), summary, ...(a.intent ? { intent: visible(a.intent) } : {}), detail: a.presentation ? a.detail : '', presentation } as Approval
}

/** A run of consecutive tool rows, for the collapsible "Ran 3 commands, edited 2 files" header. */
export function summarize(tools: ToolRow[]): string {
  const cmds = tools.filter((t) => t.command).length
  const edits = new Set(tools.filter((t) => t.file).map((t) => t.file)).size
  const other = tools.length - cmds - tools.filter((t) => t.file).length
  const n = (k: number, one: string, many = `${one}s`) => `${k} ${k === 1 ? one : many}`
  return [cmds && `Ran ${n(cmds, 'command')}`, edits && `${cmds ? 'edited' : 'Edited'} ${n(edits, 'file')}`, other > 0 && `${cmds || edits ? 'used' : 'Used'} ${n(other, 'other tool', 'other tools')}`].filter(Boolean).join(', ')
}
