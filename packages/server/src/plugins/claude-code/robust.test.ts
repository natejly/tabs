// Runner robustness: crash auto-continue, transient retry, usage-limit wait, force stop, steer while starting, error excerpt.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Ctx } from '../../ctx.js'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
import { done, Gate, init, installFake, newRec, say, setup, type Step } from './fakesdk.js'
import { mem } from './memory.js'
import { MAX_RESTARTS, RESTART_WINDOW_MS, allowRestart, errorExcerpt } from './recover.js'
import { MAX_RETRIES, backoffMs, hhmm, isTransient, isUsageLimit, resetAt } from './retry.js'
import { interrupt, liveRec, resume, resumeNow, startSession, steer, stop, timing } from './runner.js'
import { env as runnerEnv } from './runner.js'
import { config, env as clock, events, saveConfig, sessions, type Rec } from './store.js'

const NOW = 1_790_000_000_000
interface H { ctx: Ctx; root: string; agentId: string; fakes: ReturnType<typeof installFake>['fakes']; start(over?: Partial<Rec>): Promise<string>; get(id: string): Rec; notes(id: string): string[]; audit(kind: string): number }

function t(name: string, scripts: Step[][], fn: (x: H) => Promise<void>): void {
  test(name, async () => {
    const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
    setup(ctx, root)
    const fake = installFake(scripts)
    const origLevel = mem.level, origNow = clock.now, origScale = timing.retryScale, origInt = timing.interruptMs, origQuery = runnerEnv.query
    mem.level = () => 50
    clock.now = () => NOW
    timing.retryScale = 0.001
    const agentId = ctx.agents.ensureMain().id
    try {
      await fn({
        ctx, root, agentId, fakes: fake.fakes,
        start: async (over = {}) => { const r = newRec(agentId, root, { origin: 'user', ...over }); await startSession(ctx, r); return r.id },
        get: (id) => sessions(ctx).get(id)!,
        notes: (id) => events(ctx, id, 0, 1000).flatMap((e) => (e.kind === 'note' ? [e.text] : [])),
        audit: (kind) => ctx.audit.list({ kinds: [kind], limit: 100 }).length,
      })
    } finally {
      for (const s of sessions(ctx).list()) await stop(ctx, s.id).catch(() => {})
      fake.restore(); mem.level = origLevel; clock.now = origNow; timing.retryScale = origScale; timing.interruptMs = origInt; runnerEnv.query = origQuery
      cleanup()
    }
  })
}
const failedResult = (text: string): Step => ({ ...(done() as object), is_error: true, result: text }) as Step
const sentText = (f: { pushed: { message: { content: unknown } }[] }): string[] => f.pushed.map((m) => JSON.stringify(m.message.content))

// ---- 1. crash -> auto-continue -> cap ----
t('a process that ends mid-turn is resumed from its session id with a continue message, and the restart is audited', [[init(), say('working'), { end: true }], [init(), say('back'), done()]], async (x) => {
  const id = await x.start()
  await waitFor(() => x.get(id).state === 'idle')
  assert.equal(x.fakes.length, 2)
  assert.equal((x.fakes[1]!.options as { resume?: string }).resume, 'sdk-1')
  assert.match(sentText(x.fakes[1]!)[0]!, /interrupted/)
  assert.ok(x.notes(id).some((n) => /restarting \(1\/3\)/.test(n)))
  assert.equal(x.audit('claude_code_restart'), 1)
  assert.equal(x.get(id).error, undefined)
})

t('crash restarts are capped at 3 in 5 minutes, then the session fails as before', Array.from({ length: 6 }, () => [init(), { end: true }] as Step[]), async (x) => {
  const id = await x.start()
  await waitFor(() => x.get(id).state === 'failed')
  assert.equal(x.fakes.length, 1 + MAX_RESTARTS)
  assert.equal(x.audit('claude_code_restart'), MAX_RESTARTS)
  assert.match(x.get(id).error!, /ended unexpectedly/)
})

