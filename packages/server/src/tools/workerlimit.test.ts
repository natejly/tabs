import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import type { Task } from '@boathouse/protocol'
import type { BetaMessage, Block, StreamHandlers, TurnRequest } from '../claude.js'
import type { Ctx } from '../ctx.js'
import type { PluginManifest } from '../plugins/types.js'
import { FakeClaude, makeCtx, text, toolUse, waitFor } from '../testutil.js'
import { uid } from '../util.js'
import { RUN_NOTICE, taskTools, WORKER_LIMITS, WORKERS_NOTICE } from './task.js'
import type { ToolCtx } from './types.js'

const SHIPPED = WORKER_LIMITS.starts
beforeEach(() => { WORKER_LIMITS.starts = 3 })

const asText = (m: TurnRequest['messages'][number] | undefined): string => JSON.stringify(m?.content ?? '')
type Call = [name: string, input: Record<string, unknown>]
const job: Call = ['task', { description: 'improve it', prompt: 'make it better' }]

/** A Bot that answers every message, a worker's result included, with what `next` gives; after a tool result it says what came back. Workers just finish. */
class Delegator extends FakeClaude {
  /** What the parent was told, newest last: wakes and tool results. */
  heard: string[] = []
  private n = 0
  constructor(private next: (said: string) => Call[] = () => [job]) { super([]) }
  override async stream(req: TurnRequest, h: StreamHandlers): Promise<BetaMessage> {
    const say = (content: Block[], stop: string) => ({ id: 'm', type: 'message', role: 'assistant', model: req.model, content, stop_reason: stop }) as unknown as BetaMessage
    const speak = (s: string) => (h.start('text'), h.delta('text', s), say([text(s)], 'end_turn'))
    const last = asText(req.messages.at(-1))
    if (/You are a subagent working for|Follow-up on the same job/.test(asText(req.messages[0]) + last)) return speak(`result ${++this.n}`)
    this.heard.push(last)
    if (last.includes('"tool_result"')) return speak(last.includes('Not started') ? 'I stopped here.' : 'Under way.')
    const calls = this.next(last)
    return calls.length ? say(calls.map(([name, input]) => toolUse(`t${++this.n}`, name, input)), 'tool_use') : speak('Nothing to do.')
  }
}

const workers = (ctx: Ctx, id: string): Task[] => ctx.tasks.list(id).filter((x) => x.kind === 'subagent')
const notices = (ctx: Ctx, id: string, want = WORKERS_NOTICE.id): number => ctx.tx.page(id, undefined, 500).filter((e) => e.body.kind === 'notice' && e.body.text === want).length
const refused = (ctx: Ctx, id: string): string[] => ctx.tx.page(id, undefined, 500).flatMap((e) => (e.body.kind === 'tool_call' && e.body.status === 'error' ? [e.body.output ?? ''] : []))
const say = (ctx: Ctx, agentId: string, t: string, o: Record<string, unknown> = {}) => ctx.loop.sendPrompt({ agentId, messageId: uid(), text: t, ...o })
/** Every worker is done and every turn its result started has ended. */
async function settled(ctx: Ctx, id: string): Promise<void> {
  let quiet = 0
  await waitFor(() => (quiet = workers(ctx, id).some((x) => x.status === 'running') || ctx.loop.hasActiveRun(id) ? 0 : quiet + 1) > 5)
}
async function rig(claude: Delegator, fn: (x: { ctx: Ctx; id: string }) => Promise<void>, also: PluginManifest[] = []): Promise<void> {
  const { ctx, cleanup } = makeCtx(claude, undefined, also)
  try { await fn({ ctx, id: ctx.agents.ensureMain().id }) } finally { cleanup() }
}

test('a chain of workers stops at the limit with one notice, its last result is delivered, and an owner message starts a new count', async () => {
  const claude = new Delegator()
  await rig(claude, async ({ ctx, id }) => {
    await say(ctx, id, 'keep improving this')
    await settled(ctx, id)
    assert.equal(workers(ctx, id).length, 3) // the results that came in between did not reset the count
    assert.ok(workers(ctx, id).every((x) => x.status === 'done'))
    assert.equal(notices(ctx, id), 1)
    const last = workers(ctx, id).at(-1)!.result!
    assert.ok(claude.heard.some((x) => x.includes(last)), 'the last result reached the Bot')
    assert.match(refused(ctx, id).at(-1)!, /3 background jobs .* in the last hour with no message from the owner.*Stop here/)

    // Something else wakes the Bot: still held, and no second notice.
    await say(ctx, id, 'a job finished', { initiator: 'task' })
    await settled(ctx, id)
    assert.equal(workers(ctx, id).length, 3)
    assert.equal(notices(ctx, id), 1)

    await say(ctx, id, 'continue')
    await settled(ctx, id)
    assert.equal(workers(ctx, id).length, 6)
    assert.equal(notices(ctx, id), 2)
  })
})

