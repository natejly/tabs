import { SETTINGS_PATHS, type CodeEvent, type OutsideAgent } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import type { targetOf } from '../../gateapi.js'
import { MAX_ACTIVE_ROUTINES } from '../../tools/routines.js'
import { setFlag } from './flags.js'
import { commandRefusal } from './goal.js'
import { listGroups, setGroup } from './groups.js'
import { switchModel, EFFORTS, type Effort } from './modelswitch.js'
import { moveSession } from './move.js'
import { save } from './runner.js'
import { config, events, type Rec } from './store.js'
import { setTags } from './tags.js'

/**
 * The outside agent's other tools (T3 thread tools): organize, configure, queue, transfer, scheduled tasks and a milestone stream. Each needs its own switch on the token
 * (all off by default; Settings > Outside agents). What it may touch is only what `env.pick` returns: sessions this token started.
 */
export interface Env {
  ctx: Ctx
  a: OutsideAgent
  who: string
  label: string
  pick(id: unknown): Rec
  fresh(s: Rec): Rec
  t: ReturnType<typeof targetOf>
  signal: AbortSignal
  touched: { sessionId?: string }
  oneLine(e: CodeEvent): string
  safe(s: string): string
  untrusted(id: string, s: string): string
  /** The owner's card, for what this agent may not do alone. Throws with the owner's reason when refused. */
  ask(o: { toolName: string; title: string; summary: string; detail: string; input: Record<string, unknown> }): Promise<void>
}

const S = (description: string) => ({ type: 'string', description })
export const MORE_TOOLS = [
  { name: 'organize_session', description: 'Pin, settle, tag or group a session this agent started. Needs the "organize" switch. group is a group id or name from list_groups, or "" to remove it.', inputSchema: { type: 'object', required: ['session'], properties: { session: S('Session id'), pinned: { type: 'boolean' }, settled: { type: 'boolean', description: 'Put away (a running session cannot be settled)' }, tags: { type: 'array', items: { type: 'string' }, maxItems: 16 }, group: S('Group id or name; "" for none') } } },
  { name: 'list_groups', description: 'The owner\'s session groups (id · name).', inputSchema: { type: 'object', properties: {} } },
  { name: 'configure_session', description: "Change a session's model and/or effort (Claude Code and Codex). Needs the \"configure\" switch.", inputSchema: { type: 'object', required: ['session'], properties: { session: S('Session id'), model: S('Model id'), effort: { type: 'string', enum: [...EFFORTS] } } } },
  { name: 'list_queue', description: "Messages this agent sent that a busy session is still holding (number · text).", inputSchema: { type: 'object', required: ['session'], properties: { session: S('Session id') } } },
  { name: 'edit_queued', description: 'Replace the words of one held message (by its number in list_queue), or remove it with an empty prompt.', inputSchema: { type: 'object', required: ['session', 'number'], properties: { session: S('Session id'), number: { type: 'number' }, prompt: S('New words; empty removes it') } } },
  { name: 'transfer_session', description: "Move a session to the Tabs server of the computer it runs on (the owner approves on a card). Needs the \"transfer\" switch.", inputSchema: { type: 'object', required: ['session'], properties: { session: S('Session id') } } },
  { name: 'session_events', description: 'Milestones of one session after a cursor (status changes, finished turns with their result, background tasks, files and views sent to the owner): seq · text. Pass the last seq back as `after`. waitSec (at most 60) holds the call until something new happens.', inputSchema: { type: 'object', required: ['session'], properties: { session: S('Session id'), after: { type: 'number' }, waitSec: { type: 'number' } } } },
  { name: 'schedule_task', description: 'Create a scheduled task: a prompt that starts a new coding session in a repo, on a cron schedule (5 fields, at most every 15 minutes) or once. Needs the "routines" switch and the owner\'s agentSchedules setting; the owner approves each one on a card.', inputSchema: { type: 'object', required: ['name', 'prompt', 'repo'], properties: { name: S('Short name'), prompt: S('What to do each run'), repo: S('Repo id or name'), cron: S('Cron expression, e.g. "0 9 * * 1-5"'), onceAt: S('ISO time, for a one-off') } } },
  { name: 'list_scheduled_tasks', description: 'The scheduled tasks this agent made.', inputSchema: { type: 'object', properties: {} } },
  { name: 'delete_scheduled_task', description: 'Delete a scheduled task this agent made.', inputSchema: { type: 'object', required: ['id'], properties: { id: S('Task id') } } },
  { name: 'run_scheduled_task_now', description: 'Run a scheduled task this agent made right now.', inputSchema: { type: 'object', required: ['id'], properties: { id: S('Task id') } } },
] as const
export const MORE_NAMES: readonly string[] = MORE_TOOLS.map((t) => t.name)
/** Tools that only read: they need no switch. */
export const MORE_READS: readonly string[] = ['list_groups', 'list_queue', 'session_events', 'list_scheduled_tasks']