test('allowRestart: 3 per 5 minutes, the window slides', () => {
  assert.deepEqual([0, 1000, 2000, 3000].map((n) => allowRestart('w', n)), [1, 2, 3, undefined])
  assert.equal(allowRestart('w', RESTART_WINDOW_MS + 1), 3) // the first fell out of the window, so one slot is free
})

t('a stop is not a crash: no restart', [[init(), say('x')], [init()]], async (x) => {
  const id = await x.start()
  await waitFor(() => x.get(id).sdkSessionId === 'sdk-1')
  await stop(x.ctx, id)
  await new Promise((r) => setTimeout(r, 50))
  assert.equal(x.fakes.length, 1)
  assert.equal(x.get(id).state, 'stopped')
})

// ---- 2. transient provider errors ----
test('backoff doubles from 1s and caps at 30s; limits are not transient', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 7].map(backoffMs), [1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000])
  for (const m of ['API Error: 529 overloaded_error', 'API Error: 503 Service Unavailable', 'server overloaded', 'read ECONNRESET']) assert.ok(isTransient(m), m)
  for (const m of ['Claude AI usage limit reached|1760000000', 'API Error: 429 rate limit exceeded', 'You\'ve hit your limit \u00b7 resets 3pm', 'invalid api key']) assert.ok(!isTransient(m), m)
  assert.ok(isUsageLimit('Claude AI usage limit reached|1760000000'))
})

t('a transient error result is retried with backoff in the same session, then the turn goes on', [[init(), failedResult('API Error: 529 overloaded_error'), { wait: new Gate().promise }]], async (x) => {
  const id = await x.start()
  await waitFor(() => sentText(x.fakes[0]!).length === 2) // the first message, then the continue after 1s x scale
  assert.match(sentText(x.fakes[0]!)[1]!, /Continue/)
  assert.ok(x.notes(id).some((n) => /retrying in 1s \(1\/5\)/.test(n)))
  assert.equal(x.get(id).error, undefined) // not a failure yet
})

t('after 5 tries a transient error ends the turn as before', [[init(), ...Array.from({ length: MAX_RETRIES + 1 }, () => failedResult('API Error: 529 overloaded_error')), { wait: new Gate().promise }]], async (x) => {
  const id = await x.start()
  await waitFor(() => x.get(id).state === 'idle')
  assert.equal(x.notes(id).filter((n) => /Provider error: retrying/.test(n)).length, MAX_RETRIES)
  assert.match(x.get(id).error!, /529/)
})

t('a thrown transient error restarts after its backoff; a message sent meanwhile goes to the new process', [[init(), { throw: new Error('API Error: 529 overloaded') }], [init(), done(), { wait: new Gate().promise }]], async (x) => {
  timing.retryScale = 0.2 // 200 ms: room to steer inside the wait
  const id = await x.start()
  await waitFor(() => /Retrying in 1s/.test(x.get(id).step ?? ''))
  await steer(x.ctx, id, 'while you wait')
  await waitFor(() => x.fakes.length === 2 && sentText(x.fakes[1]!).some((m) => /while you wait/.test(m)))
  assert.equal(x.audit('claude_code_restart'), 1)
})

t('Stop turn during a restart backoff ends the session cleanly: not live, nothing respawns, and Resume works', [[init(), { throw: new Error('API Error: 529 overloaded') }], [init(), done(), { wait: new Gate().promise }]], async (x) => {
  timing.retryScale = 0.2
  const id = await x.start()
  await waitFor(() => /Retrying in 1s/.test(x.get(id).step ?? ''))
  await interrupt(x.ctx, id)
  assert.equal(liveRec(x.ctx, id), undefined, 'no live record with a dead process behind it')
  assert.equal(x.get(id).state, 'idle'); assert.equal(!!x.get(id).live, false)
  await new Promise((r) => setTimeout(r, 350)) // past the backoff
  assert.equal(x.fakes.length, 1, 'the stopped restart never spawns')
  assert.equal(await resume(x.ctx, id), undefined)
  await waitFor(() => x.fakes.length === 2)
})

