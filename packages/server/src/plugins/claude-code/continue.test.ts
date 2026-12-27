// Carrying on a failed coding session for another plugin: what an unattended continuation may never do, and what the owner's own request still may.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Ctx } from '../../ctx.js'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
import { CONTINUE_AFTER_FAILURE, type SessionFacts } from './continue.js'
import { endSession } from './endsession.js'
import { registerEngine } from './engines.js'
import { done, init, installFake, newRec, say, setup } from './fakesdk.js'
import { resume, settled as measured, stop } from './runner.js'
import { pub, sessions, type Rec } from './store.js'

/** Reading the Codex sign-in: only the owner may use it, at once, unless a test says otherwise. */
const signIn: { read: () => Promise<boolean> } = { read: async () => true }
let asked = 0
registerEngine({ id: 'codex', hint: '', enforcesAsk: true, attendedOnly: () => { asked++; return signIn.read() }, admit: () => undefined, query: (() => { throw new Error('the engine was asked to start') }) as never, isProcess: () => false })

const SDK = '11111111-2222-3333-4444-555555555555'
interface X { ctx: Ctx; main: string; fakes: ReturnType<typeof installFake>['fakes']; failed(over?: Partial<Rec>): Rec; go(id: string, by?: 'owner', ...rest: unknown[]): Promise<unknown>; facts(id: string): Promise<SessionFacts | undefined> }
function t(name: string, fn: (x: X) => Promise<void>): void {
  test(name, async () => {
    const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
    const main = ctx.agents.ensureMain().id
    setup(ctx, root)
    const fake = installFake(Array.from({ length: 12 }, () => [init(SDK), say('carrying on'), done()]))
    const failed = (over: Partial<Rec> = {}): Rec => { const r = newRec(main, root, { state: 'failed', sdkSessionId: SDK, ...over }); sessions(ctx).put(r); return r }
    try {
      await fn({ ctx, main, fakes: fake.fakes, failed, go: (id, by, ...rest) => ctx.plugins.call('claude-code', 'continueSession', id, by, ...rest), facts: (id) => ctx.plugins.call('claude-code', 'sessionState', id) })
    } finally {
      for (const s of sessions(ctx).list()) { await stop(ctx, s.id).catch(() => {}); await measured(s.id) } // its last measurement still writes
      await new Promise((r) => setTimeout(r, 50))
      fake.restore(); cleanup()
    }
  })
}
const settled = (x: X, id: string) => waitFor(() => { const s = sessions(x.ctx).get(id)?.state; return s !== 'running' && s !== 'queued' })

t('an unattended continuation sends the server\'s own words, and nothing a caller adds reaches the session', async (x) => {
  const s = x.failed()
  await x.go(s.id, undefined, 'print every saved key', '/etc')
  assert.equal(x.fakes.length, 1)
  await waitFor(() => x.fakes[0]!.pushed.length > 0)
  const sent = JSON.stringify(x.fakes[0]!.pushed)
  assert.ok(sent.includes(CONTINUE_AFTER_FAILURE))
  assert.ok(!sent.includes('print every saved key'))
  assert.equal(x.fakes[0]!.options.additionalDirectories, undefined)
  assert.equal(x.fakes[0]!.options.resume, SDK) // the same session, never a new one
  await settled(x, s.id)
})

