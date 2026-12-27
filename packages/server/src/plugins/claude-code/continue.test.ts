// Carrying on a failed coding session for another plugin: what an unattended continuation may never do, and what the owner's own request still may.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { secretRefText } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
import { store as codeMcps } from '../code-mcp/model.js'
import { addProvider } from '../secrets/providers.js'
import { deps } from '../vault/secure.js'
import { CONTINUE_AFTER_FAILURE, type SessionFacts } from './continue.js'
import { endSession } from './endsession.js'
import { writeLaunch } from './enginelaunch.js'
import { registerEngine } from './engines.js'
import { done, init, installFake, newRec, say, setup } from './fakesdk.js'
import { closeIdle, interrupt, isStarting, liveQuery, ownerSend, resume, settled as measured, startSession, stop } from './runner.js'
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

t('why a session could not even start is told, in the server\'s words; what a session that ran said is not, also after such a start', async (x) => {
  const s = x.failed({ cwd: '/no/such/folder', error: 'secret error' })
  assert.equal((await x.facts(s.id))!.startError, undefined)
  await x.go(s.id, 'owner')
  assert.equal((await x.facts(s.id))!.startError, 'Folder not found: /no/such/folder')
  sessions(x.ctx).put({ ...sessions(x.ctx).get(s.id)!, error: 'secret error' }) // it ran since, and failed on something of its own
  assert.equal((await x.facts(s.id))!.startError, undefined)
  assert.equal(x.fakes.length, 0)
})