// ---- 3. usage-limit wait ----
test('resetAt reads an epoch, an ISO time, and a wall-clock time with or without a zone', () => {
  const now = Date.UTC(2026, 10, 22, 12, 0, 0)
  assert.equal(resetAt(`limit reached|${now / 1000 + 600}`, now), now + 600_000)
  assert.equal(resetAt('limit, resets 2026-11-22T15:30:00Z', now), Date.UTC(2026, 10, 22, 15, 30))
  assert.equal(resetAt("You've hit your limit \u00b7 resets 3pm (America/New_York)", now), Date.UTC(2026, 10, 22, 20, 0)) // EST = UTC-5
  assert.equal(resetAt('limit resets 11am (UTC)', now), Date.UTC(2026, 10, 23, 11, 0)) // already past today
  assert.equal(resetAt('limit resets 12:30am (Asia/Tokyo)', now), Date.UTC(2026, 10, 22, 15, 30)) // 00:30 JST on the 23rd
  const local = resetAt('limit resets 3:45pm', now)!
  assert.ok(local > now && local - now <= 86_400_000 && hhmm(local) === '15:45')
  assert.equal(resetAt('usage limit reached', now), undefined) // no stated time: a plain failure
  assert.equal(resetAt('limit resets 5pm (Not/AZone)', now), undefined)
})

const limitMsg = `Claude AI usage limit reached|${NOW / 1000 + 3600}` // an hour after the test clock
t('a usage limit with a reset time parks the session as waiting, then continues it at that time', [[init(), failedResult(limitMsg), { wait: new Gate().promise }]], async (x) => {
  timing.retryScale = 0.00005 // an hour becomes 180 ms
  const id = await x.start()
  await waitFor(() => x.get(id).state === 'waiting')
  assert.match(x.get(id).step!, /^Resumes at \d\d:\d\d$/)
  assert.ok(x.notes(id).some((n) => /Usage limit reached\. Resumes at \d\d:\d\d/.test(n)))
  assert.equal(x.get(id).error, undefined)
  await waitFor(() => sentText(x.fakes[0]!).length === 2)
  assert.match(sentText(x.fakes[0]!)[1]!, /Continue/)
  assert.equal(x.get(id).state, 'running')
  assert.equal(x.audit('claude_code_limit_wait'), 1)
})

t('Resume now ends the usage-limit wait at once; with no wait there is nothing to resume', [[init(), failedResult(limitMsg), { wait: new Gate().promise }]], async (x) => {
  const id = await x.start()
  await waitFor(() => x.get(id).state === 'waiting')
  assert.match(x.get(id).step!, /^Resumes at /)
  assert.ok(!x.get(id).waiting, 'no ask: the header must not call it Needs you')
  resumeNow(x.ctx, id)
  await waitFor(() => sentText(x.fakes[0]!).length === 2)
  assert.match(sentText(x.fakes[0]!)[1]!, /Continue/)
  assert.equal(x.get(id).state, 'running')
  assert.throws(() => resumeNow(x.ctx, id), (e: { status?: number }) => e.status === 409)
})

t('a usage limit without a reset time fails as before', [[init(), failedResult('Claude AI usage limit reached'), { wait: new Gate().promise }]], async (x) => {
  const id = await x.start()
  await waitFor(() => x.get(id).state === 'idle')
  assert.match(x.get(id).error!, /usage limit/)
})

