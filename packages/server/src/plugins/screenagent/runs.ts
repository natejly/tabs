/**
 * Screen agent runs against a Bot computer: who is running, their live card and Stop. A run always lives inside a turn of the Bot, so every
 * action is a `computer` call through the loop's own pipeline; an owner-typed command is a run the Bot is told to start (see index.ts).
 */
import type { Agent, Initiator } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { CtxWeakMap } from '../../rawctx.js'
import { capsOf } from '../../providers/caps.js'
import { unattendedAgent } from '../../providers/background.js'
import type { Target, ToolCtx } from '../../tools/types.js'
import { errMsg, uid } from '../../util.js'
import { controlFor } from '../computer/control.js'
import { sandboxFor } from '../computer/sandbox.js'
import { runLoop, type Deps, type Frame, type Limits, type LoopEvent, type PlanRequest, type RunResult, type RunStatus } from './loop.js'
import { VERIFY_SYSTEM, verifyPrompt } from './prompt.js'

export const PLUGIN = 'screenagent'
export const WIDGET = 'screenagent.run'
const MAX_STEPS = 40
const KEEP_FINISHED = 20
export const MAX_TASK_CHARS = 2000

export interface RunStep { id: number; label: string; status: 'running' | 'done' | 'failed'; note?: string }
/** What clients see of a run (the card's data and the API answer). No screenshots: those are on the computer tool's own cards. */
export interface RunView {
  id: string
  agentId: string
  bot: string
  task: string
  by: 'owner' | 'bot'
  /** `starting`: the owner asked for it and the Bot has not picked it up yet. */
  status: 'starting' | 'running' | RunStatus
  summary?: string
  said?: string
  turns: number
  actions: number
  steps: RunStep[]
  startedAt: number
  endedAt?: number
}

interface Run { view: RunView; ac: AbortController; entryId?: string; done: Promise<RunResult>; /** The owner message that asked for it (a `starting` run). */ messageId?: string }
const all = new CtxWeakMap<Map<string, Run>>()
const runs = (ctx: Ctx): Map<string, Run> => all.get(ctx) ?? (all.set(ctx, new Map()), all.get(ctx)!)

/** A command the Bot never picked up (its turn failed before any hook could say so) stops counting as live after this long. */
const STARTING_MS = 10 * 60_000
export const listRuns = (ctx: Ctx, agentId?: string): RunView[] => {
  for (const r of runs(ctx).values()) if (r.view.status === 'starting' && Date.now() - r.view.startedAt > STARTING_MS) Object.assign(r.view, { status: 'error', summary: 'It never started.', endedAt: Date.now() })
  return [...runs(ctx).values()].map((r) => r.view).filter((v) => !agentId || v.agentId === agentId).sort((a, b) => b.startedAt - a.startedAt)
}
export const getRun = (ctx: Ctx, id: string): RunView | undefined => runs(ctx).get(id)?.view
export const activeRun = (ctx: Ctx, agentId: string): RunView | undefined => listRuns(ctx, agentId).find((v) => v.status === 'running' || v.status === 'starting')

const live = (v: RunView): boolean => v.status === 'running' || v.status === 'starting'

/** A run the owner asked for that never reached the loop ends here. */
function close(r: Run, status: RunStatus, summary: string): void {
  Object.assign(r.view, { status, summary, endedAt: Date.now() })
}

/**
 * The owner typed a command: remember it until the Bot's turn for `messageId` starts it. The Bot's own `screenagent_run` call then runs this task
 * as the owner wrote it, whatever the model passed.
 */
