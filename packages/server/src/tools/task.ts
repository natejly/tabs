import { fillMsg, msgOf } from '@boathouse/protocol'
import { eventLine, quoted } from '../eventline.js'
import { scheduleCheckin } from '../feel.js'
import { presentAsk, presentTask } from '../plugins/agents/present.js'
import { conciergeRefusal, confirmRoute, patchExchange, refusal, saveExchange } from '../plugins/agents/exchange.js'
import { contextLine } from '../prompt.js'
import { describeApiError } from '../claude.js'
import { normModel } from '../providers/models.js'
import { usableModels } from '../providers/keys.js'
import { errMsg, regexTest } from '../util.js'
import { checkOutput, JOB_TYPES, routeJob, type Check, type JobType } from '../routing.js'
import { buildSnapshot, resolveChildTools, TERMINAL_TOOLS } from '../snapshot.js'
import { S, str, type ToolCtx, type ToolDef } from './types.js'

/** Kept for the legacy tool name and old tests; the limit now comes from Settings.loop.subagentMaxConcurrent. */
export const MAX_RUNNING_SUBAGENTS = 4 // H2

/** The brake on a chain of workers, where each result starts the next. A count, never money. It caps the pace: a chain slower than this keeps going. Tests shrink it.
 *  `starts`: most workers, private asks and follow-ups one chat may start per rolling hour with no message or Retry from the owner in between. */
export const WORKER_LIMITS = { starts: 40 }
const HOUR = 3_600_000
export const WORKERS_NOTICE = msgOf('Paused: many background jobs in a row. Say continue to keep going.')
export const RUN_NOTICE = msgOf('A routine was held back: it started many background jobs in one run.')

/** Throws when this chat has no starts left, and says so in the chat once per silence of the owner. Counted from the task rows and the transcript, so a restart resets neither. */
function takeStart({ ctx, t, turn }: ToolCtx): void {
  // A routine's run is a job the owner scheduled, not a step in a chain (its workers' results start no turn), so only what this run started counts. Its own scope is hidden: the notice goes to the Bot's chat.
  const run = turn.source === 'routine'
  const chat = run ? { id: t.agent.id, sid: t.agent.currentSessionId } : { id: t.tAgentId, sid: t.tSessionId || t.agent.currentSessionId }
  const owner = ctx.tx.lastOwner(chat.id, chat.sid)
  const rows = ctx.tasks.list(t.tAgentId)
  // A tap on Retry is the owner acting too. Its call runs in the Bot's own chat, whichever thread the failed worker was from, so any tap on this Bot's workers counts.
  const tap = run ? 0 : Math.max(0, ...rows.map((x) => x.retriedAt ?? 0))
  const since = Math.max(Date.now() - HOUR, (run ? turn.startedAt : owner?.createdAt) ?? 0, tap)
  const n = rows.filter((x) => x.kind === 'subagent' && x.sessionId === t.tSessionId && x.startedAt >= since).length
  if (n < WORKER_LIMITS.starts) return
  const msg = run ? RUN_NOTICE : WORKERS_NOTICE, text = fillMsg(msg)
  if (!ctx.tx.after(chat.id, owner?.seq ?? 0).some((e) => e.sessionId === chat.sid && e.createdAt >= tap && e.body.kind === 'notice' && e.body.text === text)) {
    ctx.tx.add(chat.id, chat.sid, { kind: 'notice', text, msg })
    ctx.audit.log('worker_brake', t.agent.id, { chat: t.tAgentId, starts: n })
  }
  throw new Error(`Not started: ${n} background jobs or private asks were already started here ${run ? 'in this run' : 'in the last hour with no message from the owner'}, which is the limit. Stop here: do not try again. Report what is done and what is left${run ? '.' : '; the owner can say continue.'}`)
}

interface TaskInput { agent?: string; description: string; prompt: string; background: boolean; worker?: string; /** Explicit model id for this run; checked against the usable models. */ model?: string; /** Asked through ask_bot: the card says "Asked X". */ ask?: boolean; /** run_in_background: fixed-tier attempts by job type. */ route?: { job: JobType; check?: Check }; /** Allowlist. Undefined = default (no terminal). `terminal` already expanded. */ tools?: string[]; /** The names the caller wrote, before `tools` gained aliases (box_shell's screen): only these can be unknown-tool errors. */ typed?: string[]; /** The parent tool call, kept so the owner can Retry a config-error failure. */ retry?: { tool: string; input: Record<string, unknown> } }

