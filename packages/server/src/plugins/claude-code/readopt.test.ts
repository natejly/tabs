// Boot recovery of a session whose `claude` runs on another computer's daemon: that process is still running, so the server holds the session ("Reconnecting to <computer>"),
// takes the process over at the computer's hello and never starts a second one. Only a process that is truly gone falls back to the resume path (and its restart note).
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { test } from 'node:test'
import type { Ctx } from '../../ctx.js'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
import { Gate, installFake, newRec, say, setup, done, init, type Step } from './fakesdk.js'
import { mem } from './memory.js'
import { remote } from './remotespawn.js'
import { adoptSession, isReconnecting, liveRec, recoverAll, recoverQuick, steer, stop, timing } from './runner.js'
import { env as runnerEnv } from './runner.js'
import { runningTasks } from './sdkmsgs.js'
import { env as clock, events, sessions, type Rec } from './store.js'

const NOW = 1_790_000_000_000
const RID = 'rid-live-1'
const hello = (ctx: Ctx, liveSpawns?: string[]) => ctx.bridge.hello('box', { label: 'sliger-ubuntu', localRoot: '/', supervised: false, localToolPermission: 'always', capabilities: { shell: true, read: true, ls: true, upload: true, download: true, spawn: true }, platform: 'linux', ...(liveSpawns ? { liveSpawns } : {}) }, false)
const unplug = (ctx: Ctx) => ctx.bridge.machines.put({ ...ctx.bridge.machines.get('box')!, lastSeen: 0 })

interface H { ctx: Ctx; root: string; agentId: string; fakes: ReturnType<typeof installFake>['fakes']; adopts: { rid: string; from: number }[]; attach: { fail?: Error }; rec(over?: Partial<Rec>): Rec }
function t(name: string, scripts: Step[][], fn: (x: H) => Promise<void>): void {
  test(name, async () => {
    const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
    setup(ctx, root)
    const fake = installFake(scripts)
    const saved = { ...timing }, origLevel = mem.level, origNow = clock.now, origQuery = runnerEnv.query, origSpawn = remote.spawn
    mem.level = () => 50
    clock.now = () => NOW
    timing.offlineSettleMs = 20; timing.gitMs = 300
    const adopts: { rid: string; from: number }[] = []
    const attach: { fail?: Error } = {}
    remote.spawn = ((_b: unknown, o: { adopt?: { rid: string; from: number } }) => {
      if (o.adopt) adopts.push(o.adopt)
      const p = Object.assign(new EventEmitter(), { rid: o.adopt?.rid ?? 'x', ready: attach.fail ? Promise.reject(attach.fail) : Promise.resolve({ pid: 7 }), kill: () => true, consumed: () => {} })
      p.ready.catch(() => {})
      return p
    }) as never
    // While it is online the computer answers a command, as a real daemon does (here: not a git repo). Left unanswered, the server's git facts wait out their own 20 s before the resume: as long as these tests wait for it.
    const request = ctx.bridge.request.bind(ctx.bridge)
    ctx.bridge.request = (async (f: Parameters<typeof request>[0], o: Parameters<typeof request>[1]) => (f.type === 'exec' && ctx.bridge.isOnline('box') ? { type: 'control', requestId: f.requestId, exitCode: 128 } : request(f, o))) as typeof request
    hello(ctx); unplug(ctx) // known and paired, but not talking right now: the server just booted
    const agentId = ctx.agents.ensureMain().id
    try {
      await fn({ ctx, root, agentId, fakes: fake.fakes, adopts, attach, rec: (over = {}) => { const r = newRec(agentId, root, { origin: 'user', remote: true, machineId: 'box', live: true, state: 'running', sdkSessionId: 'sdk-1', remoteRun: { rid: RID, machineId: 'box', off: 123 }, startedAt: NOW, ...over }); sessions(ctx).put(r); return r } })
    } finally {
      for (const s of sessions(ctx).list()) await stop(ctx, s.id).catch(() => {})
      fake.restore(); Object.assign(timing, saved); mem.level = origLevel; clock.now = origNow; runnerEnv.query = origQuery; remote.spawn = origSpawn
      cleanup()
    }
  })
}
const noRelay = (ctx: Ctx, id: string): void => {
  const notes = JSON.stringify(ctx.db.prepare('SELECT data FROM claude_code_events WHERE session_id=?').all(id))
  assert.doesNotMatch(notes, /Relay:|Tabs restarted|Server restarted|server restarted/)
}

