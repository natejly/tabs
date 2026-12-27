import type { CodeTask } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { redactSecrets } from '../../redact.js'
import { setNotice } from './notice.js'
import { addEvent, env as clock, type Rec } from './store.js'

/**
 * Every SDK message the runner's main loop does not handle itself (it does init, assistant, user, tool_progress, result, active_goal and stream_event) lands here:
 * compaction, local slash-command output, API retries, rate limits, notifications, background tasks and subagents, status, hooks, Claude Code's own denials,
 * model refusals, prompt suggestions, sign-in status and conversation resets. Anything this file does not know yet becomes a visible note, so a new SDK type
 * shows up without a code change. Returns true when the record changed and should be saved.
 */
export type Loose = Record<string, unknown> & { type: string; subtype?: string }
export interface MsgIo { /** Re-ask the live session what it offers (its commands changed). */ discover(): void; /** Did the Monitor tool make this call? Its task arrives as a plain local_bash. */ monitor?(toolUseId: string): boolean }

const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
/** Handled without a row: derived elsewhere (state, progress, the hook's own answer) or too chatty to show. */
export const QUIET = new Set(['session_state_changed', 'thinking_tokens', 'control_request_progress', 'hook_started', 'hook_progress', 'worker_shutting_down', 'files_persisted', 'memory_recall', 'plugin_install'])
const TASK_DONE = /^(completed|done|finished|stopped|failed|killed|cancel+ed|error)$/i
const taskOn = (v: unknown): boolean => typeof v === 'string' && !TASK_DONE.test(v)

/** Finished tasks go first when the list is full: a running one that fell off could no longer be seen or stopped. */
const MAX_TASKS = 30, MAX_LIVE = 200
function trimTasks(list: CodeTask[]): void {
  for (let i = 0; list.length > MAX_TASKS && i < list.length;) { if (TASK_DONE.test(list[i]!.status)) list.splice(i, 1); else i++ }
  if (list.length > MAX_LIVE) list.splice(0, list.length - MAX_LIVE)
}

const note = (ctx: Ctx, s: Rec, text: string): void => void addEvent(ctx, s.id, { kind: 'note', text: redactSecrets(text) })
/** A task's own words as the record keeps them: a command without a description is described by itself, keys and all. Hidden before the cut, which could leave half a key no rule knows. */
const words = (ctx: Ctx, v: unknown, max: number): string => redactSecrets(ctx.vault?.scrubAll?.(str(v)) ?? str(v)).replace(/\s+/g, ' ').slice(0, max)