test('calls made side by side share the count: the ones past the limit are refused, with one notice', async () => {
  await rig(new Delegator(), async ({ ctx, id }) => {
    ctx.settings.put({ loop: { subagentMaxConcurrent: 10 } }, 'owner')
    ctx.agents.create({ name: 'Scout' })
    const agent = ctx.agents.get(id)!
    const c = { ctx, t: { agent, tAgentId: id, tSessionId: agent.currentSessionId, mSessionId: agent.currentSessionId }, turn: { quiet: false, tainted: false, sources: new Set<string>(), source: 'user' }, source: 'user', isChild: false, signal: new AbortController().signal } as unknown as ToolCtx
    const ask = taskTools.find((x) => x.name === 'ask_bot')! // it waits before it starts, so all five are past the first check together
    const out = await Promise.allSettled(Array.from({ length: 5 }, () => ask.run({ bot: 'Scout', question: 'what now?' }, c)))
    assert.deepEqual(out.map((x) => x.status), ['fulfilled', 'fulfilled', 'fulfilled', 'rejected', 'rejected'])
    assert.equal(workers(ctx, id).length, 3)
    assert.equal(notices(ctx, id), 1)
  })
})

test('past the limit the owner is not asked to approve an ask that would not run', async () => {
  WORKER_LIMITS.starts = 0
  const rounds: Call[][] = [[['ask_bot', { bot: 'Scout', question: 'what now?' }]]]
  await rig(new Delegator(() => rounds.shift() ?? []), async ({ ctx, id }) => {
    ctx.settings.put({ crew: { concierge: 'suggest' } }, 'owner')
    ctx.agents.create({ name: 'Scout' })
    await say(ctx, id, 'what now?')
    await waitFor(() => refused(ctx, id).length === 1)
    assert.equal(ctx.tx.page(id).filter((e) => e.body.kind === 'approval').length, 0)
    await settled(ctx, id)
  })
})

test('private asks and follow-ups to one worker count too; another Bot has its own count', async () => {
  let first = ''
  const ask: Call = ['ask_bot', { bot: 'Scout', question: 'what now?' }]
  const plan: (() => Call)[] = [() => job, () => ask, () => ['task', { description: 'more', prompt: 'more', worker: first }], () => ask]
  const claude = new Delegator((said) => (said.includes('other bot') ? [job] : plan.length ? [plan.shift()!()] : []))
  await rig(claude, async ({ ctx, id }) => {
    const scout = ctx.agents.create({ name: 'Scout' }).id
    await say(ctx, id, 'go')
    await settled(ctx, id)
    first = workers(ctx, id)[0]!.id
    while (plan.length) { await say(ctx, id, 'next', { initiator: 'task' }); await settled(ctx, id) } // an ask is waited for in the turn, so no result wakes the Bot after it
    assert.deepEqual(workers(ctx, id).map((x) => x.title), ['improve it', 'Asked Scout', 'more'])
    assert.equal(workers(ctx, id)[2]!.worker, first)
    assert.match(refused(ctx, id).at(-1)!, /Not started/)
    assert.equal(notices(ctx, id), 1)

    await say(ctx, scout, 'other bot')
    await waitFor(() => workers(ctx, scout).length === 1)
    await settled(ctx, scout)
    assert.equal(notices(ctx, scout), 0)
  })
})

test('only the owner’s own words reset the count', async () => {
  await rig(new Delegator(), async ({ ctx, id }) => {
    await say(ctx, id, 'go')
    await settled(ctx, id)
    await say(ctx, id, 'text a plugin wrote for the owner', { scripted: true })
    await settled(ctx, id)
    await say(ctx, id, 'a message from a Bot', { initiator: 'agent', from: { agentId: 'x', name: 'Scout', hop: 1 } })
    await settled(ctx, id)
    assert.equal(workers(ctx, id).length, 3)
    assert.equal(notices(ctx, id), 1)
  })
})