t('boot holds a live remote session: not cut off, not resumed, no relay; its spawn is protected from the hello reconcile', [], async (x) => {
  const r = x.rec()
  const jobs = recoverQuick(x.ctx)
  assert.deepEqual(jobs.filter((j) => j.rec.id === r.id), [], 'nothing to measure or auto-resume')
  const s = sessions(x.ctx).get(r.id)!
  assert.equal(s.live, true)
  assert.equal(s.state, 'running')
  assert.equal(s.notice?.kind, 'info')
  assert.match(s.notice!.text, /^Reconnecting to sliger-ubuntu/)
  assert.ok(isReconnecting(r.id))
  assert.ok(x.ctx.bridge.wantedSpawns('box').has(RID), 'a hello that lists it does not get it killed as an orphan')
  assert.equal(x.fakes.length, 0, 'no claude was started')
  noRelay(x.ctx, r.id)
})

t('the computer says hello: the process is taken over at the stored offset, with the same session, no new turn and no restart', [[init(), say('still going'), done()]], async (x) => {
  const r = x.rec()
  recoverQuick(x.ctx)
  hello(x.ctx, [RID])
  await waitFor(() => x.fakes.length === 1)
  assert.deepEqual(x.adopts, [{ rid: RID, from: 123 }])
  await waitFor(() => !isReconnecting(r.id))
  const s = sessions(x.ctx).get(r.id)!
  assert.equal(s.notice, undefined, 'the status line is gone')
  assert.equal(x.fakes[0]!.pushed.length, 0, 'nothing was sent into the session: not a continue, not a relay')
  assert.equal(x.fakes[0]!.options.resume, 'sdk-1', 'the same SDK session')
  assert.ok(liveRec(x.ctx, r.id), 'live again')
  assert.equal(x.ctx.audit.list({ kinds: ['claude_code_restart'], limit: 10 }).length, 0)
  noRelay(x.ctx, r.id)
})

/** Two things it left running in the background an hour ago, and a call its turn waits for. */
const HOUR = 3_600_000
const left = (fg = false): Rec['tasks'] => [
  { id: 'dev', description: 'pnpm dev', status: 'running', kind: 'local_bash', toolUseId: 'call-dev', startedAt: NOW - HOUR, at: NOW - HOUR },
  { id: 'log', description: 'errors in the log', status: 'running', kind: 'local_bash', monitor: true, toolUseId: 'call-log', startedAt: NOW - HOUR, at: NOW - HOUR },
  ...(fg ? [{ id: 'fg', description: 'npm test', status: 'running', kind: 'local_bash', foreground: true as const, toolUseId: 'call-fg', startedAt: NOW - 1000, at: NOW - 1000 }] : []),
]
const list = (...ids: string[]) => ({ type: 'system', subtype: 'background_tasks_changed', uuid: 'u', session_id: 'sdk-1', tasks: ids.map((task_id) => ({ task_id, task_type: 'local_bash', description: task_id })) }) as never
const up = (ctx: Ctx, id: string) => runningTasks(sessions(ctx).get(id)!).map((k) => [k.id, k.startedAt, !!k.monitor])
const ends = (ctx: Ctx, id: string) => events(ctx, id).flatMap((e) => (e.kind === 'task_end' ? [`${e.toolUseId} ${e.status}`] : []))
const both = [['dev', NOW - HOUR, false], ['log', NOW - HOUR, true]]

t('what a process that is taken over left running still runs, since when it began, even if the engine does not list it again', [[init()]], async (x) => {
  const r = x.rec({ state: 'idle', tasks: left() })
  recoverQuick(x.ctx)
  assert.deepEqual(up(x.ctx, r.id), both, 'while it is reconnecting')
  hello(x.ctx, [RID])
  await waitFor(() => x.fakes.length === 1 && !isReconnecting(r.id))
  await new Promise((res) => setTimeout(res, 100))
  assert.deepEqual(up(x.ctx, r.id), both)
  assert.deepEqual(ends(x.ctx, r.id), [], 'and no card of theirs is ended')
  await stop(x.ctx, r.id)
  assert.deepEqual(up(x.ctx, r.id), [], 'they end with the process')
})

