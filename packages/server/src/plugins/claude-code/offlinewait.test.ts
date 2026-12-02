// A computer that is offline is not a crash: the session waits (no restart budget, no failure, no transcript row, one notification) and goes on when it is back.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { CodeNote } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
import { wakeBots } from './botwake.js'
import { done, init, installFake, newRec, say, setup, type Step } from './fakesdk.js'
import { mem } from './memory.js'
import { waitingWord } from './notice.js'
import { MAX_RESTARTS, allowRestart, forgetRestarts } from './recover.js'
import { liveRec, ownerSend, resume, startSession, stop, timing } from './runner.js'
import { env as runnerEnv } from './runner.js'
import { env as clock, events, sessions, type Rec } from './store.js'

const NOW = 1_790_000_000_000
const GONE = 'Failed to spawn Claude Code process: sliger-ubuntu is offline or not responding'
const away = (): Step[] => [{ throw: new Error(GONE) }]
const hello = (ctx: Ctx) => ctx.bridge.hello('box', { label: 'sliger-ubuntu', localRoot: '/', supervised: false, localToolPermission: 'always', capabilities: { shell: true, read: true, ls: true, upload: true, download: true, spawn: true }, platform: 'linux' }, false)
const unplug = (ctx: Ctx) => ctx.bridge.machines.put({ ...ctx.bridge.machines.get('box')!, lastSeen: 0 })
const OLD = /Crashed 3 times|restarting|Waiting for sliger|Failed: |offline or not responding|Tabs restarted|Relay:/i

interface H { ctx: Ctx; root: string; agentId: string; fakes: ReturnType<typeof installFake>['fakes']; notes: CodeNote[]; start(over?: Partial<Rec>): Promise<string>; get(id: string): Rec; rows(id: string): string[]; audit(kind: string): number }
function t(name: string, scripts: Step[][], fn: (x: H) => Promise<void>): void {
  test(name, async () => {
    const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
    setup(ctx, root)
    const fake = installFake(scripts)
    const saved = { ...timing }, origLevel = mem.level, origNow = clock.now, origQuery = runnerEnv.query
    mem.level = () => 50
    clock.now = () => NOW
    timing.retryScale = 0.001; timing.offlineSettleMs = 20; timing.healthyMs = 60_000
    forgetRestarts('probe')
    const notes: CodeNote[] = []
    ctx.hub.subscribe((ch, p) => { if (ch === 'codenote') notes.push(p as CodeNote) })
    hello(ctx); unplug(ctx)
    const agentId = ctx.agents.ensureMain().id
    try {
      await fn({
        ctx, root, agentId, fakes: fake.fakes, notes,
        start: async (over = {}) => { const r = newRec(agentId, root, { origin: 'user', remote: true, machineId: 'box', ...over }); await startSession(ctx, r); return r.id },
        get: (id) => sessions(ctx).get(id)!,
        rows: (id) => events(ctx, id, 0, 1000).flatMap((e) => (e.kind === 'note' ? [e.text] : [])),
        audit: (kind) => ctx.audit.list({ kinds: [kind], limit: 100 }).length,
      })
    } finally {
      for (const s of sessions(ctx).list()) await stop(ctx, s.id).catch(() => {})
      fake.restore(); Object.assign(timing, saved); mem.level = origLevel; clock.now = origNow; runnerEnv.query = origQuery
      cleanup()
    }
  })
}
const budgetUntouched = (id: string): void => { assert.equal(allowRestart(id, NOW), 1, 'the restart budget was never used'); forgetRestarts(id) }
const sent = (f: { pushed: { message: { content: unknown } }[] }): string[] => f.pushed.map((m) => JSON.stringify(m.message.content))

t('an offline computer is a wait, not a crash: no budget, no failure, a notice and ONE notification across repeated resumes', Array.from({ length: 12 }, away), async (x) => {
  const id = await x.start({ sdkSessionId: 'sdk-1' })
  await waitFor(() => x.get(id).notice?.kind === 'offline' && x.get(id).state === 'waiting')
  assert.match(x.get(id).step!, /Waiting for sliger-ubuntu to come back/)
  assert.equal(x.get(id).notice?.machine, 'sliger-ubuntu')
  assert.equal(x.get(id).phase, 'running', 'waiting for a computer is not "needs you"')
  for (let i = 0; i < 4; i++) { // the owner, a Bot, boot and the recovery plugin all come back to it: each ends in the same wait
    await stop(x.ctx, id)
    await resume(x.ctx, id, 'Tabs restarted while you were working. cd there and continue.', undefined, [x.root], { from: 'system', quiet: true })
    assert.equal(x.get(id).notice?.kind, 'offline', 'checked before it spawned')
    await waitFor(() => x.get(id).state === 'waiting')
  }
  assert.equal(x.audit('claude_code_restart'), 0)
  assert.equal(x.get(id).error, undefined)
  budgetUntouched(id)
  assert.deepEqual(x.rows(id).filter((r) => OLD.test(r)), [], 'no status rows in the transcript')
  assert.equal(x.notes.filter((n) => n.kind === 'offline').length, 1, 'one notification for the whole outage')
  assert.equal(x.notes.some((n) => n.kind === 'failed'), false)
  assert.doesNotMatch(JSON.stringify(x.notes), /Failed to spawn|offline or not responding/, 'fixed words only')
})