/** A background task or subagent run (task_* messages, the Task hooks): kept on the record for the tab's task list. */
export function taskOf(ctx: Ctx, s: Rec, x: Loose, io?: Pick<MsgIo, 'monitor'>): boolean {
  const id = str(x.task_id)
  if (!id) return false
  const list: CodeTask[] = (s.tasks ??= [])
  let t = list.find((y) => y.id === id)
  if (!t) { t = { id, description: words(ctx, str(x.description) || str(x.summary) || str(x.prompt) || str(x.task_type), 200) || 'Background task', status: 'running', ...(str(x.task_type) ? { kind: str(x.task_type) } : {}), startedAt: clock.now(), at: clock.now() }; list.push(t); trimTasks(list) }
  else if (x.subtype !== 'task_notification' && TASK_DONE.test(t.status) && (x.subtype === 'task_started' || taskOn(x.status))) { t.status = 'running'; t.startedAt = clock.now() } // the same id runs again (a resumed agent)
  const patch = obj(x.patch), back = x.is_backgrounded ?? patch.is_backgrounded
  if (back === false) t.foreground = true
  else if (back === true) delete t.foreground
  if (x.ambient === true || x.skip_transcript === true) t.ambient = true
  else if (x.ambient === false) delete t.ambient
  if ((str(x.workflow_name) || str(x.task_type) === 'local_workflow') && !t.workflow) t.workflow = words(ctx, x.workflow_name, 80)
  if (str(x.parent_task_id) && !t.parentId) t.parentId = str(x.parent_task_id)
  // ponytail: the SDK gives an agent a workflow script launches no parent_task_id; one with no parent and no launching tool call, while exactly one workflow runs, is that workflow's. Two workflows at once leave it ungrouped.
  else if (x.subtype === 'task_started' && str(x.task_type) === 'local_agent' && !str(x.tool_use_id) && !t.parentId) {
    const wf = list.filter((y) => y.workflow !== undefined && !TASK_DONE.test(y.status))
    if (wf.length === 1) t.parentId = wf[0]!.id
  }
  if (str(x.tool_use_id) && !t.toolUseId) t.toolUseId = str(x.tool_use_id)
  if (t.toolUseId && io?.monitor?.(t.toolUseId)) t.monitor = true
  if (x.subtype === 'task_notification') {
    t.status = str(x.status) || 'completed'
    if (t.toolUseId) addEvent(ctx, s.id, { kind: 'task_end', toolUseId: t.toolUseId, status: t.status, summary: redactSecrets(str(x.summary)).slice(0, 2000) })
    note(ctx, s, `Task ${t.status}: ${t.description}${x.summary && words(ctx, x.summary, 200) !== t.description ? ` (${words(ctx, x.summary, 300)})` : ''}`)
  } else if (x.subtype === 'task_started' && t.workflow !== undefined) void addEvent(ctx, s.id, { kind: 'note', text: redactSecrets(`Workflow started: ${t.workflow || t.description}`), workflow: { taskId: id, name: t.workflow, description: redactSecrets(t.description).slice(0, 200), ...(t.toolUseId ? { toolUseId: t.toolUseId } : {}) } })
  else if (x.subtype === 'task_started') note(ctx, s, `Task started: ${t.description}`)
  else if (typeof x.status === 'string') t.status = x.status
  t.at = clock.now()
  return true
}
/** End every task still running without a note: its process is gone (finish, boot, a fresh start) or the SDK's replace-list no longer has it. The tab's "N agents running" settles from the task_end each one logs. */
export function settleTasks(ctx: Ctx, s: Rec, status: string, only?: (t: CodeTask) => boolean): boolean {
  let any = false
  for (const t of s.tasks ?? []) {
    if (TASK_DONE.test(t.status) || (only && !only(t))) continue
    t.status = status; any = true
    if (t.toolUseId) addEvent(ctx, s.id, { kind: 'task_end', toolUseId: t.toolUseId, status, summary: '' })
  }
  return any
}
export const runningTasks = (s: Pick<Rec, 'tasks'>): CodeTask[] => (s.tasks ?? []).filter((t) => !TASK_DONE.test(t.status))

/** Any message this file does not know yet, as a session note (type, subtype and a short look at the rest). */
export function unknownMsg(ctx: Ctx, s: Rec, x: Loose): void {
  const { type, subtype, uuid: _u, session_id: _s, ...rest } = x
  note(ctx, s, `Claude Code ${type}${subtype ? `/${subtype}` : ''}: ${(JSON.stringify(rest) ?? '').slice(0, 300)}`)
}