test('starts over an hour old are not counted, starts inside the hour are, however long ago the owner wrote', async () => {
  await rig(new Delegator(), async ({ ctx, id }) => {
    await say(ctx, id, 'go')
    await settled(ctx, id)
    const ago = (min: number) => Date.now() - min * 60_000
    // The owner's message is the oldest of all: only the window can leave a start out.
    ctx.db.prepare("UPDATE entries SET data=json_set(data,'$.createdAt',?) WHERE kind='user_message'").run(ago(180))
    const started = ctx.db.prepare("UPDATE tasks SET data=json_set(data,'$.startedAt',?) WHERE id=?")
    for (const [i, min] of [61, 61, 59].entries()) started.run(ago(min), workers(ctx, id)[i]!.id)
    await say(ctx, id, 'a job finished', { initiator: 'task' })
    await settled(ctx, id)
    assert.equal(workers(ctx, id).length, 3 + 2) // the one inside the hour still takes a place
    assert.equal(notices(ctx, id), 1) // the owner has been told since they last wrote
  })
})

test('another chat of the same Bot has its own count and its own notice', async () => {
  // A plugin's thread (a mission's, a workflow's) can be written to beside the open chat.
  const threads: PluginManifest = { id: 'zzthreads', name: 'ZZ', icon: 'x', version: '1', description: 'zz', tools: [], hot: [], outbound: [], defaultEnabled: false, ownsSession: () => true }
  await rig(new Delegator(), async ({ ctx, id }) => {
    await say(ctx, id, 'go')
    await settled(ctx, id)
    const first = ctx.agents.get(id)!.currentSessionId, second = ctx.agents.fresh(id).currentSessionId
    await say(ctx, id, 'a job finished', { initiator: 'task' }) // not the owner: a message of theirs would reset the count by itself
    await settled(ctx, id)
    for (const sid of [first, second]) {
      assert.equal(workers(ctx, id).filter((x) => x.sessionId === sid).length, 3)
      assert.equal(ctx.tx.page(id, undefined, 500, sid).filter((e) => e.body.kind === 'notice' && e.body.text === WORKERS_NOTICE.id).length, 1)
    }
    // The owner's own words in one chat start a new count there, and leave the other at its limit.
    await say(ctx, id, 'carry on', { sessionId: second })
    await settled(ctx, id)
    await say(ctx, id, 'a job finished', { initiator: 'task', sessionId: first })
    await settled(ctx, id)
    assert.deepEqual([first, second].map((sid) => workers(ctx, id).filter((x) => x.sessionId === sid).length), [3, 6])
  }, [threads])
})

test('the owner’s tap on Retry runs the failed job in a chat at its limit, and starts a new count like a message', async () => {
  const retried = { description: 'fix the footer', prompt: 'fix it' }
  await rig(new Delegator((said) => [said.includes('The owner tapped Retry') ? ['task', retried] : job]), async ({ ctx, id }) => {
    await say(ctx, id, 'go')
    await settled(ctx, id)
    const { task } = ctx.tasks.start(id, 'subagent', retried.description, undefined, { sessionId: ctx.agents.get(id)!.currentSessionId })
    ctx.tasks.finish(task.id, 'failed', 'No tools ran', false, undefined, { tool: 'task', input: retried })
    await say(ctx, id, 'a job finished', { initiator: 'task' })
    await settled(ctx, id)
    assert.equal(workers(ctx, id).length, 3 + 1) // held
    assert.equal(notices(ctx, id), 1)

    assert.equal(ctx.tasks.retry(task.id), true)
    await settled(ctx, id)
    assert.deepEqual(workers(ctx, id).slice(4).map((x) => [x.title, x.status]), [['fix the footer', 'done'], ['improve it', 'done'], ['improve it', 'done']]) // the job itself, then the chain up to the limit again
    assert.equal(notices(ctx, id), 2) // and the owner is told again
  })
})

test('a routine that starts one worker per run never reaches the limit; one run that starts too many is held back', async () => {
  let per = 1
  const claude = new Delegator(() => Array.from({ length: per }, () => ['task', { description: 'check', prompt: 'check it', background: false }] as Call))
  await rig(claude, async ({ ctx, id }) => {
    ctx.settings.put({ loop: { subagentMaxConcurrent: 10 } }, 'owner')
    const run = () => ctx.loop.runIsolated({ agent: ctx.agents.get(id)!, text: 'check the site', wrapAs: 'Site check', why: 'Routine "Site check" ran', routine: { id: 'r1', runId: uid() } })
    for (let i = 0; i < 6; i++) await run()
    assert.equal(workers(ctx, 'rt:r1').length, 6)
    assert.equal(notices(ctx, id, RUN_NOTICE.id), 0)

    per = 5
    await run()
    await run()
    assert.equal(workers(ctx, 'rt:r1').length, 6 + 3 + 3)
    assert.equal(notices(ctx, id, RUN_NOTICE.id), 1) // in the Bot's own chat: a run's scope is hidden
    assert.equal(notices(ctx, id), 0)
  })
})

test('the shipped limit is generous', () => { assert.equal(SHIPPED, 40) })