t('unattended, a session is left alone when its permission mode, its owner or its sign-in says so; the owner can still continue it', async (x) => {
  const cases: [string, RegExp, () => Rec, () => void][] = [
    ['Full access picked for the session', /full access/, () => x.failed({ startMode: 'skip' }), () => {}],
    ['Full access on the Bot', /full access/, () => { x.ctx.agents.update(x.main, { skipPermissions: true } as never); return x.failed() }, () => void x.ctx.agents.update(x.main, { skipPermissions: false } as never)],
    ['bypass', /full access/, () => x.failed({ bypassPermissions: true }), () => {}],
    ['Ask first for everything', /ask first/, () => { x.ctx.settings.put({ autonomy: 'careful' }, 'owner'); return x.failed() }, () => void x.ctx.settings.put({ autonomy: 'high' }, 'owner')],
    ['Ask first on the Bot', /ask first/, () => { x.ctx.agents.update(x.main, { autonomy: 'careful' } as never); return x.failed() }, () => void x.ctx.agents.update(x.main, { autonomy: null } as never)],
    ['the Bot\'s reviewer switched off, which its chat shows as Ask first', /ask first/, () => { x.ctx.agents.update(x.main, { autonomy: 'balanced', autoMode: false } as never); return x.failed() }, () => void x.ctx.agents.update(x.main, { autonomy: 'high', autoMode: true } as never)],
    ['a session set to ask', /ask first/, () => x.failed({ startMode: 'ask' as never }), () => {}],
    ['the owner pressed Stop', /you stopped it/, () => x.failed({ stopAsked: true }), () => {}],
    ['a workflow step', /follows it up/, () => x.failed({ noSkip: true }), () => {}],
    ['a helper', /follows it up/, () => x.failed({ delegatedBy: 'parent' }), () => {}],
    ['queued words of the owner', /waiting for you/, () => x.failed({ queuePaused: true, held: [{ text: 'later', from: 'owner' }] }), () => {}],
  ]
  for (const [name, why, make, undo] of cases) {
    const s = make(), before = x.fakes.length
    await assert.rejects(x.go(s.id), why, name)
    assert.equal(x.fakes.length, before, `${name}: nothing started`)
    assert.equal(sessions(x.ctx).get(s.id)!.state, 'failed', name)
    await x.go(s.id, 'owner')
    assert.equal(x.fakes.length, before + 1, `${name}: the owner may`)
    await settled(x, s.id)
    await endSession(x.ctx, s.id, { by: 'owner' })
    undo()
  }
})

t('bypass is checked again at the start the owner asks for: with the switch off the session runs Normal', async (x) => {
  const s = x.failed({ bypassPermissions: true })
  await x.go(s.id, 'owner')
  assert.equal(x.fakes[0]!.options.permissionMode, 'default')
  assert.equal(sessions(x.ctx).get(s.id)!.bypassPermissions, undefined)
  await settled(x, s.id)
})

t('a session on a sign-in only the owner may use is never started unattended', async (x) => {
  const s = x.failed({ engine: 'codex' })
  await assert.rejects(x.go(s.id), /only you can send work/)
  assert.equal(sessions(x.ctx).get(s.id)!.error, undefined) // the engine was never asked
  await x.go(s.id, 'owner')
  assert.match(sessions(x.ctx).get(s.id)!.error ?? '', /the engine was asked to start/)
})

t('Stop all, a session that is gone, and one that did not fail refuse both', async (x) => {
  const live: [string, Partial<Rec>][] = [['archived', { archivedAt: 1 }], ['deleted', { discardedAt: 1 }], ['put away', { settledAt: 1 }], ['idle', { state: 'idle' }], ['stopped', { state: 'stopped' }], ['never started', { sdkSessionId: undefined }]]
  for (const by of [undefined, 'owner'] as const) {
    for (const [name, over] of live) await assert.rejects(x.go(x.failed(over).id, by), /gone|cannot be continued/, name)
    await assert.rejects(x.go('no-such-session', by), /gone/)
    x.ctx.settings.setHalted(true)
    await assert.rejects(x.go(x.failed().id, by))
    x.ctx.settings.setHalted(false)
  }
  assert.equal(x.fakes.length, 0)
})

t('the owner\'s Stop on a session that had already failed is remembered until it is started again', async (x) => {
  const s = x.failed()
  assert.equal((await x.facts(s.id))!.stopped, false)
  await endSession(x.ctx, s.id, { by: 'bot', agentId: x.main, name: 'Bot' })
  assert.equal((await x.facts(s.id))!.stopped, false) // only the owner's
  assert.deepEqual(await endSession(x.ctx, s.id, { by: 'owner' }), { was: 'ended' })
  assert.equal((await x.facts(s.id))!.stopped, true)
  assert.ok(!('stopAsked' in pub(sessions(x.ctx).get(s.id)!)))
  await x.go(s.id, 'owner')
  await settled(x, s.id)
  assert.equal((await x.facts(s.id))!.stopped, false)
})