t('stopping or messaging the session cancels the scheduled resume', [[init(), failedResult(limitMsg), { wait: new Gate().promise }], [init(), failedResult(limitMsg), { wait: new Gate().promise }]], async (x) => {
  timing.retryScale = 0.0003 // ~1 s: long enough that a loaded machine still sees 'waiting'
  const a = await x.start()
  await waitFor(() => x.get(a).state === 'waiting')
  await stop(x.ctx, a)
  const b = await x.start()
  await waitFor(() => x.get(b).state === 'waiting')
  await steer(x.ctx, b, 'never mind, do this instead') // ends the wait and goes out now
  assert.equal(x.get(b).state, 'running')
  await new Promise((r) => setTimeout(r, 1500)) // past the ~1.1 s resume
  assert.equal(sentText(x.fakes[0]!).length, 1, 'the stopped session got no continue')
  assert.equal(sentText(x.fakes[1]!).length, 2)
  assert.match(sentText(x.fakes[1]!)[1]!, /never mind/)
  assert.ok(!sentText(x.fakes[1]!).some((m) => /Continue where/.test(m)), 'the messaged session got no timed continue')
  assert.equal(x.get(a).state, 'stopped')
})

// ---- 4. force stop ----
t('an interrupt the process does not confirm in time says so and leaves Force stop (the Stop route) to kill it', [[init(), say('stuck'), { wait: new Gate().promise }]], async (x) => {
  const base = runnerEnv.query
  runnerEnv.query = ((p: Parameters<typeof base>[0]) => Object.assign(base(p), { interrupt: () => new Promise<void>(() => {}) })) as never
  timing.interruptMs = 50
  const id = await x.start()
  await waitFor(() => x.get(id).sdkSessionId === 'sdk-1')
  await interrupt(x.ctx, id) // resolves instead of hanging
  assert.match(x.get(id).step!, /Force stop/)
  assert.equal(x.get(id).state, 'running')
  assert.equal(x.audit('claude_code_interrupt_unconfirmed'), 1)
  await stop(x.ctx, id)
  assert.equal(x.get(id).state, 'stopped')
  assert.ok(x.fakes[0]!.closed)
})

// ---- 5. steer while starting ----
t('a message sent while the session is still starting is delivered behind the first turn, not dropped or refused', [[init(), say('hi'), done(), { wait: new Gate().promise }]], async (x) => {
  const r = newRec(x.agentId, x.root, { origin: 'user' })
  const started = startSession(x.ctx, r) // no await: the process does not exist yet
  await steer(x.ctx, r.id, 'early words')
  await started
  await waitFor(() => sentText(x.fakes[0]!).length === 2)
  assert.match(sentText(x.fakes[0]!)[1]!, /early words/)
  assert.ok(x.notes(r.id).some((n) => /\(queued\): early words/.test(n)))
})

const initGate = new Gate()
t('a steer at now before the engine reports init is queued, not sent as an interrupt', [[{ wait: initGate.promise }, init(), say('hi'), done(), { wait: new Gate().promise }]], async (x) => {
  const id = await x.start()
  await steer(x.ctx, id, 'before init', 'now')
  assert.ok(x.notes(id).some((n) => /\(queued\): before init/.test(n)), 'queued like a next message')
  assert.equal(sentText(x.fakes[0]!).length, 1)
  initGate.open()
  await waitFor(() => sentText(x.fakes[0]!).length === 2) // delivered behind the first turn
  assert.match(sentText(x.fakes[0]!)[1]!, /before init/)
})

// ---- 6. error excerpt ----
test('errorExcerpt keeps the last error-like line, one line, scrubbed, at most 512 chars', () => {
  const tail = ['starting', 'ERROR: auth failed for Bearer abcdefghijklmnopqrstuvwxyz0123456789 key sk-ant-api03-AAAAAAAAAAAAAAAAAAAAAAAAAAAA', 'done cleanup'].join('\n')
  const ex = errorExcerpt(tail)
  assert.match(ex, /^ERROR: auth failed/)
  assert.ok(!/abcdefghijklmnop|sk-ant-api03-AAAA/.test(ex), ex)
  assert.ok(!ex.includes('\n'))
  assert.equal(errorExcerpt(`Error: ${'word '.repeat(300)}`).length, 512)
  assert.equal(errorExcerpt('just a line'), 'just a line')
  assert.equal(errorExcerpt(undefined), '')
})

