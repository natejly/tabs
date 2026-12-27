import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
import { startCheckpoints } from './checkpoint.js'
import { endSession } from './endsession.js'
import { endTargets, runEnd } from './endtool.js'
import { done, Gate, init, installFake, newRec, say, setup, toolUse } from './fakesdk.js'
import { discard } from './finish.js'
import { liveRec, ownerSend, resume, sealingRec, sendHeldNow, startSession, steer, stop, timing } from './runner.js'
import { codeBus, DEFAULT_CONFIG, saveConfig, sessions, type Rec } from './store.js'

const g = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a], { cwd, encoding: 'utf8' })
const hasEnd = (cwd: string, sid: string): boolean => g(cwd, 'for-each-ref', `refs/boathouse/checkpoints/${sid}/1-end`).trim().length > 0

for (const origin of ['user', 'agent'] as const) {
  test(`the turn-end checkpoint exists before the session reads idle (${origin}-opened): a file saved the moment it reads idle is not in it`, async () => {
    const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bh-seal-')))
    g(repo, 'init', '-q', '-b', 'main'); fs.writeFileSync(path.join(repo, 'a.txt'), 'a1\n'); g(repo, 'add', '-A'); g(repo, 'commit', '-q', '-m', 'init')
    const wt = path.join(repo, '.claude', 'worktrees', 'task')
    g(repo, 'worktree', 'add', '-q', '-b', 'task', wt, 'main')
    const { ctx, cleanup } = makeCtx(new FakeClaude([]))
    setup(ctx, repo, {}, true)
    timing.sealMs = 5000
    const fake = installFake([[init(), say('done'), done()]])
    const off = startCheckpoints(ctx)
    const idleSaw: boolean[] = []
    const watch = (sid: string, ev: { kind: string; state?: string }): void => { // the owner's view: the instant `idle` is published, is the end checkpoint already there?
      if (ev.kind === 'status' && ev.state === 'idle') idleSaw.push(hasEnd(wt, sid))
    }
    codeBus.on('event', watch as never)
    try {
      const rec = newRec(ctx.agents.ensureMain().id, wt, { origin, branch: 'task', madeWt: wt })
      await startSession(ctx, rec)
      await waitFor(() => sessions(ctx).get(rec.id)!.state === 'idle', 15000)
      assert.deepEqual(idleSaw, [true], 'the end ref was there when idle was published')
      fs.writeFileSync(path.join(wt, 'owner.txt'), 'owner\n') // saved right after idle
      await new Promise((r) => setTimeout(r, 800))
      assert.equal(g(wt, 'ls-tree', '-r', '--name-only', g(wt, 'rev-parse', `refs/boathouse/checkpoints/${rec.id}/1-end`).trim()).includes('owner.txt'), false, 'owner.txt is not in the end snapshot')
    } finally { codeBus.off('event', watch as never); off(); fake.restore(); for (const s of sessions(ctx).list()) await stop(ctx, s.id).catch(() => {}); cleanup() }
  })
}

// ---- the seal is only a hold: a stop, a steer or a hung git call during it must not be overwritten by idle ----
const real = execFileSync('which', ['git'], { encoding: 'utf8' }).trim()
function slowGit(): { flag: string; seconds: string; restore(): void } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bh-slowgit-'))
  const flag = path.join(dir, 'slow'), seconds = path.join(dir, 'secs')
  fs.writeFileSync(path.join(dir, 'git'), `#!/bin/sh\nif [ -f ${flag} ]; then case " $* " in *for-each-ref*) sleep $(cat ${seconds});; esac; fi\nexec ${real} "$@"\n`, { mode: 0o755 })
  const prev = process.env.PATH
  process.env.PATH = `${dir}:${prev}`
  return { flag, seconds, restore: () => void (process.env.PATH = prev) }
}
async function slowRig(script: Parameters<typeof installFake>[0], fn: (x: { ctx: Parameters<typeof startSession>[0]; id: string; wt: string; flag: string; seconds: string; gate: Gate; get: () => Rec }) => Promise<void>, gate: Gate, origin: 'user' | 'agent' = 'user'): Promise<void> {
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bh-seal2-')))
  g(repo, 'init', '-q', '-b', 'main'); fs.writeFileSync(path.join(repo, 'a.txt'), 'a1\n'); g(repo, 'add', '-A'); g(repo, 'commit', '-q', '-m', 'init')
  const wt = path.join(repo, '.claude', 'worktrees', 'task')
  g(repo, 'worktree', 'add', '-q', '-b', 'task', wt, 'main')
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  setup(ctx, repo, {}, true)
  timing.sealMs = 5000
  const fake = installFake(script)
  const off = startCheckpoints(ctx)
  const sg = slowGit(), prevMs = timing.sealMs
  try {
    const rec = newRec(ctx.agents.ensureMain().id, wt, { origin, branch: 'task', madeWt: wt })
    await startSession(ctx, rec)
    await waitFor(() => sessions(ctx).get(rec.id)!.step !== undefined || sessions(ctx).get(rec.id)!.state === 'running', 5000)
    await new Promise((r) => setTimeout(r, 400)) // the turn-begin snapshot is taken (fast, before the shim is slow)
    await fn({ ctx, id: rec.id, wt, flag: sg.flag, seconds: sg.seconds, gate, get: () => sessions(ctx).get(rec.id)! as Rec })
  } finally { timing.sealMs = prevMs; sg.restore(); off(); fake.restore(); for (const s of sessions(ctx).list()) await stop(ctx, s.id).catch(() => {}); cleanup() }
}