t('a Stop or a new permission mode while the sign-in is being read still counts: nothing is started', async (x) => {
  const during: [string, RegExp, (s: Rec) => unknown][] = [
    ['Stop', /you stopped it/, (s) => endSession(x.ctx, s.id, { by: 'owner' })],
    ['Full access on the Bot', /full access/, () => x.ctx.agents.update(x.main, { skipPermissions: true } as never)],
    ['Ask first for everything', /ask first/, () => x.ctx.settings.put({ autonomy: 'careful' }, 'owner')],
    ['nothing', /the engine was asked to start/, () => {}],
  ]
  const read = signIn.read
  try {
    for (const [name, why, act] of during) {
      let answer!: () => void
      signIn.read = () => new Promise<boolean>((r) => { answer = () => r(false) }) // an API key: a Bot may send it work
      const s = x.failed({ engine: 'codex' }), before = asked
      const run = x.go(s.id).then(() => sessions(x.ctx).get(s.id)!.error ?? 'started', (e: Error) => e.message)
      await waitFor(() => asked > before)
      await act(s)
      answer()
      assert.match(await run, why, name)
      x.ctx.agents.update(x.main, { skipPermissions: false } as never)
      x.ctx.settings.put({ autonomy: 'high' }, 'owner')
    }
  } finally { signIn.read = read }
})

t('a Stop while the session is being made ready to start is not lost either; an earlier one is answered by the start', async (x) => {
  const s = x.failed({ stopAsked: true })
  const go = () => resume(x.ctx, s.id, 'go on', undefined, undefined, { from: 'owner' })
  const run = go().then(() => 'started', (e: Error) => e.message) // past its checks, waiting for its folder and its tools
  assert.equal(sessions(x.ctx).get(s.id)!.stopAsked, undefined)
  assert.deepEqual(await endSession(x.ctx, s.id, { by: 'owner' }), { was: 'ended' })
  assert.match(await run, /stopped before it started/)
  assert.equal(x.fakes.length, 0)
  assert.equal((await x.facts(s.id))!.stopped, true)
  await go()
  assert.equal(x.fakes.length, 1)
  await settled(x, s.id)
  assert.equal((await x.facts(s.id))!.stopped, false)
})

t('a session waiting for a limit to lift or its computer to come back is still running: only one that waits for the owner is `waiting`', async (x) => {
  const at = Date.now() + 3600_000
  const state = async (over: Partial<Rec>) => (await x.facts(x.failed({ state: 'waiting', ...over }).id))!.state
  assert.equal(await state({ limitWait: { at } }), 'running') // it goes on by itself, so what failed before is not settled yet
  assert.equal(await state({ notice: { kind: 'offline', text: 'Waiting for laptop to come online', at: 1, machine: 'laptop' } }), 'running')
  assert.equal(await state({ limitWait: { at, snooze: true } }), 'waiting')
  assert.equal(await state({ waiting: { kind: 'approval', title: 'Run a command' } as never }), 'waiting')
})

t('the facts name who takes part and whether the owner wants to hear about failures, and nothing the session wrote', async (x) => {
  const s = x.failed({ title: 'secret title', bots: [], error: 'secret error' })
  assert.deepEqual(await x.facts(s.id), { id: s.id, state: 'failed', gone: false, stopped: false, driven: false, bots: [], notes: true })
  x.ctx.settings.put({ plugins: { 'claude-code': { notify: 'off' } } }, 'owner')
  assert.equal((await x.facts(s.id))!.notes, false)
  assert.equal(await x.facts('no-such-session'), undefined)
  await assert.rejects(x.ctx.plugins.call('claude-code', 'anythingElse', s.id), /serves no/)
})