export function parseTools(v: unknown): string[] | undefined {
  if (v === undefined) return undefined
  if (!Array.isArray(v) || v.some((t) => typeof t !== 'string')) throw new Error('"tools" must be an array of tool names')
  const out = v.flatMap((t) => (t === 'terminal' ? [...TERMINAL_TOOLS] : [t])).filter((t) => t !== 'task')
  return out.includes('box_shell') && !out.includes('computer') ? [...out, 'computer'] : out // the screen belongs to the same box as the shell
}

/** A worker made no usable tool call because its tools were misconfigured: not a result, and the owner may Retry. */
class ConfigError extends Error {}
const CONFIG_REJECT = /^Unknown tool "|is not available to background workers/

/** A worker's failure as the same readable text the main loop shows; plain errors keep their own message. */
const failText = (e: unknown): string => { const d = describeApiError(e); return d.code === 'internal' ? errMsg(e) : d.message }

/** An explicit model id, checked against the models the picker offers; the error names a few valid ones. */
export async function resolveModel(ctx: ToolCtx['ctx'], raw: string): Promise<string> {
  const want = raw.trim()
  const ok = await usableModels(ctx)
  // Exact id, or an old `anthropic:` / bare Claude id (read as the plan). normModel alone would turn any unknown id into the plan default, so a typo ran on Opus instead of failing.
  const hit = ok.find((m) => m === want) ?? (/^(anthropic:)?claude-/.test(want) ? ok.find((m) => m === normModel(want)) : undefined)
  if (!hit) throw new Error(`task failed because model "${raw}" is not an enabled model. Use one of: ${ok.slice(0, 6).join(', ') || 'none are enabled'}${ok.length > 6 ? ', ...' : ''}, or omit model.`)
  return hit
}

/** Runs on one worker's session are serialized so a follow-up never interleaves with an earlier run. */
const chains = new Map<string, Promise<unknown>>()