t('a failure shows the scrubbed excerpt, not the raw stderr dump', [[init(), { stderr: `${'noise\n'.repeat(500)}fatal: request failed with token sk-ant-api03-ZZZZZZZZZZZZZZZZZZZZZZZZZZZZ\ntrailing chatter\n` }, { throw: new Error('process exited with code 1') }], ...Array.from({ length: 3 }, () => [init(), { stderr: 'fatal: request failed with token sk-ant-api03-ZZZZZZZZZZZZZZZZZZZZZZZZZZZZ\ntrailing chatter\n' }, { throw: new Error('process exited with code 1') }] as Step[])], async (x) => {
  const id = await x.start()
  await waitFor(() => x.get(id).state === 'failed')
  const e = x.get(id).error!
  assert.match(e, /process exited with code 1/)
  assert.match(e, /fatal: request failed/)
  assert.ok(!/ZZZZZZZZ/.test(e), 'secret scrubbed')
  assert.ok(!/noise/.test(e) && e.split('\n').length === 2, 'one excerpt line, no dump')
})

// ---- #9: a crash restart goes through the same checks as a resume, and the budget is the chain's ----
t('#9: a crash restart carries the spent cost: the next process gets the cap minus what the chain spent, and none once it is spent', [[init(), done({ cost: 4 }), say('more'), { end: true }], [init(), done({ cost: 7 }), say('more'), { end: true }], [init(), say('never')]], async (x) => {
  saveConfig(x.ctx, { ...config(x.ctx), maxBudgetUsd: 10 }) // an owner-set cap
  const id = await x.start()
  await waitFor(() => x.fakes.length >= 3 || x.get(id).state === 'failed')
  assert.equal((x.fakes[0]!.options as { maxBudgetUsd?: number }).maxBudgetUsd, 10)
  assert.equal((x.fakes[1]!.options as { maxBudgetUsd?: number }).maxBudgetUsd, 6)
  await waitFor(() => x.get(id).state === 'failed')
  assert.equal(x.fakes.length, 2) // 4 + 7 >= 10: no third process
  assert.match(x.get(id).error!, /Budget of \$10 reached/)
})

t('no budget set (the default): a crash restart is not capped and no process gets maxBudgetUsd', [[init(), done({ cost: 40 }), say('more'), { end: true }], [init(), done({ cost: 70 }), say('more'), { end: true }], [init(), say('third')]], async (x) => {
  assert.equal(config(x.ctx).maxBudgetUsd, undefined)
  const id = await x.start()
  await waitFor(() => x.fakes.length >= 3 || x.get(id).state === 'failed')
  assert.equal(x.fakes.length, 3, x.get(id).error)
  for (const f of x.fakes) assert.ok(!('maxBudgetUsd' in (f.options as object)))
})

t('#9: a crash restart does not bypass the session cap (admit)', [[init(), { wait: new Gate().promise }], [init(), say('x'), { end: true }], [init(), say('never')]], async (x) => {
  const a = await x.start() // fills a slot
  assert.ok(a)
  saveConfig(x.ctx, { ...config(x.ctx), maxSessions: 2 })
  const b = await x.start()
  saveConfig(x.ctx, { ...config(x.ctx), maxSessions: 1 }) // the cap drops while b runs: its restart must not take a second slot
  await waitFor(() => x.get(b).state === 'failed')
  assert.equal(x.fakes.length, 2)
})

t('#9: the limit-wait timer does nothing once Tabs is stopped', [[init(), failedResult(limitMsg), { wait: new Gate().promise }]], async (x) => {
  timing.retryScale = 0.00005
  const id = await x.start()
  await waitFor(() => x.get(id).state === 'waiting')
  x.ctx.settings.setHalted(true) // flipped without haltSessions reaching the timer
  await new Promise((r) => setTimeout(r, 400))
  assert.equal(sentText(x.fakes[0]!).length, 1) // no Continue was sent
  x.ctx.settings.setHalted(false)
})