const opt = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined)
const off = (what: string): Error => new Error(`This agent may not ${what}. The owner can allow it in ${SETTINGS_PATHS.outsideAgents}.`)
/** Milestones: what changes the picture, not each tool call. */
export const MILESTONES: ReadonlySet<CodeEvent['kind']> = new Set(['status', 'result', 'task_end', 'media', 'mcp_app', 'rewind'])

export async function runMore(e: Env, name: string, args: Record<string, unknown>): Promise<string> {
  const { ctx, a } = e
  const sc = a.scopes
  switch (name) {
    case 'list_groups': { const g = listGroups(ctx); return g.length ? g.map((x) => `${x.id} · ${e.safe(x.name)}`).join('\n') : 'No groups.' }
    case 'organize_session': {
      if (!sc.organize) throw off('organize sessions')
      const s = e.pick(args.session)
      e.touched.sessionId = s.id
      const done: string[] = []
      if (typeof args.pinned === 'boolean') { setFlag(ctx, s.id, 'pinned', args.pinned); done.push(args.pinned ? 'pinned' : 'unpinned') }
      if (typeof args.settled === 'boolean') { setFlag(ctx, s.id, 'settled', args.settled); done.push(args.settled ? 'settled' : 'brought back') }
      if (Array.isArray(args.tags)) { const r = setTags(ctx, s.id, args.tags); done.push(`tags: ${(r.tags ?? []).join(', ') || 'none'}`) }
      if (typeof args.group === 'string') {
        const w = args.group.trim()
        const g = w ? listGroups(ctx).find((x) => x.id === w || x.name.toLowerCase() === w.toLowerCase()) : undefined
        if (w && !g) throw new Error(`No group "${e.safe(w).slice(0, 60)}" (list_groups shows them).`)
        setGroup(ctx, s.id, g?.id ?? null)
        done.push(g ? `group: ${e.safe(g.name)}` : 'ungrouped')
      }
      if (!done.length) throw new Error('Nothing to change: give pinned, settled, tags or group.')
      return `"${e.safe(s.title)}": ${done.join('; ')}.`
    }
    case 'configure_session': {
      if (!sc.configure) throw off('change a session\'s model or effort')
      const s = e.pick(args.session)
      e.touched.sessionId = s.id
      const model = opt(args.model), effort = opt(args.effort)
      if (model && !/^[A-Za-z0-9][\w.:/[\]-]{0,99}$/.test(model)) throw new Error('"model" must be a model id.')
      if (effort && !(EFFORTS as readonly string[]).includes(effort)) throw new Error(`"effort" must be one of ${EFFORTS.join(', ')}`)
      const r = await switchModel(ctx, e.fresh(s), { ...(model ? { model } : {}), ...(effort ? { effort: effort as Effort } : {}) })
      return `Set ${[r.model && `model ${r.model}`, r.effort && `effort ${r.effort}`].filter(Boolean).join(', ')} (${r.applied === 'now' ? 'now' : 'from the next turn'}).`
    }
    case 'list_queue': {
      const s = e.fresh(e.pick(args.session))
      return held(s, e.who).map((m, i) => `${i + 1} · ${e.untrusted(s.id, m.text.slice(0, 300))}`).join('\n') || 'Nothing of this agent\'s is waiting.'
    }
    case 'edit_queued': {
      if (!sc.message) throw off('message sessions')
      const s = e.fresh(e.pick(args.session))
      e.touched.sessionId = s.id
      const mine = held(s, e.who), n = Number(args.number), m = Number.isInteger(n) ? mine[n - 1] : undefined
      if (!m) throw new Error('No such waiting message (list_queue numbers them). It may already have been sent.')
      const words = typeof args.prompt === 'string' ? args.prompt.trim() : ''
      const cmd = words ? commandRefusal(words) : undefined
      if (cmd) throw new Error(`Not changed: ${cmd}`)
      if (words.length > 20_000) throw new Error('The message is longer than 20000 characters.')
      const at = s.held!.indexOf(m)
      if (words) s.held![at] = { ...m, text: words }; else s.held!.splice(at, 1)
      if (!s.held!.length) delete s.held
      save(ctx, s)
      return words ? 'Replaced.' : 'Removed.'
    }
    case 'transfer_session': {
      if (!sc.transfer) throw off('transfer sessions')
      const s = e.pick(args.session)
      e.touched.sessionId = s.id
      await e.ask({ toolName: 'outside_agent.transfer_session', title: 'Outside agent: move a session', summary: `${e.label} wants to move "${s.title}" to the Tabs server of the computer it runs on`, detail: 'The session stops, its record and transcript go to that server, and it leaves this one.', input: { session: s.id } })
      const r = await moveSession(ctx, s.id, e.who)
      return `Moved "${e.safe(s.title)}" to ${e.safe(r.machine)}. It is no longer listed here.`
    }
    case 'session_events': {
      const s = e.pick(args.session)
      let after = Math.max(0, Math.floor(Number(args.after) || 0))
      const end = Date.now() + Math.min(Math.max(Number(args.waitSec) || 0, 0), 60) * 1000
      for (;;) {
        const got = events(ctx, s.id, after, 500)
        const hit = got.filter((x) => MILESTONES.has(x.kind))
        if (hit.length || Date.now() >= end || e.signal.aborted) {
          const cursor = got.length ? got[got.length - 1]!.seq : after
          return hit.length ? [`cursor ${cursor}`, ...hit.map((x) => e.untrusted(s.id, `${x.seq} · ${e.oneLine(x)}`))].join('\n') : `cursor ${cursor}\nNo new milestones.`
        }
        after = got.length ? got[got.length - 1]!.seq : after // skip past non-milestones, so a long poll does not re-read them
        await new Promise<void>((r) => { const t = setTimeout(done, 1000); function done() { e.signal.removeEventListener('abort', done); clearTimeout(t); r() } e.signal.addEventListener('abort', done, { once: true }) })
      }
    }
    default: return schedule(e, name, args)
  }
}