export function expectRun(ctx: Ctx, agent: Agent, task: string, messageId: string): RunView {
  const view: RunView = { id: uid(), agentId: agent.id, bot: agent.name, task: task.slice(0, MAX_TASK_CHARS), by: 'owner', status: 'starting', turns: 0, actions: 0, steps: [], startedAt: Date.now() }
  runs(ctx).set(view.id, { view, ac: new AbortController(), done: Promise.resolve({ status: 'stopped', summary: '', turns: 0, actions: 0 }), messageId })
  return view
}
/** The `starting` run of this Bot, if the owner asked for one. */
const expected = (ctx: Ctx, agentId: string): Run | undefined => [...runs(ctx).values()].find((r) => r.view.agentId === agentId && r.view.status === 'starting')
export const expectedFor = (ctx: Ctx, messageId: string): RunView | undefined => [...runs(ctx).values()].find((r) => r.messageId === messageId)?.view
/** The turn that was to start it ended (or was stopped) without doing so. */
export function unexpect(ctx: Ctx, o: { messageId?: string; agentId?: string }, status: RunStatus, summary: string): void {
  for (const r of runs(ctx).values()) if (r.view.status === 'starting' && (o.messageId ? r.messageId === o.messageId : r.view.agentId === o.agentId)) close(r, status, summary)
}

/** Stop one run. True when it was live. A running loop lets go of held keys and buttons on its way out; one not started yet is withdrawn with its turn. */
export function stopRun(ctx: Ctx, id: string): boolean {
  const r = runs(ctx).get(id)
  if (!r || !live(r.view)) return false
  if (r.view.status === 'starting') {
    close(r, 'stopped', 'Stopped before it started.')
    if (r.messageId) ctx.loop.interrupt(r.view.agentId, r.messageId)
    return true
  }
  r.ac.abort()
  return true
}
/** Stop every run (of one Bot, or all). Returns how many were live. */
export function stopRuns(ctx: Ctx, agentId?: string): number {
  let n = 0
  for (const r of runs(ctx).values()) {
    if ((agentId && r.view.agentId !== agentId) || !live(r.view)) continue
    if (r.view.status === 'starting') close(r, 'stopped', 'Stopped before it started.')
    else r.ac.abort()
    n++
  }
  return n
}
/** Resolves when no run is left (tests, shutdown). */
export const settled = (ctx: Ctx): Promise<unknown> => Promise.allSettled([...runs(ctx).values()].map((r) => r.done))

const STATUS_WORDS: Record<RunView['status'], string> = {
  starting: 'Starting', running: 'Working', done: 'Done', asked: 'Needs you', stopped: 'Stopped', denied: 'Denied', blocked: 'Paused: you have the screen', max_turns: 'Ran out of steps', timeout: 'Ran out of time', stuck: 'Got stuck', error: 'Failed',
}
export const statusWords = (s: RunView['status']): string => STATUS_WORDS[s]
export const fallbackOf = (v: RunView): string =>
  [`Screen agent on ${v.bot}'s computer: ${v.task}`, `${statusWords(v.status)}${v.summary ? `: ${v.summary}` : ''}`, ...v.steps.slice(-5).map((s) => `${s.status === 'failed' ? '✗' : s.status === 'done' ? '✓' : '…'} ${s.label}`)].join('\n').slice(0, 590)

const OWNER_HAS_IT = 'The owner has the screen. Run it again when they hand it back.'

/** The screen as the planner sees it. Same rule as the computer tool's own screenshots: nothing taken while the owner holds the screen is kept. */
export async function look(ctx: Ctx, agent: Agent): Promise<Frame | { held: string }> {
  const d = sandboxFor(ctx, agent).display
  if (!d) throw new Error('This computer has no screen.')
  const control = controlFor(ctx)
  const epoch = control.epoch(agent.id)
  if (control.active(agent.id) || control.blocksBot(agent.id)) return { held: OWNER_HAS_IT }
  const f = await d.screenshot(agent.id, { maxWidth: d.size.width })
  if (control.epoch(agent.id) !== epoch || control.active(agent.id)) return { held: OWNER_HAS_IT }
  return f
}

async function zoom(ctx: Ctx, agent: Agent, region: { x: number; y: number; width: number; height: number }, signal: AbortSignal): Promise<Frame | undefined> {
  const d = sandboxFor(ctx, agent).display
  const control = controlFor(ctx)
  if (!d?.zoom || control.active(agent.id) || control.blocksBot(agent.id)) return undefined
  const epoch = control.epoch(agent.id)
  const z = await d.zoom(agent.id, region, { signal })
  return control.epoch(agent.id) !== epoch || control.active(agent.id) ? undefined : z
}