const relist = new Gate()
t('after a takeover the engine\'s own list decides again: one it still has keeps its start, one that is gone has ended', [[init(), list('dev', 'log'), { wait: relist.promise }, list('log')]], async (x) => {
  const r = x.rec({ state: 'idle', tasks: left() })
  recoverQuick(x.ctx)
  hello(x.ctx, [RID])
  await waitFor(() => x.fakes.length === 1 && !isReconnecting(r.id))
  await new Promise((res) => setTimeout(res, 100))
  assert.deepEqual(up(x.ctx, r.id), both)
  relist.open()
  await waitFor(() => up(x.ctx, r.id).length === 1)
  assert.deepEqual([up(x.ctx, r.id), ends(x.ctx, r.id)], [[both[1]], ['call-dev stopped']])
})

t('a turn taken over in the middle: what it waited for is over when it ends, even with no list yet; the background work goes on', [[init(), say('done'), done()]], async (x) => {
  const r = x.rec({ tasks: left(true) })
  recoverQuick(x.ctx)
  hello(x.ctx, [RID])
  await waitFor(() => sessions(x.ctx).get(r.id)!.state === 'idle')
  assert.deepEqual([up(x.ctx, r.id), ends(x.ctx, r.id)], [both, ['call-fg stopped']])
})

t('the process is gone after all: nothing it left is running', [[init(), done()]], async (x) => {
  const r = x.rec({ state: 'idle', tasks: left() })
  recoverQuick(x.ctx)
  hello(x.ctx, []) // the daemon runs nothing for it
  await waitFor(() => !isReconnecting(r.id))
  assert.deepEqual(up(x.ctx, r.id), [])
})

t('words sent while it is reconnecting are held and delivered once, after the takeover', [[init()]], async (x) => {
  const r = x.rec({ state: 'idle' })
  recoverQuick(x.ctx)
  await steer(x.ctx, r.id, 'please also run the tests')
  assert.equal(x.fakes.length, 0, 'held: nothing started')
  hello(x.ctx, [RID])
  await waitFor(() => x.fakes.length === 1 && x.fakes[0]!.pushed.length > 0)
  await new Promise((res) => setTimeout(res, 100))
  const sent = x.fakes[0]!.pushed.map((m) => JSON.stringify(m.message.content))
  assert.equal(sent.filter((c) => c.includes('please also run the tests')).length, 1)
})

t('the process is truly gone: the old resume path, one claude, and only now the restart note', [[init(), say('picked up'), done()]], async (x) => {
  const r = x.rec()
  recoverQuick(x.ctx)
  hello(x.ctx, []) // the daemon runs nothing for it
  await waitFor(() => x.fakes.length === 1, 20_000)
  assert.deepEqual(x.adopts, [], 'nothing to attach to')
  const first = JSON.stringify(x.fakes[0]!.pushed.map((m) => m.message.content))
  assert.match(first, /server restarted|Continue/i)
  assert.equal(x.fakes.length, 1)
  assert.equal(sessions(x.ctx).get(r.id)!.remoteRun === undefined || sessions(x.ctx).get(r.id)!.remoteRun!.rid !== RID, true)
})

t('the daemon refuses the attach (process ended): falls back to resume, and the dead spawn is not killed again', [[init(), done()]], async (x) => {
  x.attach.fail = new Error('That process is not running on this computer any more')
  const r = x.rec()
  recoverQuick(x.ctx)
  hello(x.ctx, [RID])
  await waitFor(() => x.fakes.length === 1, 20_000)
  assert.equal(x.adopts.length, 1)
  assert.equal(isReconnecting(r.id), false)
})

t('stopping a session that is reconnecting ends it and tells the computer to stop the process', [], async (x) => {
  const r = x.rec()
  recoverQuick(x.ctx)
  await stop(x.ctx, r.id, true)
  const s = sessions(x.ctx).get(r.id)!
  assert.equal(s.state, 'stopped')
  assert.equal(s.remoteRun, undefined)
  assert.equal(isReconnecting(r.id), false)
  assert.ok(!x.ctx.bridge.wantedSpawns('box').has(RID))
})

t('a record with no remoteRun (a local or older session) is recovered exactly as before', [], async (x) => {
  const r = x.rec({ remoteRun: undefined })
  await recoverAll(x.ctx)
  assert.equal(isReconnecting(r.id), false)
  assert.equal(x.adopts.length, 0)
  assert.equal(x.fakes.length, 1, 'the old path: one resume')
})
void adoptSession
