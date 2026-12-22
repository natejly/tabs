/**
 * Screen agent runs against a Bot computer: who is running, their live card, Stop, and the two ways an action reaches the `computer` tool
 * (inside a Bot's turn through the loop's own pipeline; for an owner-started run through the gate and an owner tool call).
 */
import type { Agent, Initiator } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { CtxWeakMap } from '../../rawctx.js'
import { capsOf } from '../../providers/caps.js'
import { unattendedAgent } from '../../providers/background.js'
import { toolSurface, type Target, type ToolCtx, type TurnState } from '../../tools/types.js'
import { errMsg, HttpError, uid } from '../../util.js'
import { auditView } from '../../toolpipeline.js'
import { controlFor } from '../computer/control.js'
import { sandboxFor } from '../computer/sandbox.js'
import type { ComputerInput } from './actions.js'
import { runLoop, type ActResult, type Deps, type Frame, type Limits, type LoopEvent, type PlanRequest, type RunResult, type RunStatus } from './loop.js'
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
  status: 'running' | RunStatus
  summary?: string
  said?: string
  turns: number
  actions: number
  steps: RunStep[]
  startedAt: number
  endedAt?: number
}

interface Run { view: RunView; ac: AbortController; entryId?: string; done: Promise<RunResult> }
const all = new CtxWeakMap<Map<string, Run>>()
const runs = (ctx: Ctx): Map<string, Run> => all.get(ctx) ?? (all.set(ctx, new Map()), all.get(ctx)!)

export const listRuns = (ctx: Ctx, agentId?: string): RunView[] => [...runs(ctx).values()].map((r) => r.view).filter((v) => !agentId || v.agentId === agentId).sort((a, b) => b.startedAt - a.startedAt)
export const getRun = (ctx: Ctx, id: string): RunView | undefined => runs(ctx).get(id)?.view
export const activeRun = (ctx: Ctx, agentId: string): RunView | undefined => listRuns(ctx, agentId).find((v) => v.status === 'running')

/** Stop one run. True when it was running. The loop lets go of held keys and buttons on its way out. */
export function stopRun(ctx: Ctx, id: string): boolean {
  const r = runs(ctx).get(id)
  if (!r || r.view.status !== 'running') return false
  r.ac.abort()
  return true
}
/** Stop every run (of one Bot, or all). Returns how many were running. */
export function stopRuns(ctx: Ctx, agentId?: string): number {
  let n = 0
  for (const r of runs(ctx).values()) if ((!agentId || r.view.agentId === agentId) && r.view.status === 'running') { r.ac.abort(); n++ }
  return n
}
/** Resolves when no run is left (tests, shutdown). */
export const settled = (ctx: Ctx): Promise<unknown> => Promise.allSettled([...runs(ctx).values()].map((r) => r.done))