/** Let go of keys and buttons straight on the display: releasing is always safe, and it must work after the turn (and its tool pipeline) was stopped. */
async function release(ctx: Ctx, agent: Agent, held: string[]): Promise<void> {
  let d
  try { d = sandboxFor(ctx, agent).display } catch { return }
  for (const h of held) {
    const [kind, name] = h.split(':') as [string, string]
    await d?.input(agent.id, kind === 'mouse' ? { type: 'mouseup', button: name as 'left' | 'right' | 'middle' } : { type: 'keyup', key: name }).catch(() => undefined)
  }
}

/** The model that plans: the Bot's own, through Tabs' model routing (an unattended run uses the owner's Background model when the Bot's cannot run unattended). */
export function plannerModel(ctx: Ctx, agent: Agent, source: Initiator, sessionId?: string): string {
  const a = unattendedAgent(ctx, agent, source)
  return a === agent ? ctx.settings.modelFor(agent, sessionId) : ctx.settings.modelFor(a)
}

const imageBlock = (f: Frame) => ({ type: 'image' as const, source: { type: 'base64' as const, media_type: 'image/jpeg' as const, data: f.jpegBase64 } })

/** One planner reply as text chunks. The model call is the kernel's guarded client, so Stop all, budgets and the owner's sign-in all apply. */
export function planWith(ctx: Ctx, agent: Agent, model: string, source: Initiator): Deps['plan'] {
  return (req: PlanRequest) => stream(ctx, { agent, model, source, system: req.system, text: req.context, images: req.images, signal: req.signal })
}

async function* stream(ctx: Ctx, o: { agent: Agent; model: string; source: Initiator; system: string; text: string; images: Frame[]; signal: AbortSignal }): AsyncGenerator<string> {
  const queue: string[] = []
  let wake: (() => void) | undefined
  let ended = false
  let streamed = false
  let failure: unknown
  const poke = (): void => { const w = wake; wake = undefined; w?.() }
  void ctx.claude.stream(
    { model: o.model, system: [{ type: 'text', text: o.system }], messages: [{ role: 'user', content: [...o.images.map(imageBlock), { type: 'text', text: o.text }] }], tools: [], effort: 'low', thinkingDisplay: 'omitted', agentId: o.agent.id, source: o.source, signal: o.signal },
    { start() {}, delta(kind, t) { if (kind === 'text' && t) { streamed = true; queue.push(t); poke() } } },
  ).then(
    (m) => {
      // A client that does not stream deltas still answers: take the text of the finished message.
      if (!streamed) for (const b of (m?.content ?? []) as { type: string; text?: string }[]) if (b.type === 'text' && b.text) queue.push(b.text)
    },
    (e) => { failure = e },
  ).finally(() => { ended = true; poke() })
  let got = false
  for (;;) {
    while (queue.length) { got = true; yield queue.shift()! }
    if (ended) break
    await new Promise<void>((r) => { wake = r; if (queue.length || ended) poke() })
  }
  while (queue.length) { got = true; yield queue.shift()! }
  if (failure && !o.signal.aborted) throw failure
  if (!got && !o.signal.aborted) throw new Error('the planner returned no text')
}

/** The `step_done` judgment, asked of the same model: YES, NO, or undefined when it did not say. */
export function verifyWith(ctx: Ctx, agent: Agent, model: string, source: Initiator, task: string): NonNullable<Deps['verify']> {
  return async (summary, frame, signal) => {
    let out = ''
    for await (const c of stream(ctx, { agent, model, source, system: VERIFY_SYSTEM, text: verifyPrompt(task, summary), images: [frame], signal })) out += c
    const w = /\b(yes|no)\b/i.exec(out)?.[1]?.toLowerCase()
    return w === 'yes' ? true : w === 'no' ? false : undefined
  }
}