/** L9: run a job as a child conversation (depth 1: children never get task/spawn_subagent). */
async function startTask(c: ToolCtx, i: TaskInput): Promise<string> {
  const { ctx, t } = c
  if (c.isChild) throw new Error('task failed because subagents cannot start other subagents. Do the work yourself.')
  takeStart(c)
  const max = ctx.settings.get().loop.subagentMaxConcurrent
  const subs = ctx.tasks.list(t.tAgentId).filter((x) => x.kind === 'subagent')
  let workerId: string | undefined
  if (i.worker) {
    const w = subs.find((x) => x.id === i.worker || x.worker === i.worker)
    if (!w) {
      const seen = new Map<string, string>()
      for (const x of subs) seen.set(x.worker ?? x.id, x.title)
      const list = [...seen].slice(-5).map(([id, title]) => `${id} ("${title}")`).join(', ') || 'none'
      throw new Error(`task failed because there is no worker "${i.worker}". Workers you can continue: ${list}.`)
    }
    workerId = w.worker ?? w.id
  } else {
    const active = new Map<string, string>()
    for (const x of subs) if (x.status === 'running') active.set(x.worker ?? x.id, x.title)
    if (active.size >= max)
      throw new Error(`At most ${max} workers can run at once. Send a follow-up to one of them with task {worker: id} instead, or wait: ${[...active].map(([id, title]) => `${id} ("${title}")`).join(', ')}`)
  }
  let persona = t.agent
  if (i.agent && i.agent !== t.agent.id && i.agent.toLowerCase() !== t.agent.name.toLowerCase()) {
    const bots = ctx.agents.list().filter((a) => a.kind === 'bot' && !a.archived)
    const byId = bots.filter((a) => a.id === i.agent)
    const hits = byId.length ? byId : bots.filter((a) => a.name.toLowerCase() === i.agent!.toLowerCase())
    if (hits.length !== 1) {
      const valid = bots.filter((a) => a.id !== t.agent.id).map((a) => `${a.name} (${a.id})`).join(', ')
      throw new Error(`task failed because ${hits.length ? `the name "${i.agent}" is ambiguous; pass the id` : `there is no Bot with id or name "${i.agent}"`}. Use one of: ${valid}.`)
    }
    persona = hits[0]
  }
  let pick = i.model ? await resolveModel(ctx, i.model) : undefined
  if (!pick && workerId) { // a follow-up keeps the worker's model while it is still usable
    const prev = subs.filter((x) => (x.worker ?? x.id) === workerId && x.model).at(-1)?.model
    if (prev) pick = (await usableModels(ctx)).find((m) => normModel(m) === normModel(prev))
  }
  const tools = resolveChildTools(ctx, persona, i.tools, i.typed) // validated against the Bot that runs it; before any task exists
  const asked = persona.id !== t.agent.id
  if (asked) {
    // The owner's pause and mute controls, the kill switch and the front-door rule cover a private ask as well as a posted message.
    const no = refusal(ctx, t.agent.id, persona.id, 1) ?? conciergeRefusal(c, persona.name)
    if (no) throw new Error(`ask_bot failed because ${no}`)
  }
  if (asked) {
    await confirmRoute(c, 'ask_bot', persona.name, i.prompt)
    // Parallel asks in one round all passed the check above before any was saved, and the Suggest card waited: look again.
    const late = refusal(ctx, t.agent.id, persona.id, 1)
    if (late) throw new Error(`ask_bot failed because ${late}`)
  }
  if (asked) ctx.agents.touch(persona.id)
  // A plain worker (not ask_bot, which is another Bot) runs on the Background model: workers were 47% of spend. A local Bot keeps its own model. An explicit model beats all of it, for this run only (the Bot's own setting is never written).
  const dflt = pick ?? (asked || i.route ? undefined : ctx.settings.lowModel(persona))
  const shown = dflt ?? (i.route ? routeJob({ job: i.route.job, validated: !!i.route.check, botModel: ctx.settings.modelFor(persona), low: ctx.settings.lowModel(persona) })[0]!.model : ctx.settings.modelFor(persona))
  if (!workerId) { // the awaits above let parallel calls of one round all pass the first count: look again with nothing in between
    const now = new Set(ctx.tasks.list(t.tAgentId).filter((x) => x.kind === 'subagent' && x.status === 'running').map((x) => x.worker ?? x.id))
    if (now.size >= max) throw new Error(`At most ${max} workers can run at once. Wait for one to finish, or send a follow-up to a running one with task {worker: id}.`)
  }
  takeStart(c) // same for the starts used up while this call waited
  const { task, signal } = ctx.tasks.start(t.tAgentId, 'subagent', asked ? `Asked ${persona.name}` : i.description, workerId, { sessionId: t.tSessionId, homeAgentId: t.agent.id, model: shown, ...(c.turn.chain ? { chain: c.turn.chain } : {}), ...(i.background ? {} : { foreground: true as const }) })
  if (!workerId) eventLine(ctx, t.tAgentId, t.tSessionId || t.agent.currentSessionId, `Started subagent ${quoted(task.title)}`, { kind: 'subagent', id: task.worker ?? task.id })
  if (i.background) scheduleCheckin(ctx, t.agent.id, task.id, asked ? `Asked ${persona.name}` : i.description)
  if (c.toolEntryId) ctx.tx.update(c.toolEntryId, { taskId: task.worker ?? task.id })
  const id = task.worker ?? task.id
  const mSessionId = `sub:${id}`
  ctx.trace.event({ type: 'subagent', phase: 'spawn', taskId: id, parentAgentId: t.tAgentId, parentSessionId: t.tSessionId, toolUseId: c.toolUseId })
  // Asking another Bot is a Bot-to-Bot exchange: the card, the Activity tab and the audit trail all read this record. Its id is the task id (the side session is `sub:<id>`).
  if (asked) {
    saveExchange(ctx, { id: task.id, kind: 'ask', from: t.agent.id, to: persona.id, text: i.prompt.slice(0, 4000), replyTo: false, hop: 1, status: 'thinking', at: Date.now(), fromChat: t.tAgentId, fromEntryId: c.toolEntryId, taint: c.turn.tainted || c.turn.chatPrior })
    ctx.audit.log('bot_ask', t.agent.id, { to: persona.id, exchangeId: task.id })
  }
  const done = (status: 'replied' | 'failed', text: string) => { if (asked) patchExchange(ctx, task.id, { status, repliedAt: Date.now(), replyText: text.slice(0, 4000) }) }
  const allow = tools === undefined ? '' : tools.length ? `\n\nYou may use only these tools: ${[...new Set(tools)].join(', ')}.` : '\n\nYou have no tools. Answer from the instructions alone.'
  const message = workerId
    ? `Follow-up on the same job from the instance you work for. Continue from what you already did and reply with the final result only.${allow}\n\n${i.prompt}`
    : `You are a subagent working for another instance of yourself. Complete the job below on your own, then reply with the final result only (no questions; make reasonable assumptions).${allow}\n\nJob: ${i.description}\n\n${i.prompt}`
  // P5: a child of a tainted turn starts tainted (it may be handed private data); snapshot now, since a background parent keeps running.
  const inheritSources = c.turn.tainted || c.turn.chatPrior ? [...new Set([...c.turn.sources, ...(c.turn.chat ?? [])])] : undefined
  if (inheritSources && !inheritSources.length) inheritSources.push('chat') // the child counts as tainted only with a non-empty list
  const taint = new Set<string>()
  // Zero usable tool calls because of config: no tool call and an empty effective list (unless the job asked for none), or every call rejected as unknown/unavailable.
  const configError = (sid: string, base: number): boolean => {
    const blocks = ctx.msgs.load(sid).slice(base).flatMap((m) => (Array.isArray(m.content) ? m.content : [])) as { type: string; is_error?: boolean; content?: unknown }[]
    const uses = blocks.filter((b) => b.type === 'tool_use').length
    if (!uses) return tools?.length !== 0 && buildSnapshot(ctx, persona, { child: true, only: tools }).owner.size === 0
    const res = blocks.filter((b) => b.type === 'tool_result')
    return res.length >= uses && res.every((b) => b.is_error && CONFIG_REJECT.test(typeof b.content === 'string' ? b.content : ''))
  }
  const retryOf = (e: unknown) => (e instanceof ConfigError && i.retry ? { ...i.retry, sources: [...(inheritSources ?? []), ...taint] } : undefined)
  // Why the last run stopped short of finishing, in plain words; a limited run is never reported as done.
  const outcome: { reason?: string } = {}
  const STOPPED: Record<string, string> = { round_limit: 'the step limit', loop_detected: 'a repeating loop', denials_stop: 'a denied approval' }
  const settle = (text: string): { text: string; status: 'done' | 'failed' } => {
    const why = STOPPED[outcome.reason ?? '']
    return why ? { text: `Stopped at ${why} before finishing. What is done: ${text.replace(/^\[partial: stopped at \d+ rounds\] /, '') || '(nothing reported)'}`, status: 'failed' } : { text, status: 'done' }
  }
  const run = (sig: AbortSignal, model?: string, n = 1) => {
    const sid = n > 1 ? `${mSessionId}:r${n}` : mSessionId // a retry gets a fresh child session
    const p = (chains.get(id) ?? Promise.resolve()).then(async () => {
      if (sig.aborted) return '' // cancelled while queued behind the worker's earlier run: never start
      ctx.msgs.repair(sid) // answers tool_use left dangling by a run a restart cancelled
      const base = ctx.msgs.load(sid).length // a follow-up shares the session: only this run's messages count
      ctx.msgs.append(sid, { role: 'user', content: [{ type: 'text', text: contextLine(ctx.settings.timezone()) }, { type: 'text', text: message }] })
      try {
        const text = await ctx.loop.runConversation({ t: { ...t, agent: persona, mSessionId: sid, sideSessionId: sid, ...(asked ? { via: c.toolUseId } : {}) }, signal: sig, child: true, outcome, effort: 'low', quiet: true, source: 'task', task: message.slice(0, 2000), taskAuthor: 'bot', ownerContext: c.turn.source === 'user', inheritSources, model, ...(tools !== undefined ? { tools } : {}) })
        if (!sig.aborted && configError(sid, base)) throw new ConfigError("No tools ran: the worker's tool list was empty or every call was rejected (config error). Nothing was changed. The owner can tap Retry.")
        return text
      } finally {
        // P5: what the child read taints whoever receives its result, and the per-session record must not leak.
        for (const s of ctx.loop.takeSources(sid)) taint.add(s)
      }
    })
    chains.set(id, p.catch(() => {}))
    return p
  }
  // Routed job: attempts in order on fixed tiers; a validated one retries once on the next tier when the check fails.
  const routed = async (sig: AbortSignal, r: NonNullable<TaskInput['route']>): Promise<string> => {
    const attempts = routeJob({ job: r.job, validated: !!r.check, botModel: ctx.settings.modelFor(persona), low: ctx.settings.lowModel(persona), model: pick })
    let text = '', why: string | undefined
    for (const [n, a] of attempts.entries()) {
      ctx.audit.log('route', t.agent.id, { job: r.job, tier: a.tier, model: a.model, attempt: n + 1, retry: n > 0, validated: !!r.check })
      text = await run(sig, a.model, n + 1)
      if (!r.check) return text
      const v = checkOutput(text, r.check)
      ctx.audit.log('route', t.agent.id, { job: r.job, tier: a.tier, model: a.model, attempt: n + 1, retry: n > 0, validated: true, ok: v.ok, ...(v.why ? { why: v.why } : {}) })
      if (v.ok) return `[check passed on the ${a.tier} tier]\n${text}`
      why = v.why
    }
    return `[check FAILED${why ? ` (${why})` : ''} on every tier tried; treat the output as unverified]\n${text}`
  }
  if (!i.route) ctx.audit.log('route', t.agent.id, { job: 'general', tier: asked ? 'high' : 'low', model: dflt ?? ctx.settings.modelFor(persona), attempt: 1, retry: false, validated: false })
  const finishTrace = (status: string) => ctx.trace.event({ type: 'subagent', phase: 'finish', taskId: id, agentId: t.agent.id, status })
  // The result goes to the Bot as a message when it arrives (a background job, or a foreground one the owner's message pushed to the background).
  const detach = (p: Promise<string>) => {
    p.then((raw) => { const { text, status } = settle(raw); done(status === 'done' ? 'replied' : 'failed', text); finishTrace(status); ctx.tasks.finish(task.id, status, text || '(no output)', true, [...taint]) })
      .catch((e) => (done('failed', failText(e)), finishTrace(signal.aborted ? 'cancelled' : 'failed'), ctx.tasks.finish(task.id, signal.aborted ? 'cancelled' : 'failed', failText(e), true, [...taint], retryOf(e))))
  }
  if (i.background) {
    detach(i.route ? routed(signal, i.route) : run(signal, dflt))
    const n = new Set(ctx.tasks.list(t.tAgentId).filter((x) => x.kind === 'subagent' && x.status === 'running').map((x) => x.worker ?? x.id)).size
    return `Started worker ${id} on "${i.description}". You will get its result as a message when it finishes; reply to the owner meanwhile. Follow-ups on this work: task {worker: "${id}"}.${n >= 3 ? ` You now have ${n} active workers; prefer follow-ups to an existing one over starting more.` : ''}`
  }
  try {
    const sg = AbortSignal.any([c.signal, signal])
    const p = run(sg, dflt)
    // L11: an owner message arrived while the Bot waits here: stop waiting, the worker carries on and its result comes as a message.
    const steered = Symbol('steered')
    const first = c.steerSignal ? await Promise.race([p, new Promise<symbol>((res) => { if (c.steerSignal!.aborted) res(steered); else c.steerSignal!.addEventListener('abort', () => res(steered), { once: true }) })]) : await p
    if (first === steered) {
      ctx.tasks.attach(task.id, { foreground: undefined })
      detach(p)
      return `Interrupted by owner message. The worker keeps running in the background (worker ${id}); its result arrives as a message. Answer the owner now.`
    }
    const { text, status } = settle(first as string)
    if (taint.size) { c.turn.tainted = true; for (const s of taint) c.turn.sources.add(s) }
    if (sg.aborted) throw new Error('it was stopped before the answer came') // an aborted run resolves with whatever it had; that is not a reply
    done(status === 'done' ? 'replied' : 'failed', text)
    finishTrace(status)
    ctx.tasks.finish(task.id, status, text || '(no output)', false)
    return text || '(no output)'
  } catch (e) {
    done('failed', failText(e))
    finishTrace(c.signal.aborted || signal.aborted ? 'cancelled' : 'failed')
    ctx.tasks.finish(task.id, c.signal.aborted || signal.aborted ? 'cancelled' : 'failed', failText(e), false, undefined, retryOf(e))
    throw new Error(`task failed because ${failText(e)}.${e instanceof ConfigError ? ' Tell the owner; do not retry it yourself.' : ' Do the work yourself or try a smaller job.'}`)
  }
}