const STATUS_WORDS: Record<RunView['status'], string> = {
  running: 'Working', done: 'Done', asked: 'Needs you', stopped: 'Stopped', denied: 'Denied', blocked: 'Paused: you have the screen', max_turns: 'Ran out of steps', timeout: 'Ran out of time', stuck: 'Got stuck', error: 'Failed',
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

/** Inside a Bot's turn: the loop's own pipeline runs the call (policy, approval card, taint, audit, a tool card with its thumbnail). */
export const botAct = (c: ToolCtx): Deps['act'] => async (input) => {
  const r = await c.callTool!('computer', input)
  return { ...r, denied: r.isError && DENIED.test(r.text) }
}

/**
 * Owner-started: there is no turn, so the plugin asks the gate itself (the Bot's own mode for its screen decides whether a card shows; login,
 * payment and send clicks always ask) and then runs the call as an audited owner tool call, which also makes the tool card.
 */
export function ownerAct(ctx: Ctx, t: Target, task: string, runId: string = uid()): Deps['act'] {
  const def = ctx.plugins.get('computer')?.tools.find((d) => d.name === 'computer')
  const turn: TurnState = { quiet: false, tainted: true, sources: new Set(['computer']), source: 'user', task, taskAuthor: 'owner' }
  return async (raw: ComputerInput, signal): Promise<ActResult> => {
    if (!def) return { text: 'Bot computers are not available.', isError: true, denied: true }
    try {
      let input: Record<string, unknown> = def.prepare ? await def.prepare(raw, { ctx, t, turn, signal }) : raw
      const surface = toolSurface(def, input)
      if (surface) {
        const agent = ctx.agents.get(t.agent.id) ?? t.agent
        // The planner has read the screen (untrusted) before every action, so this asks as the loop does on a tainted turn: the owner is asked
        // unless the Bot's Skip permissions are on, and a login, payment or send click asks even then. Repeat cards of one run fold into one.
        const g = await ctx.gate.ask({
          t, surface, toolName: def.name, toolUseId: uid(), toolEntryId: uid(), input, auditInput: auditView(def.auditRedact, input), auditRedact: def.auditRedact, autoSeesInput: def.autoSeesInput,
          summary: def.summary(input, { ctx, agent }), detail: def.detail?.(input, { ctx, agent }) ?? def.summary(input, { ctx, agent }),
          presentation: await def.present?.(ctx, input, { agent }).catch(() => undefined),
          signal, source: 'user', force: true, autoForced: !def.destructive?.(input), turnTainted: true, chatRule: false, grant: false, task, taskAuthor: 'owner', coalesce: 'screenagent', run: runId,
        })
        if (!g.ok) return { text: g.reason, isError: true, denied: true }
        if (g.input) input = g.input
      }
      return { text: await ctx.gate.runOwnerTool({ t, plugin: 'computer', tool: def.name, input, signal, source: 'user' }), isError: false }
    } catch (e) {
      return { text: errMsg(e), isError: true, denied: e instanceof HttpError && e.status === 403 }
    }
  }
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

/** Why a run cannot start for this Bot, as a sentence; undefined when it can. */
export function refusal(ctx: Ctx, agent: Agent | undefined, model?: string): { status: 404 | 409 | 403; message: string } | undefined {
  if (!agent || agent.kind !== 'bot') return { status: 404, message: 'No such Bot' }
  const on = ctx.plugins.idsFor(agent)
  if (!on.includes(PLUGIN)) return { status: 403, message: `The screen agent is off for ${agent.name}. Turn it on in the Bot's plugins.` }
  if (!on.includes('computer')) return { status: 409, message: `${agent.name} has no computer. Turn on Bot computers for it first.` }
  if (ctx.settings.get().halted) return { status: 403, message: 'Everything is halted' }
  if (activeRun(ctx, agent.id)) return { status: 409, message: `The screen agent is already working on ${agent.name}'s computer. Stop it or wait.` }
  const m = model ?? ctx.settings.modelFor(agent)
  if (!capsOf(m).vision) return { status: 409, message: `${agent.name}'s model cannot see pictures, so it cannot work from the screen. Pick a model that reads images.` }
  return undefined
}

/** Start a run. The returned promise settles when it ends; it never rejects. */
export function startRun(ctx: Ctx, o: StartOpts): { view: RunView; done: Promise<RunResult> } {
  const agent = o.t.agent
  const ac = new AbortController()
  const signal = o.signal ? AbortSignal.any([ac.signal, o.signal]) : ac.signal
  const view: RunView = { id: uid(), agentId: agent.id, bot: agent.name, task: o.task.slice(0, MAX_TASK_CHARS), by: o.by, status: 'running', turns: 0, actions: 0, steps: [], startedAt: Date.now() }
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

  ctx.audit.log('screenagent_run', agent.id, { agentId: agent.id, runId: view.id, by: o.by, taskChars: view.task.length, model })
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
    const old = [...m.values()].filter((r) => r.view.status !== 'running').sort((a, b) => (b.view.endedAt ?? 0) - (a.view.endedAt ?? 0)).slice(KEEP_FINISHED)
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
