import type { CodeEvent, CodeTask } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { redactSecrets } from '../../redact.js'
import { runningTasks } from './sdkmsgs.js'
import { addEvent, events, type Rec } from './store.js'

/** What a dead process took with it, kept on the record until the worker has been told: the turn it cut, the calls that had no answer, the background work that will never report. */
export interface CutOff { cause: 'restart' | 'crash'; turn?: true; calls?: string[]; work?: { kind: string; label: string }[] }

const MAX = 10
const flat = (t: string, n: number): string => { const one = redactSecrets(t).replace(/[<>]/g, ' ').replace(/\s+/g, ' ').trim(); return one.length > n ? `${one.slice(0, n - 1)}…` : one }
/** Calls that change nothing need no check before they run again. */
const READS = new Set(['Read', 'Grep', 'Glob', 'LS', 'WebFetch', 'WebSearch', 'TodoWrite', 'TaskList', 'TaskGet', 'TaskOutput', 'BashOutput', 'ToolSearch', 'AskUserQuestion', 'ExitPlanMode'])

const kindOf = (t: CodeTask): string => (t.workflow !== undefined ? 'workflow' : /bash|shell|command/i.test(t.kind ?? '') ? 'shell' : /agent/i.test(t.kind ?? '') ? 'subagent' : /monitor/i.test(t.kind ?? '') ? 'monitor' : 'task')
/** Not what a call waited for: that call is named itself (`calls`). */
export const lostWork = (s: Pick<Rec, 'tasks'>): NonNullable<CutOff['work']> => runningTasks(s).filter((t) => !t.foreground).map((t) => { const kind = kindOf(t); return { kind, label: `${flat(t.description, 160)} (id ${flat(t.id, 60)})` } })

/** Every call of the dead process still without an answer. */
export function openCalls(evs: readonly CodeEvent[]): Extract<CodeEvent, { kind: 'tool_use' }>[] {
  const open = new Map<string, Extract<CodeEvent, { kind: 'tool_use' }>>()
  for (const e of evs) {
    if (e.kind === 'tool_use') open.set(e.id, e)
    else if (e.kind === 'tool_result') open.delete(e.toolUseId)
    else if (e.kind === 'result') open.clear() // the turn they belong to is over
  }
  return [...open.values()]
}
const callLabel = (e: Extract<CodeEvent, { kind: 'tool_use' }>): string => {
  const i = (e.input && typeof e.input === 'object' ? e.input : {}) as Record<string, unknown>
  const what = [i.command, i.file_path, i.path, i.description, i.url].find((x): x is string => typeof x === 'string' && !!x.trim())
  return flat(what ? `${e.name}: ${what}` : e.name, 200)
}

/** Records what died with the process and closes its open calls in the transcript, so none reads as running when the session goes on. Call before the tasks are settled. */
export function noteCut(ctx: Ctx, s: Rec, cause: CutOff['cause'], turn: boolean): void {
  const open = turn ? openCalls(events(ctx, s.id, 0, 5000)) : []
  for (const e of open) addEvent(ctx, s.id, { kind: 'tool_result', toolUseId: e.id, tail: cause === 'restart' ? 'Cut off by a restart' : 'Cut off: the process ended', isError: true })
  const calls = [...(s.cutOff?.calls ?? []), ...open.filter((e) => !e.agent && !e.parent && !READS.has(e.name)).map(callLabel)]
  const work = [...(s.cutOff?.work ?? []), ...lostWork(s)]
  if (!turn && !work.length) return
  s.cutOff = { cause, ...(turn || s.cutOff?.turn ? { turn: true as const } : {}), ...(calls.length ? { calls: calls.slice(-MAX) } : {}), ...(work.length ? { work: work.slice(-MAX * 2) } : {}) }
}

const list = (xs: string[]): string => [...xs.slice(0, MAX).map((x) => `- ${x}`), ...(xs.length > MAX ? [`- and ${xs.length - MAX} more`] : [])].join('\n')
/** What the worker reads with its next message. */
export function cutNote(c: CutOff): string {
  const what = c.cause === 'restart' ? 'the Tabs server restarted' : 'your process ended'
  const parts: string[] = []
  if (c.turn) parts.push(`Your last turn was cut short because ${what}. A command or other action it started may have finished, or may still be running. Before you repeat one that changes state, check that it did not take effect and is not still running; if you cannot tell, say so instead of repeating it.`)
  if (c.calls?.length) parts.push(`These calls had not answered yet:\n${list(c.calls)}`)
  if (c.work?.length) parts.push(`This background work was stopped because ${what}. It will not report back by itself, so start again what you still need and wait for its result:\n${list(c.work.map((w) => `${w.kind}: ${w.label}`))}`)
  return `<boathouse>\n${parts.join('\n\n')}\n</boathouse>`
}
/** Work a turn was waiting to hear from. A shell alone (a dev server left running) does not wake an idle session: it is named with the next message. */
export const awaited = (c: CutOff | undefined): boolean => !!c?.work?.some((w) => w.kind !== 'shell')

/** The transcript's own row for how a restart ended for this session (the desktop's dividerOf draws it). */
export function restartRow(ctx: Ctx, s: Rec, how: string): void { addEvent(ctx, s.id, { kind: 'note', text: `Interrupted by a restart: ${how}` }) }
export function workRow(ctx: Ctx, s: Rec): void { const n = s.cutOff?.work?.length ?? 0; if (n) addEvent(ctx, s.id, { kind: 'note', text: `Background work stopped by a restart: ${n} task${n === 1 ? '' : 's'}` }) }