t('a session continued on another engine or moved to another computer is told as handed on', async (x) => {
  const there = { sessionId: 'next', engine: 'codex' as const, title: 't', at: 1 }
  const told = async (over: Partial<Rec>) => { const f = (await x.facts(x.failed(over).id))!; return [f.state, f.gone, f.handedOn, f.handedTo] }
  assert.deepEqual(await told({}), ['failed', false, false, undefined])
  assert.deepEqual(await told({ continuedOn: there }), ['failed', false, true, 'next'])
  assert.deepEqual(await told({ continuedOn: { ...there, machine: { label: 'Other computer', peerId: 'p1' } } }), ['failed', false, true, undefined]) // its id means nothing here
  for (const by of [undefined, 'owner'] as const) await assert.rejects(x.go(x.failed({ continuedOn: there }).id, by), /was continued on Codex/) // says where it went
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

t('Stop all while a session is being made ready ends the start, whoever asked for it', async (x) => {
  for (const by of [undefined, 'owner'] as const) {
    const s = x.failed()
    const run = x.go(s.id, by).then(() => 'started', (e: Error) => e.message)
    for (let k = 0; k < 200 && !isStarting(s.id); k++) await Promise.resolve() // past its checks, waiting for its folder and its tools
    assert.ok(isStarting(s.id))
    x.ctx.settings.setHalted(true)
    assert.match(await run, /Tabs is stopped/)
    assert.equal(sessions(x.ctx).get(s.id)!.state, 'failed')
    x.ctx.settings.setHalted(false)
  }
  const fresh = newRec(x.main, x.failed().cwd)
  const start = startSession(x.ctx, fresh)
  x.ctx.settings.setHalted(true)
  await assert.rejects(start, /Tabs is stopped/)
  assert.equal(sessions(x.ctx).get(fresh.id), undefined) // refused, so no queued record stays behind
  x.ctx.settings.setHalted(false)
  assert.equal(x.fakes.length, 0)
})

/** A password manager that answers only when told to; every start needs a value nobody has read yet. `where`: a session variable, or one of a shared MCP server. */
async function reading(x: X, where: 'variable' | 'shared server', fn: (pm: { fresh(): void; asked(): boolean; answer(v?: string): void }) => Promise<void>): Promise<void> {
  const orig = deps.op, name = `pm${Math.random().toString(36).slice(2, 8)}`
  let n = 0, waiting: ((v?: string) => void)[] = []
  deps.op = (() => new Promise<string>((ok, no) => waiting.push((v) => (v ? ok(v) : no(new Error('locked')))))) as never
  addProvider(x.ctx, { name, mode: 'desktop' })
  if (where === 'shared server') x.ctx.settings.put({ plugins: { 'code-mcp': { share: true } } }, 'owner')
  try {
    await fn({
      fresh() {
        const ref = secretRefText(name, `op://v/item/${name}${n++}`)
        if (where === 'variable') writeLaunch(x.ctx, 'claude-code', undefined, { env: [{ key: 'MY_TOKEN', value: ref }] })
        else codeMcps(x.ctx).put({ id: 'cm-a', name: 'a', type: 'stdio', command: 'true', args: [], env: { MY_TOKEN: { value: ref } }, enabled: true, projects: [] } as never)
      },
      asked: () => waiting.length > 0,
      answer(v) { const now = waiting; waiting = []; for (const w of now) w(v) },
    })
  } finally { deps.op = orig }
}
const over = (id: string) => waitFor(() => !isStarting(id))

for (const where of ['variable', 'shared server'] as const) t(`a Stop or Stop all while the password manager is read for a ${where} ends the start; without one it goes on`, async (x) => {
  await reading(x, where, async (pm) => {
    const during: [string, number, (s: Rec) => unknown][] = [
      ['Stop', 0, (s) => endSession(x.ctx, s.id, { by: 'owner' })],
      ['Stop all', 0, () => x.ctx.settings.setHalted(true)],
      ['nothing', 1, () => {}],
    ]
    for (const [name, starts, act] of during) {
      const s = x.failed(), before = x.fakes.length
      pm.fresh()
      await x.go(s.id)
      await waitFor(pm.asked)
      assert.equal((await x.facts(s.id))!.state, 'queued', name) // being started: not failed again, not running yet
      await assert.rejects(x.go(s.id, 'owner'), /already running/, name) // one start at a time
      await act(s)
      pm.answer('secret-value-123')
      await over(s.id)
      assert.equal(x.fakes.length - before, starts, name)
      assert.equal((await x.facts(s.id))!.stopped, name === 'Stop', name)
      if (starts) await settled(x, s.id)
      else assert.equal(sessions(x.ctx).get(s.id)!.state, 'failed', name)
      x.ctx.settings.setHalted(false)
    }
  })
})

t('words sent while a start waits for the password manager: they follow the first turn, or wait for Resume when the start is called off', async (x) => {
  await reading(x, 'variable', async (pm) => {
    const send = (id: string, text: string) => ownerSend(x.ctx, id, text, false)
    const said = (k: number) => JSON.stringify(x.fakes[k]!.pushed)
    const s = x.failed({ state: 'idle' })
    pm.fresh()
    await send(s.id, 'first words')
    await waitFor(pm.asked)
    await send(s.id, 'second words') // not a second start
    pm.answer('secret-value-123')
    await over(s.id)
    await waitFor(() => x.fakes[0]!.pushed.length === 2)
    assert.match(said(0), /first words.*second words/)
    assert.equal(x.fakes.length, 1)
    for (const [name, end] of [['Stop all', () => { x.ctx.settings.setHalted(true); pm.answer('secret-value-123') }], ['locked', () => pm.answer()]] as const) {
      const c = x.failed({ state: 'idle' })
      pm.fresh()
      await send(c.id, `words before ${name}`)
      await waitFor(pm.asked)
      end()
      await over(c.id)
      const now = sessions(x.ctx).get(c.id)!
      assert.deepEqual([now.held?.map((m) => m.text), now.queuePaused], [[`words before ${name}`], true], name)
      x.ctx.settings.setHalted(false)
    }
    // A new session is not left waiting for a start that will not come.
    const fresh = newRec(x.main, s.cwd)
    pm.fresh()
    await startSession(x.ctx, fresh)
    await waitFor(pm.asked)
    x.ctx.settings.setHalted(true)
    pm.answer('secret-value-123')
    await over(fresh.id)
    assert.equal(sessions(x.ctx).get(fresh.id)!.state, 'failed')
    assert.equal(x.fakes.length, 1)
    x.ctx.settings.setHalted(false)
    // Ended meanwhile by a Bot, not the owner: that ends the start as well.
    const ended = newRec(x.main, s.cwd)
    pm.fresh()
    await startSession(x.ctx, ended)
    await waitFor(pm.asked)
    await stop(x.ctx, ended.id)
    pm.answer('secret-value-123')
    await over(ended.id)
    assert.equal(sessions(x.ctx).get(ended.id)!.state, 'stopped')
    assert.equal(x.fakes.length, 1)
  })
})

t('a turn that ended in an error with the process still up counts as failed: it is carried on in that process, or started again once that is closed', async (x) => {
  const s = x.failed({ state: 'idle', origin: 'user' }) // the owner's own session: its process stays up between turns
  const words = (k: number) => x.fakes[k]!.pushed.map((m) => JSON.stringify(m.message.content))
  await resume(x.ctx, s.id, 'go on', undefined, undefined, { from: 'owner' })
  await settled(x, s.id)
  assert.equal((await x.facts(s.id))!.state, 'idle')
  await assert.rejects(x.go(s.id, 'owner'), /cannot be continued/) // its turn ended well
  const err = () => { const l = liveQuery(x.ctx, s.id)?.rec ?? sessions(x.ctx).get(s.id)!; l.error = 'API Error: 529 overloaded'; sessions(x.ctx).put(l) }
  err()
  assert.equal((await x.facts(s.id))!.state, 'failed')
  await x.go(s.id)
  assert.equal(x.fakes.length, 1)
  await waitFor(() => words(0).length === 2)
  assert.ok(words(0)[1]!.includes(CONTINUE_AFTER_FAILURE))
  assert.equal(sessions(x.ctx).get(s.id)!.error, undefined) // a new turn: the last one's error is over
  assert.equal((await x.facts(s.id))!.state, 'running')
  await interrupt(x.ctx, s.id)
  err()
  assert.equal(closeIdle(x.ctx, s.id), true) // put to rest after a while: still a failure, now without a process
  assert.equal((await x.facts(s.id))!.state, 'failed')
  await x.go(s.id)
  assert.equal(x.fakes.length, 2)
  assert.ok(words(1)[0]!.includes(CONTINUE_AFTER_FAILURE))
  await settled(x, s.id)
  err()
  await stop(x.ctx, s.id)
  const closed = x.failed({ state: 'idle', error: 'API Error: 529 overloaded' })
  await endSession(x.ctx, closed.id, { by: 'owner' })
  assert.equal((await x.facts(closed.id))!.stopped, true)
  await assert.rejects(x.go(closed.id), /you stopped it/)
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
  assert.deepEqual(await x.facts(s.id), { id: s.id, state: 'failed', gone: false, handedOn: false, stopped: false, driven: false, bots: [], notes: true })
  x.ctx.settings.put({ plugins: { 'claude-code': { notify: 'off' } } }, 'owner')
  assert.equal((await x.facts(s.id))!.notes, false)
  assert.equal(await x.facts('no-such-session'), undefined)
  await assert.rejects(x.ctx.plugins.call('claude-code', 'anythingElse', s.id), /serves no/)
})