/** A refusal that came from the owner or a policy, not from the screen: the run ends on it. */
const DENIED = /^(Denied|Cancelled|Blocked by|Skipped:|Not run:|The approval request expired|Everything is halted|\{"denied")|"expired":true|is blocked by the owner's settings/

/** The loop's own pipeline runs the call: policy, approval card, taint, audit, and a tool card with its thumbnail. */
export const botAct = (c: ToolCtx): Deps['act'] => async (input) => {
  const r = await c.callTool!('computer', input)
  return { ...r, denied: r.isError && DENIED.test(r.text) }
}

export interface StartOpts {
  t: Target
  task: string
  by: 'owner' | 'bot'
  source: Initiator
  act: Deps['act']
  /** Aborts the run from outside (the turn's signal, the Bot's Stop). */
  signal?: AbortSignal
  /** No card (a quiet turn). */
  quiet?: boolean
  limits?: Partial<Limits>
  /** Tests: a scripted planner instead of the model. */
  plan?: Deps['plan']
  verify?: Deps['verify'] | false
  onEvent?(e: LoopEvent): void
}

export const enabled = (ctx: Ctx): boolean => ctx.settings.pluginSetting(PLUGIN, 'enabled') === true

/** Why a run cannot start for this Bot, as a sentence; undefined when it can. `adopting`: the owner's own pending run is not "already working". */
export function refusal(ctx: Ctx, agent: Agent | undefined, o: { model?: string; adopting?: boolean } = {}): { status: 404 | 409 | 403; message: string } | undefined {
  if (!agent || agent.kind !== 'bot') return { status: 404, message: 'No such Bot' }
  if (!enabled(ctx)) return { status: 403, message: 'The screen agent is turned off. Turn it on in Settings > Labs.' }
  const on = ctx.plugins.idsFor(agent)
  if (!on.includes(PLUGIN)) return { status: 403, message: `The screen agent is off for ${agent.name}. Turn it on in the Bot's plugins.` }
  if (!on.includes('computer')) return { status: 409, message: `${agent.name} has no computer. Turn on Bot computers for it first.` }
  if (ctx.settings.get().halted) return { status: 403, message: 'Everything is halted' }
  const cur = activeRun(ctx, agent.id)
  if (cur && !(o.adopting && cur.status === 'starting')) return { status: 409, message: `The screen agent is already working on ${agent.name}'s computer. Stop it or wait.` }
  if (!capsOf(o.model ?? ctx.settings.modelFor(agent)).vision) return { status: 409, message: `${agent.name}'s model cannot see pictures, so it cannot work from the screen. Pick a model that reads images.` }
  return undefined
}

/** Start a run. The returned promise settles when it ends; it never rejects. */
export function startRun(ctx: Ctx, o: StartOpts): { view: RunView; done: Promise<RunResult> } {
  const agent = o.t.agent
  const ac = new AbortController()
  const signal = o.signal ? AbortSignal.any([ac.signal, o.signal]) : ac.signal
  // The owner's pending command becomes this run: same id (the one their client holds), their task as typed.
  const mine = expected(ctx, agent.id)
  const view: RunView = mine ? Object.assign(mine.view, { status: 'running' as const }) : { id: uid(), agentId: agent.id, bot: agent.name, task: o.task.slice(0, MAX_TASK_CHARS), by: o.by, status: 'running', turns: 0, actions: 0, steps: [], startedAt: Date.now() }
  const model = plannerModel(ctx, agent, o.source, o.t.mSessionId)
  const entryId = o.quiet ? undefined : ctx.tx.add(o.t.tAgentId, o.t.tSessionId, { kind: 'widget', pluginId: PLUGIN, type: WIDGET, data: { ...view }, fallback: fallbackOf(view), state: 'active' }, o.t.author).entryId

  let last = 0
  let timer: NodeJS.Timeout | undefined
  const push = (): void => {
    timer = undefined
    last = Date.now()
    if (entryId) ctx.tx.update(entryId, { data: { ...view, steps: [...view.steps] }, fallback: fallbackOf(view), ...(view.status === 'running' ? {} : { state: view.status === 'done' ? 'done' as const : view.status === 'error' ? 'failed' as const : 'done' as const, note: statusWords(view.status) }) } as never)
  }
  // The card follows the run without republishing on every keystroke of progress.
  const touch = (): void => { if (!timer) timer = setTimeout(push, Math.max(0, 250 - (Date.now() - last))) }

  const onEvent = (e: LoopEvent): void => {
    if (e.type === 'turn') view.turns = e.turn
    else if (e.type === 'say') view.said = e.text.slice(0, 600)
    else {
      const i = view.steps.findIndex((s) => s.id === e.id)
      const step: RunStep = { id: e.id, label: e.label.slice(0, 160), status: e.status, ...(e.note ? { note: e.note.slice(0, 200) } : {}) }
      if (i >= 0) view.steps[i] = step
      else { view.steps.push(step); if (view.steps.length > MAX_STEPS) view.steps.splice(0, view.steps.length - MAX_STEPS) }
    }
    touch()
    o.onEvent?.(e)
  }

  ctx.audit.log('screenagent_run', agent.id, { agentId: agent.id, runId: view.id, by: view.by, taskChars: view.task.length, model })
  const done = (async (): Promise<RunResult> => {
    let result: RunResult
    try {
      const d = sandboxFor(ctx, agent).display
      if (!d) throw new Error('This computer has no screen.')
      result = await runLoop({
        task: view.task, screen: d.size, signal, onEvent, ...(o.limits ? { limits: o.limits } : {}),
        look: () => look(ctx, agent),
        zoom: (region, s) => zoom(ctx, agent, region, s),
        act: o.act,
        plan: o.plan ?? planWith(ctx, agent, model, o.source),
        ...(o.verify === false ? {} : { verify: o.verify ?? verifyWith(ctx, agent, model, o.source, view.task) }),
        release: (held) => release(ctx, agent, held),
      })
    } catch (e) {
      result = { status: signal.aborted ? 'stopped' : 'error', summary: signal.aborted ? 'Stopped.' : errMsg(e).slice(0, 300), turns: view.turns, actions: view.actions }
    }
    view.status = result.status
    view.summary = result.summary.slice(0, 600)
    view.turns = result.turns
    view.actions = result.actions
    view.endedAt = Date.now()
    for (const s of view.steps) if (s.status === 'running') s.status = 'failed'
    if (timer) clearTimeout(timer)
    push()
    ctx.audit.log('screenagent_run_end', agent.id, { agentId: agent.id, runId: view.id, status: result.status, turns: result.turns, actions: result.actions })
    // Finished runs stay readable for a while, newest first.
    const m = runs(ctx)
    const old = [...m.values()].filter((r) => !live(r.view)).sort((a, b) => (b.view.endedAt ?? 0) - (a.view.endedAt ?? 0)).slice(KEEP_FINISHED)
    for (const r of old) m.delete(r.view.id)
    return result
  })()
  runs(ctx).set(view.id, { view, ac, ...(entryId ? { entryId } : {}), done })
  return { view, done }
}

/** What the Bot (or the API) is told when a run ends. */
export function report(v: RunView, r: RunResult): string {
  const head = r.status === 'done' ? `Done${r.verified === false ? ' (not confirmed on screen)' : ''}: ${r.summary}`
    : r.status === 'asked' ? `The screen agent needs the owner: ${r.summary}`
    : `${statusWords(r.status)}: ${r.summary}`
  const steps = v.steps.filter((s) => s.status === 'done').slice(-12).map((s) => `- ${s.label}`).join('\n')
  return `${head}\n(${r.turns} turn${r.turns === 1 ? '' : 's'}, ${r.actions} action${r.actions === 1 ? '' : 's'})${steps ? `\nLast steps:\n${steps}` : ''}`
}