function system(ctx: Ctx, s: Rec, x: Loose, io: MsgIo): boolean {
  const sub = x.subtype ?? ''
  const n = (t: string) => note(ctx, s, t)
  switch (sub) {
    case 'compact_boundary': { const c = obj(x.compact_metadata); n(`Conversation compacted (${str(c.trigger) || 'auto'}): ${num(c.pre_tokens) ?? '?'} → ${num(c.post_tokens) ?? '?'} tokens`); if (s.context) { const post = num(c.post_tokens); if (post === undefined) delete s.context; else s.context = { ...omitBreakdown(s.context), tokens: post, pct: s.context.max ? Math.round((post / s.context.max) * 100) : s.context.pct } }; return true }
    case 'local_command_output': addEvent(ctx, s.id, { kind: 'text', text: str(x.content).slice(0, 20_000) }); return false // a typed /context, /usage, /cost: its output is the reply
    case 'api_retry': { const secs = Math.round((num(x.retry_delay_ms) ?? 0) / 1000); s.step = `Retrying the API (${num(x.attempt) ?? '?'}/${num(x.max_retries) ?? '?'})`; n(`API retry ${num(x.attempt) ?? '?'}/${num(x.max_retries) ?? '?'}${x.error_status ? ` after HTTP ${x.error_status}` : ''}${secs ? `; next try in ${secs}s` : ''}`); return true }
    case 'notification': n(`Claude Code: ${str(x.text).slice(0, 1000)}`); return false
    case 'informational': if (x.level !== 'info' && str(x.content)) n(str(x.content).slice(0, 2000)); return false
    case 'task_started': case 'task_updated': case 'task_notification': case 'task_progress': return taskOf(ctx, s, x, io)
    case 'background_tasks_changed': {
      const tasks = Array.isArray(x.tasks) ? (x.tasks as Loose[]) : undefined
      if (!tasks) return false
      for (const t of tasks) taskOf(ctx, s, { type: 'system', subtype: 'task_updated', task_id: str(t.task_id) || str(t.id), description: str(t.description), status: str(t.status) || 'running', task_type: str(t.task_type) || str(t.type), parent_task_id: str(t.parent_task_id), is_backgrounded: true, ambient: t.ambient === true })
      const live = new Set(tasks.map((t) => str(t.task_id) || str(t.id)))
      settleTasks(ctx, s, 'stopped', (t) => !live.has(t.id) && !t.foreground) // REPLACE semantics: "every live background task after the change", so one missing from it has ended. Work a call waits for is never in it: its own notification ends it, or its turn (runner.ts settleForeground)
      return true
    }
    case 'status': {
      if (typeof x.permissionMode === 'string') s.ccMode = x.permissionMode
      if (x.status === 'compacting') { s.step = 'Compacting the conversation'; n('Compacting the conversation') }
      if (x.compact_result === 'failed') n(`Compaction failed${x.compact_error ? `: ${str(x.compact_error)}` : ''}`)
      return true
    }
    case 'hook_response': if (x.outcome !== 'success') n(`Hook ${str(x.hook_name)} (${str(x.hook_event)}) ${str(x.outcome)}${x.stderr ? `: ${str(x.stderr).slice(0, 300)}` : ''}`); return false
    case 'permission_denied': n(`Claude Code denied ${str(x.tool_name)}${x.decision_reason ? ` (${str(x.decision_reason)})` : ''}`); return false
    case 'model_refusal_fallback': n(`The model refused; Claude Code ${x.direction === 'revert' ? 'went back to' : 'retried with'} the fallback model`); return false
    case 'model_refusal_no_fallback': n('The model refused, and no fallback model is set'); return false
    case 'commands_changed': io.discover(); return false
    case 'elicitation_complete': if (s.elicit) { delete s.elicit; return true } return false
    case 'mirror_error': n(`Claude Code could not save the session transcript: ${str(x.error).slice(0, 300)}`); return false
    case 'tool_use_summary': return false
    default:
      if (QUIET.has(sub)) return false
      unknownMsg(ctx, s, x)
      return false
  }
}

/** One message `handle()` passed on. */
export function otherMessage(ctx: Ctx, s: Rec, x: Loose, io: MsgIo): boolean {
  if (x.type === 'system') return system(ctx, s, x, io)
  switch (x.type) {
    case 'rate_limit_event': {
      const i = obj(x.rate_limit_info)
      const status = str(i.status) || 'allowed'
      s.rateLimit = { status, ...(str(i.rateLimitType) ? { kind: str(i.rateLimitType) } : {}), ...(num(i.resetsAt) ? { resetsAt: num(i.resetsAt)! < 1e12 ? num(i.resetsAt)! * 1000 : num(i.resetsAt)! } : {}), ...(num(i.utilization) !== undefined ? { utilization: num(i.utilization)! } : {}) }
      // the record's `rateLimit` is what the tab shows (its own status line): no transcript row
      return true
    }
    case 'prompt_suggestion': s.suggestion = str(x.suggestion).slice(0, 500); return true
    case 'auth_status': if (x.error) setNotice(ctx, s, { kind: 'info', text: `Claude Code sign-in: ${str(x.error).slice(0, 300)}` }); else if (x.isAuthenticating) s.step = 'Signing in to Claude'; return true
    case 'conversation_reset': note(ctx, s, `Conversation cleared${x.reason ? ` (${str(x.reason)})` : ''}: earlier turns are no longer in Claude's context`); return false
    case 'tool_use_summary': return false
    default: unknownMsg(ctx, s, x); return false
  }
}

/** A compaction makes the `/context` categories stale; the next getContextUsage() brings new ones. */
const omitBreakdown = ({ breakdown: _b, ...rest }: NonNullable<Rec['context']>): NonNullable<Rec['context']> => rest