/** Follow-ups queue behind a worker's current run (chains), so "cancel" sent as a prompt waits; this aborts its running tasks now. */
function stopWorker(c: ToolCtx, worker: string): string {
  const { ctx, t } = c
  const subs = ctx.tasks.list(t.tAgentId).filter((x) => x.kind === 'subagent')
  if (!subs.some((x) => x.id === worker || x.worker === worker)) throw new Error(`task failed because there is no worker "${worker}".`)
  const running = subs.filter((x) => x.status === 'running' && (x.worker ?? x.id) === worker)
  let n = 0
  for (const x of running) if (ctx.tasks.cancel(x.id)) n++
  chains.delete(worker)
  return n ? `Stopped worker ${worker} (${n} run(s) cancelled).` : `Worker ${worker} is not running; nothing to stop.`
}

/** Stops every running worker of a Bot at once: aborts the runs (which denies their pending approval cards) and drops queued follow-ups. Returns the worker ids stopped. */
export function stopAllWorkers(ctx: ToolCtx['ctx'], agentId: string): string[] {
  const stopped = new Set<string>()
  for (const x of ctx.tasks.list(agentId)) {
    if (x.kind !== 'subagent' || x.status !== 'running') continue
    const w = x.worker ?? x.id
    if (ctx.tasks.cancel(x.id)) stopped.add(w)
    chains.delete(w)
  }
  return [...stopped]
}