t('offline then online: it carries on by itself, with the start it never delivered, and nothing counted', [away(), away(), [init(), say('back'), done()]], async (x) => {
  const id = await x.start({ sdkSessionId: 'sdk-1', prompt: 'ship it' })
  await waitFor(() => x.get(id).notice?.kind === 'offline')
  assert.equal(x.fakes.length, 1)
  hello(x.ctx) // the daemon says hello again
  await waitFor(() => x.get(id).state === 'idle')
  assert.equal(x.fakes.length, 3, 'one more try that failed again (waited, no budget), one that worked')
  assert.match(sent(x.fakes[2]!)[0]!, /ship it/, 'the start the computer never saw, not a bare "continue"')
  assert.equal(x.get(id).error, undefined)
  assert.equal(x.get(id).notice, undefined)
  assert.equal(x.audit('claude_code_restart'), 0)
  budgetUntouched(id)
  assert.deepEqual(x.rows(id).filter((r) => OLD.test(r)), [])
})

t('a message to a waiting session is held for the new process and a Bot is told it is waiting, not that it failed', [away(), [init(), say('ok'), done()]], async (x) => {
  const id = await x.start({ sdkSessionId: 'sdk-1' })
  await waitFor(() => x.get(id).notice?.kind === 'offline')
  const r = await ownerSend(x.ctx, id, 'also fix the typo', false)
  assert.equal(r.queued, true, 'held, goes in with the new process')
  assert.ok(liveRec(x.ctx, id), 'still held open')
  assert.match(waitingWord(x.ctx, x.get(id))!, /waiting for sliger-ubuntu/)
  assert.deepEqual(wakeBots(x.ctx, { ...x.get(id), error: GONE, bots: [x.agentId] }, 'failed'), [], 'no failure wake for a wait')
  hello(x.ctx)
  await waitFor(() => x.fakes.length === 2)
})

t('the wait gives up once after its cap, and Stop ends it', [away(), away()], async (x) => {
  timing.offlineMaxMs = 50
  const id = await x.start({ sdkSessionId: 'sdk-1' })
  await waitFor(() => x.get(id).state === 'failed', 3000)
  assert.match(x.get(id).error!, /stayed offline/)
  assert.equal(x.audit('claude_code_restart'), 0)
  timing.offlineMaxMs = 24 * 3600_000
  await resume(x.ctx, id)
  await waitFor(() => x.get(id).state === 'waiting')
  await stop(x.ctx, id, true)
  assert.equal(liveRec(x.ctx, id), undefined)
  assert.equal(x.get(id).state, 'stopped')
})

t('the restart budget resets after a healthy run, and a real crash still counts', [[init(), { end: true }], [init(), say('steady'), { wait: new Promise<void>(() => {}) }]], async (x) => {
  timing.healthyMs = 40
  const id = await x.start({ sdkSessionId: 'sdk-1', remote: undefined, machineId: undefined })
  await waitFor(() => x.fakes.length === 2)
  assert.equal(x.audit('claude_code_restart'), 1)
  await waitFor(() => x.get(id).notice === undefined, 3000) // the healthy timer: problem over
  budgetUntouched(id) // 1, not 2: the crash before it was forgotten
})

t('restarts are notices: a crash loop makes no transcript row and ONE "restarting" notification', Array.from({ length: 6 }, () => [init(), { end: true }] as Step[]), async (x) => {
  const id = await x.start({ remote: undefined, machineId: undefined })
  await waitFor(() => x.get(id).state === 'failed')
  assert.equal(x.audit('claude_code_restart'), MAX_RESTARTS)
  assert.deepEqual(x.rows(id).filter((r) => OLD.test(r)), [])
  assert.equal(x.get(id).notice?.kind, 'crashed')
  assert.equal(x.get(id).notice?.text, 'Crashed 3 times in 5 minutes; not restarting again')
  assert.equal(x.notes.filter((n) => n.kind === 'restarting').length, 1)
})

t('the relay prompt reaches the model, with no row for the owner', [[init(), say('on it'), done()]], async (x) => {
  const id = await x.start({ remote: undefined, machineId: undefined, sdkSessionId: 'sdk-1', state: 'idle' })
  await waitFor(() => x.get(id).state === 'idle')
  await stop(x.ctx, id)
  const text = `Tabs restarted while you were working. cd into ${x.root} and continue where you left off.`
  x.fakes.length = 0
  await resume(x.ctx, id, text, undefined, [x.root], { from: 'system', quiet: true })
  await waitFor(() => x.fakes.length === 1 && sent(x.fakes[0]!).length === 1)
  assert.match(sent(x.fakes[0]!)[0]!, /Tabs restarted while you were working/)
  assert.deepEqual(x.rows(id).filter((r) => /Relay|Tabs restarted/.test(r)), [])
})