for (const origin of ['user', 'agent'] as const) test(`a stop during the end-of-turn seal stays stopped (${origin}-opened): the late idle does not overwrite it`, async () => { // an agent-opened session is closed at its turn's end, so by now it is no longer among the live ones
  const gate = new Gate()
  await slowRig([[init(), toolUse('t1', 'Bash', { command: 'sleep 9' }), { wait: gate.promise }, done(), { wait: new Gate().promise }]], async (x) => {
    fs.writeFileSync(x.flag, ''); fs.writeFileSync(x.seconds, '1')
    gate.open() // the turn ends; the seal now takes about a second
    await new Promise((r) => setTimeout(r, 300))
    assert.equal(x.get().state, 'running', 'still held by the seal')
    await stop(x.ctx, x.id)
    assert.equal(x.get().state, 'stopped')
    await new Promise((r) => setTimeout(r, 1500))
    assert.equal(x.get().state, 'stopped', 'not overwritten to idle')
  }, gate, origin)
})

// A Bot-started session is closed at its turn's end, so it is not live any more while its checkpoint is saved. End and Discard must not take it for one that is over.
const inSeal = (fn: (x: Parameters<Parameters<typeof slowRig>[1]>[0]) => Promise<void>) => {
  const gate = new Gate()
  const woken = [init(), toolUse('t2', 'Bash', { command: 'sleep 9' }), { wait: new Gate().promise }] // the turn of a message that wakes it
  return slowRig([[init(), toolUse('t1', 'Bash', { command: 'sleep 9' }), { wait: gate.promise }, done(), { wait: new Gate().promise }], woken], async (x) => {
    fs.writeFileSync(x.flag, ''); fs.writeFileSync(x.seconds, '1')
    gate.open()
    await waitFor(() => !x.get().live, 5000)
    assert.equal(x.get().state, 'running', 'its checkpoint is being saved')
    await fn(x)
  }, gate, 'agent')
}
const botEnd = async (x: { ctx: Parameters<typeof startSession>[0] }, session: string): Promise<string> => {
  const bot = x.ctx.agents.ensureMain(), found = await endTargets(x.ctx, bot.id, { session })
  return 'ask' in found ? found.ask : runEnd(x.ctx, bot, found, false)
}
const lateIdle = () => new Promise((r) => setTimeout(r, 1500))

for (const who of ['owner', 'bot'] as const) test(`End by the ${who} reaches a Bot-started session while its turn's checkpoint is saved`, () => inSeal(async (x) => {
  // Its result was in before the End, so nothing was cut.
  if (who === 'owner') assert.deepEqual(await endSession(x.ctx, x.id, { by: 'owner' }), { was: 'finished' })
  else {
    assert.match(await botEnd(x, x.id), /^Ended "[^"]*" \(its turn was already over, nothing was cut\)\./)
    assert.equal(x.ctx.audit.list({ kinds: ['claude_code_session_ended'] })[0]?.data.was, 'finished')
  }
  assert.equal(x.get().state, 'stopped')
  await lateIdle()
  assert.equal(x.get().state, 'stopped', 'not overwritten to idle')
  if (who === 'bot') assert.match(x.get().notice?.text ?? '', /^Ended by /)
}))

for (const who of ['owner', 'bot'] as const) test(`End by the ${who} stops a woken session whose stored copy the old turn's late idle has overwritten`, () => inSeal(async (x) => {
  if (who === 'owner') await ownerSend(x.ctx, x.id, 'one more thing', false)
  else await resume(x.ctx, x.id, 'one more thing', true, undefined, { from: 'bot', botId: x.ctx.agents.ensureMain().id }) // words of the owner would put the Bot's End behind a card
  assert.ok(sealingRec(x.ctx, x.id) && liveRec(x.ctx, x.id), 'woken while the old turn is still being saved')
  await waitFor(() => x.get().state === 'idle' && !x.get().live, 5000)
  assert.equal(liveRec(x.ctx, x.id)?.state, 'running', 'the stored copy says it is over while the new turn runs')
  if (who === 'owner') assert.deepEqual(await endSession(x.ctx, x.id, { by: 'owner' }), { was: 'running' })
  else assert.match(await botEnd(x, x.id), /^Ended "[^"]*" \(was mid-turn, the turn was cut\)\./)
  assert.equal(liveRec(x.ctx, x.id), undefined, 'its process is closed')
  await lateIdle()
  assert.deepEqual([x.get().state, x.get().live, !!liveRec(x.ctx, x.id)], ['stopped', false, false], 'and it stays stopped')
}))