export const taskTools: ToolDef[] = [
  {
    name: 'ask_bot',
    description:
      'Ask another Bot a question and wait for its answer. It runs privately with its own persona, memory and tools, cannot see this chat (include what it needs) and cannot ask further Bots.',
    properties: {
      bot: S('Its id or exact name'),
      question: S('The complete question or small job, with any context it needs'),
    },
    required: ['bot', 'question'],
    surface: 'subagent',
    parentOnly: true,
    noDeadline: true, // bounded by the worker's own round limit and per-call deadlines, Stop, and an owner message (which detaches it)
    present: presentAsk,
    summary: (i) => `Ask ${i.bot}: ${String(i.question).slice(0, 80)}`,
    detail: (i) => String(i.question),
    run: (i, c) => startTask(c, { agent: str(i.bot, 'bot'), description: `Ask ${str(i.bot, 'bot')}`, prompt: str(i.question, 'question'), background: false, ask: true, retry: { tool: 'ask_bot', input: i } }),
  },
  {
    // Older name of ask_bot (and of background copies of yourself); still works.
    name: 'task',
    description:
      'Hand a self-contained job to a worker: a copy of you, or another Bot via agent. It cannot see this chat. stop: true stops that worker now, or all yours if worker is omitted (owner says stop/cancel).',
    properties: {
      description: S('Short title for the job'),
      prompt: S('Complete, self-contained instructions and the expected result'),
      stop: { type: 'boolean', description: 'Stop instead of follow-up (no description/prompt needed)' },
      agent: S('Id or exact name of another Bot to do the job (with its persona and plugins)'),
      worker: S('Id of a worker from an earlier task, to continue its work (it keeps what it did and read)'),
      background: { type: 'boolean', description: 'Default true: the result arrives later as a message. false: wait for it (only a quick job you need before you can reply)' },
      model: S('Id of an enabled model; omit for this job\'s default'),
      tools: { type: 'array', items: { type: 'string' }, description: 'Tools the worker may use. "terminal" grants the shell tools; box_shell also grants computer. Omit or ["*"]: all default tools (no shell); []: none. Unknown names error; task cannot be granted.' },
    },
    required: [],
    surface: 'subagent',
    parentOnly: true,
    noDeadline: true, // foreground wait: same bounds as ask_bot
    watches: (i) => (i.stop !== true && i.background === false ? `Watching ${typeof i.description === 'string' && i.description.trim() ? i.description.trim() : 'a worker'}` : undefined), // an owner message detaches the worker and goes in
    present: presentTask,
    summary: (i) => (i.stop ? `Stop worker ${i.worker}` : `Start subagent: ${i.description}`),
    detail: (i) => String(i.prompt ?? ''),
    run: async (i, c) => {
      if (i.stop === true) {
        if (typeof i.worker !== 'string' || !i.worker) {
          const ids = stopAllWorkers(c.ctx, c.t.tAgentId)
          return ids.length ? `Stopped ${ids.length} worker(s): ${ids.join(', ')}.` : 'No workers are running; nothing to stop.'
        }
        return stopWorker(c, i.worker)
      }
      return startTask(c, { description: str(i.description, 'description'), prompt: str(i.prompt, 'prompt'), agent: typeof i.agent === 'string' ? i.agent : undefined, worker: typeof i.worker === 'string' ? i.worker : undefined, model: typeof i.model === 'string' && i.model ? i.model : undefined, background: i.background !== false, tools: parseTools(i.tools), ...(Array.isArray(i.tools) ? { typed: i.tools as string[] } : {}), retry: { tool: 'task', input: i } })
    },
  },
  {
    // Legacy name, kept so existing Bots/prompts keep working: always background.
    name: 'spawn_subagent',
    description: 'Deprecated alias of task with background=true. Start a background subagent to do a self-contained job; you are messaged with its result.',
    properties: { title: S('Short title for the job'), instructions: S('Complete, self-contained instructions and the expected result') },
    required: ['title', 'instructions'],
    surface: 'subagent',
    parentOnly: true,
    present: presentTask,
    summary: (i) => `Start subagent: ${i.title}`,
    detail: (i) => String(i.instructions),
    run: (i, c) => startTask(c, { description: str(i.title, 'title'), prompt: str(i.instructions, 'instructions'), background: true, retry: { tool: 'spawn_subagent', input: i } }),
  },
  {
    name: 'run_in_background',
    description:
      'Hand a long self-contained job to a background worker on a fixed model tier (lookup/summarize small, research/data/writing mid, code/general your model). It cannot see this chat. Pass check when the output can be verified; a failed check retries once on a stronger tier.',
    properties: {
      title: S('Short title for the job'),
      instructions: S('Complete, self-contained instructions and the expected result'),
      job: { type: 'string', enum: [...JOB_TYPES], description: 'Job type (default general)' },
      model: S('Optional model id from the enabled models; overrides the job type default'),
      check: { type: 'object', description: 'Optional deterministic check of the output', properties: { json: { type: 'boolean', description: 'Output must be valid JSON' }, contains: { type: 'array', items: { type: 'string' }, description: 'Strings the output must contain' }, pattern: { type: 'string', description: 'Regex the output must match' } } },
    },
    required: ['title', 'instructions'],
    surface: 'subagent',
    parentOnly: true,
    present: presentTask,
    summary: (i) => `Start background job: ${i.title}`,
    detail: (i) => String(i.instructions),
    run: (i, c) => {
      const job = JOB_TYPES.find((j) => j === i.job) ?? 'general'
      let check: Check | undefined
      if (i.check && typeof i.check === 'object') {
        const k = i.check as Check
        check = { ...(k.json ? { json: true } : {}), ...(Array.isArray(k.contains) && k.contains.length ? { contains: k.contains.map(String) } : {}), ...(typeof k.pattern === 'string' && k.pattern ? { pattern: k.pattern } : {}) }
        if (check.pattern) try { regexTest(check.pattern, '', '') } catch (e) { throw new Error(`run_in_background failed because check.pattern is not a valid regex: ${errMsg(e)}`) }
        if (!Object.keys(check).length) check = undefined
      }
      return startTask(c, { description: str(i.title, 'title'), prompt: str(i.instructions, 'instructions'), background: true, model: typeof i.model === 'string' && i.model ? i.model : undefined, route: { job, check }, retry: { tool: 'run_in_background', input: i } })
    },
  },
]
