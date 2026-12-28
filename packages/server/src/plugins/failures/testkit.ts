// The harness of the failure tests: a real loop on a scripted model, with a clock and a phone push of its own.
import { test } from 'node:test'
import type { Entry, Task } from '@tabs/protocol'
import { guardTiming, type BetaMessage, type StreamHandlers, type TurnRequest } from '../../claude.js'
import type { Ctx } from '../../ctx.js'
import { ProviderError } from '../../providers/wire.js'
import { FakeClaude, makeCtx, text, waitFor } from '../../testutil.js'
import type { PluginManifest } from '../types.js'
import { env, tick } from './engine.js'
import { cardId, issues, turnId, type Issue } from './store.js'

guardTiming.retryMs = 1 // the model client's own in-call retries, shrunk
guardTiming.scale = 0.001

export type Block = ReturnType<typeof text>
/** A model that fails while `fail` is set, else answers with the next scripted blocks (default: "ok"). */
export function flaky() {
  const st: { fail?: unknown; script: Block[][] } = { script: [] }
  const claude = new FakeClaude([])
  claude.stream = async (req: TurnRequest, h: StreamHandlers): Promise<BetaMessage> => {
    claude.calls.push(req)
    if (st.fail) throw st.fail
    const content = st.script.shift() ?? [text('ok')]
    for (const b of content) if (b.type === 'text') { h.start('text'); h.delta('text', b.text) }
    return { id: 'm', type: 'message', role: 'assistant', model: req.model, content, stop_reason: content.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn' } as unknown as BetaMessage
  }
  return { claude, st }
}
export const overloaded = () => new ProviderError('fake', 503, 'upstream down')

export interface X { ctx: Ctx; root: string; main: string; sid: string; claude: FakeClaude; st: ReturnType<typeof flaky>['st']; pushes: { title?: string; message: string }[]; cleared: string[]; clock: { t: number }; counted: { n: number; tainted?: boolean; sources?: string[]; /** The session of every turn that ended. */ ended: string[] } }
export const orig = { ...env }
/** A thread of the Bot that a plugin drives (a mission or workflow step runs in one). */
export const THREAD = 'thread-of-a-plugin'
export function t(name: string, fn: (x: X) => Promise<void>): void {
  test(name, async () => {
    const { claude, st } = flaky()
    const counted: X['counted'] = { n: 0, ended: [] }
    const counter: PluginManifest = { id: 'counter', name: 'Counter', icon: 'x', version: '1.0.0', description: 'd', hot: ['count_it'], outbound: [], defaultEnabled: true, ownsSession: (_c, sid) => sid === THREAD, turnDone: (_c, e) => void counted.ended.push(e.sessionId), tools: [{ name: 'count_it', description: 'd', properties: {}, required: [], readOnly: true, summary: () => 's', run: async (_i, c) => { counted.n++; counted.tainted = c.turn.tainted; counted.sources = [...c.turn.sources]; return 'counted' } }] }
    const { ctx, root, cleanup } = makeCtx(claude, undefined, [counter])
    const a = ctx.agents.ensureMain()
    const pushes: X['pushes'] = [], cleared: string[] = [], clock = { t: 1_800_000_000_000 }
    Object.assign(env, orig, { now: () => clock.t, push: async (_c: Ctx, _a: string, m: { title?: string; message: string }) => void pushes.push(m), clearPush: async (_c: Ctx, id: string) => void cleared.push(id) })
    try { await fn({ ctx, root, main: a.id, sid: a.currentSessionId, claude, st, pushes, cleared, clock, counted }) } finally { Object.assign(env, orig); st.fail = undefined; await idle(ctx, a.id).catch(() => {}); cleanup() }
  })
}

export const idle = (ctx: Ctx, id: string) => waitFor(() => !ctx.loop.isBusy(id) && !ctx.loop.hasActiveRun(id))
export const get = (x: X, id = turnId(x.main, x.sid)): Issue | undefined => issues(x.ctx).get(id)
export const cards = (x: X, id = turnId(x.main, x.sid)): Entry[] => x.ctx.tx.page(x.main, undefined, 500).filter((e) => e.body.kind === 'widget' && (e.body.data as { id?: string }).id === cardId(id))
export const openCards = (x: X): string[] => x.ctx.inbox.open(x.main).filter((i) => i.pluginId === 'failures').map((i) => i.id)
export const users = (x: X): number => x.ctx.msgs.load(x.sid).filter((m) => m.role === 'user').length
/** Send a message while the model is failing with `err`, and wait for the failure to be recorded. */
export async function failTurn(x: X, err: unknown, messageId = 'm1', words = 'do the thing'): Promise<Issue> {
  x.st.fail = err
  await x.ctx.loop.sendPrompt({ agentId: x.main, messageId, text: words })
  await waitFor(() => !!get(x))
  await idle(x.ctx, x.main)
  return get(x)!
}
/** The owner's switch in Settings: automatic retries. */
export const on = (x: X, v = true): void => void x.ctx.settings.put({ plugins: { failures: { autoRetry: v } } }, 'owner')
/** Move the clock to the planned retry and run one pass. */
export async function retryNow(x: X): Promise<void> {
  x.clock.t = get(x)!.retryAt!
  await tick(x.ctx, x.clock.t)
}
/** Ends a job as failed the way a background one does, which wakes its Bot. The wake itself is dropped: these tests run no Bot turn for the job. */
export function endFailed(x: X, id: string, result: string): void {
  Object.assign(x.ctx.loop, { sendPrompt: async () => ({}) })
  try { x.ctx.tasks.finish(id, 'failed', result) } finally { delete (x.ctx.loop as { sendPrompt?: unknown }).sendPrompt }
}
export const failTask = (x: X, over: Partial<Task> & { result?: string } = {}, start: Parameters<Ctx['tasks']['start']>[4] = {}): Task => {
  const { task } = x.ctx.tasks.start(x.main, over.kind ?? 'shell', over.title ?? 'build', undefined, start)
  if (start?.handle?.startsWith('claude-code:')) x.ctx.tasks.finish(task.id, 'failed', over.result, false) // as the runner does: its own plugin tells the Bots
  else endFailed(x, task.id, over.result ?? 'exit 1: boom')
  return x.ctx.tasks.get(task.id)!
}
export const summaryOn = (x: X, id: string): string => (cards(x, id).at(-1)!.body as { data: { summary: string } }).data.summary