test('"end all idle" leaves a session that has just finished to close and report by itself, and calls it mid-turn only once a message has woken it', () => inSeal(async (x) => {
  assert.equal(await botEnd(x, 'all idle'), 'None of your sessions is idle.')
  await ownerSend(x.ctx, x.id, 'one more thing', false)
  assert.ok(sealingRec(x.ctx, x.id) && liveRec(x.ctx, x.id), 'woken while the old turn is still being saved')
  assert.match(await botEnd(x, 'all idle'), /^None of your sessions is idle\. Skipped: .* is in the middle of a turn\.$/)
}))

for (const woken of [false, true]) test(`Discard of a Bot-started session while its turn's checkpoint is saved holds${woken ? ', also after a message has woken it' : ': the late idle does not bring it back'}`, () => inSeal(async (x) => {
  const repo = path.resolve(x.wt, '../../..')
  saveConfig(x.ctx, { ...DEFAULT_CONFIG, repos: [{ id: 'r1', label: 'Repo', path: repo, base: 'main' }] }) // a base this repo has, so the cleanup can check that nothing is lost
  if (woken) {
    await ownerSend(x.ctx, x.id, 'one more thing', false)
    assert.ok(sealingRec(x.ctx, x.id) && liveRec(x.ctx, x.id), 'two records: the old turn being saved and the new one')
  }
  const out = await discard(x.ctx, x.id)
  assert.deepEqual([out.state, out.phase, out.live, !!out.discardedAt], ['stopped', 'done', false, true])
  await lateIdle()
  assert.deepEqual([x.get().state, x.get().phase, !!x.get().discardedAt], ['stopped', 'done', true])
  assert.equal(fs.existsSync(x.wt), false, 'nothing was at risk in it, so its worktree is gone')
}))

test('a now steer during the seal is not labelled idle: the session stays running', async () => {
  const gate = new Gate()
  await slowRig([[init(), toolUse('t1', 'Bash', { command: 'sleep 9' }), { wait: gate.promise }, done(), { wait: new Gate().promise }]], async (x) => {
    fs.writeFileSync(x.flag, ''); fs.writeFileSync(x.seconds, '1')
    gate.open()
    await new Promise((r) => setTimeout(r, 300))
    await steer(x.ctx, x.id, 'one more thing', 'now')
    await new Promise((r) => setTimeout(r, 1600))
    assert.equal(x.get().state, 'running')
  }, gate)
})

test('a hung git call cannot hold idle: the seal gives up after timing.sealMs', async () => {
  const gate = new Gate()
  await slowRig([[init(), toolUse('t1', 'Bash', { command: 'sleep 9' }), { wait: gate.promise }, done(), { wait: new Gate().promise }]], async (x) => {
    fs.writeFileSync(x.flag, ''); fs.writeFileSync(x.seconds, '6')
    timing.sealMs = 400
    const t0 = Date.now()
    gate.open()
    await waitFor(() => x.get().state === 'idle', 4000)
    assert.ok(Date.now() - t0 < 3000, `idle came after ${Date.now() - t0} ms, not after the 6 s git call`)
  }, gate)
})

// The turn's result is already in: a "Send now" here cuts nothing, so the reply it gets is a whole turn, not the abort of the old one.
test('a now steer during the seal: the answer to it ends the turn, and the session reads idle without Stop', async () => {
  const gate = new Gate(), answer = new Gate()
  await slowRig([[init(), toolUse('t1', 'Bash', { command: 'sleep 9' }), { wait: gate.promise }, done(), { wait: answer.promise }, init(), say('done that too'), done(), { wait: new Gate().promise }]], async (x) => {
    fs.writeFileSync(x.flag, ''); fs.writeFileSync(x.seconds, '1')
    gate.open()
    await new Promise((r) => setTimeout(r, 300))
    await steer(x.ctx, x.id, 'one more thing', 'now')
    fs.rmSync(x.flag)
    answer.open()
    await waitFor(() => x.get().state === 'idle', 5000) // was: held `running` for timing.steerGraceMs (30 s)
  }, gate)
})

test('held words sent now during the seal: the answer ends the turn too', async () => {
  const gate = new Gate(), answer = new Gate()
  await slowRig([[init(), toolUse('t1', 'Bash', { command: 'sleep 9' }), { wait: gate.promise }, done(), { wait: answer.promise }, init(), say('done that too'), done(), { wait: new Gate().promise }]], async (x) => {
    fs.writeFileSync(x.flag, ''); fs.writeFileSync(x.seconds, '1')
    await steer(x.ctx, x.id, 'after this', 'next', undefined, undefined, { from: 'owner', wait: true }) // held by the server
    gate.open()
    await new Promise((r) => setTimeout(r, 300))
    await sendHeldNow(x.ctx, x.id)
    fs.rmSync(x.flag)
    answer.open()
    await waitFor(() => x.get().state === 'idle', 5000)
  }, gate)
})