const held = (s: Rec, who: string) => (s.held ?? []).filter((m) => m.from === 'bot' && m.botId === who)

// ---- scheduled tasks ----
const mineTasks = (e: Env) => e.ctx.scheduler.list(e.t.agent.id).filter((r) => r.createdBySession === e.who)

async function schedule(e: Env, name: string, a: Record<string, unknown>): Promise<string> {
  const { ctx } = e
  const line = (r: ReturnType<typeof mineTasks>[number]) => `${r.id} · ${e.safe(r.name)} · ${r.state} · ${r.trigger.kind === 'cron' ? r.trigger.cron : r.trigger.kind === 'once' ? new Date(r.trigger.at).toISOString() : r.trigger.kind} · ${r.code?.repoId ?? ''}`
  if (name === 'list_scheduled_tasks') { const l = mineTasks(e); return l.length ? l.map(line).join('\n') : 'No scheduled tasks made by this agent.' }
  if (!e.a.scopes.routines) throw off('schedule tasks')
  if (!ctx.settings.get().agentSchedules) throw new Error('Scheduling from agents is off. The owner can turn it on in Settings.')
  const own = () => { const id = opt(a.id); const r = mineTasks(e).find((x) => x.id === id); if (!r) throw new Error('No such scheduled task among the ones this agent made (list_scheduled_tasks shows them).'); return r }
  if (name === 'delete_scheduled_task') { const r = own(); ctx.scheduler.remove(r.id); return `Deleted "${e.safe(r.name)}".` }
  if (name === 'run_scheduled_task_now') { const r = own(); ctx.scheduler.runNow(r.id); return `Started "${e.safe(r.name)}".` }
  const found = config(ctx).repos.find((r) => r.id === opt(a.repo) || r.label === opt(a.repo))
  if (!found || !(e.a.scopes.repos === 'all' || e.a.scopes.repos.includes(found.id))) throw new Error('Unknown repo for this agent (list_repos shows the ones it may use).')
  const prompt = opt(a.prompt), nm = opt(a.name)
  const trigger = opt(a.cron) ? { kind: 'cron' as const, cron: opt(a.cron)! } : opt(a.onceAt) ? { kind: 'once' as const, at: Date.parse(opt(a.onceAt)!) } : undefined
  if (!prompt || !nm || !trigger) throw new Error('"name", "prompt", "repo" and one of "cron" or "onceAt" are required')
  if (trigger.kind === 'once' && !Number.isFinite(trigger.at)) throw new Error('"onceAt" must be an ISO time')
  if (ctx.scheduler.list(e.t.agent.id).filter((x) => x.state === 'active').length >= MAX_ACTIVE_ROUTINES) throw new Error(`This Bot already has ${MAX_ACTIVE_ROUTINES} active routines, the limit.`)
  await e.ask({ toolName: 'outside_agent.schedule_task', title: 'Outside agent: schedule a task', summary: `${e.label} wants to run "${nm}" in ${found.label} on a schedule`, detail: `It would start a new coding session each run, unattended. The prompt comes from ${e.label}, not from you.\n\n${trigger.kind === 'cron' ? trigger.cron : new Date(trigger.at).toISOString()}\n\n${prompt}`, input: { name: nm, repo: found.id, prompt } })
  const r = ctx.scheduler.create(e.t.agent.id, { name: nm.slice(0, 80), prompt, trigger, code: { repoId: found.id, destination: 'new', send: 'queue' }, createdBySession: e.who })
  return `Scheduled "${e.safe(r.name)}" (${r.id}). Next run: ${r.nextRunAt ? new Date(r.nextRunAt).toISOString() : 'none'}.`
}
