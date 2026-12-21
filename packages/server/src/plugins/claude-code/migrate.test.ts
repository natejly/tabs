// Boot migration: old records (no phase) get the same stored phase a new one gets, idempotently and without touching worktrees, branches or events.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { newRec, setup } from './fakesdk.js'
import { fixture, type Fix } from './gitfix.js'
import { env as gitEnv } from './git.js'
import plugin from './index.js'
import { recoverAll } from './runner.js'
import { events, sessions, type Rec } from './store.js'

const wtree = (f: Fix, name: string, commit: boolean): string => {
  const wt = path.join(f.repo, '.claude', 'worktrees', name)
  f.g(f.repo, 'worktree', 'add', '-q', '-b', name, wt, 'origin/main')
  if (commit) { fs.writeFileSync(path.join(wt, `${name}.txt`), 'x\n'); f.g(wt, 'add', '.'); f.g(wt, 'commit', '-q', '-m', name) }
  return wt
}

test('old records of every state map to the right phase, idempotently, without touching anything', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const f = fixture()
  try {
    setup(ctx, f.repo)
    const agentId = ctx.agents.ensureMain().id
    const mk = (id: string, over: Partial<Rec>): Rec => { const r = newRec(agentId, f.repo, { id, ...over }); sessions(ctx).put(r); return r }
    const withWork = wtree(f, 'w-work', true), clean = wtree(f, 'w-clean', false), mergedWt = wtree(f, 'w-merged', true), failedJob = wtree(f, 'w-failedjob', true)
    mk('idle-work', { state: 'idle', cwd: withWork, branch: 'w-work' })
    mk('idle-clean', { state: 'idle', cwd: clean, branch: 'w-clean' })
    mk('failed', { state: 'failed', cwd: clean, branch: 'w-clean', error: 'boom' })
    mk('stopped', { state: 'stopped', cwd: clean, branch: 'w-clean' })
    mk('running-stale', { state: 'running', live: false, cwd: withWork, branch: 'w-work' }) // died without recovery
    mk('gone', { state: 'idle', cwd: path.join(f.repo, '.claude', 'worktrees', 'deleted'), branch: 'deleted' })
    mk('merged-job', { state: 'idle', cwd: mergedWt, branch: 'w-merged', merge: { jobId: 'j1', state: 'merged' } })
    mk('pushed-job', { state: 'idle', cwd: mergedWt, branch: 'w-merged', merge: { jobId: 'j2', state: 'pushed' } })
    mk('failed-job', { state: 'idle', cwd: failedJob, branch: 'w-failedjob', merge: { jobId: 'j3', state: 'failed' } })
    mk('resume-card', { state: 'idle', cwd: clean, branch: 'w-clean', waiting: { kind: 'resume', title: 'Bash', entryId: 'e1' } })
    mk('live-idle-at-crash', { state: 'idle', live: true, cwd: withWork, branch: 'w-work' })

    const before = { wt: fs.readdirSync(path.join(f.repo, '.claude', 'worktrees')).sort(), branches: f.g(f.repo, 'branch', '--list').trim(), ev: (id: string) => events(ctx, id, 0, 100).length }
    const evBefore = Object.fromEntries(sessions(ctx).list().map((s) => [s.id, before.ev(s.id)]))
    await recoverAll(ctx)
    const ph = Object.fromEntries(sessions(ctx).list().map((s) => [s.id, s.phase]))
    assert.deepEqual(ph, {
      'idle-work': 'ready', 'idle-clean': 'no_changes', failed: 'failed', stopped: 'stopped', 'running-stale': 'ready', gone: 'ready',
      'merged-job': 'done', 'pushed-job': 'done', 'failed-job': 'ready', 'resume-card': 'needs_you', 'live-idle-at-crash': 'ready',
    })
    const get = (id: string) => sessions(ctx).get(id)!
    assert.equal(get('idle-work').result?.commitsAhead, 1)
    assert.equal(get('idle-clean').result?.commitsAhead, 0)
    assert.equal(get('gone').result?.worktreeGone, true)
    assert.equal(get('merged-job').result?.mergedLocally, true)
    assert.equal(get('failed-job').result?.mergedLocally, undefined, 'a failed merge job is ignored')
    assert.equal(get('live-idle-at-crash').live, false)
    assert.equal(get('running-stale').state, 'running', 'the process state field is untouched')

    // idempotent: a second boot changes nothing
    const snap = () => JSON.stringify(sessions(ctx).list().sort((a, b) => a.id.localeCompare(b.id)).map(({ result, phase, state, live }) => ({ result, phase, state, live })))
    const one = snap()
    await recoverAll(ctx)
    assert.equal(snap(), one)
    // non-destructive: worktrees and branches are exactly as they were, events only grew for the one live record
    assert.deepEqual(fs.readdirSync(path.join(f.repo, '.claude', 'worktrees')).sort(), before.wt)
    assert.equal(f.g(f.repo, 'branch', '--list').trim(), before.branches)
    for (const s of sessions(ctx).list()) assert.equal(before.ev(s.id), evBefore[s.id]!, s.id)
    // the restart note is an audit line (sayLog), not a transcript event
    const notes = ctx.audit.list({ limit: 200, kinds: ['claude_code_status'] }).filter((r) => JSON.stringify(r).includes('live-idle-at-crash'))
    assert.ok(notes.some((r) => JSON.stringify(r).includes('Server restarted; Resume continues it')))
  } finally { await new Promise((r) => setTimeout(r, 50)); cleanup(); f.cleanup() }
})

test('a record with no base information and no remote degrades to partial facts and never throws', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const f = fixture({ remote: false })
  try {
    setup(ctx, f.repo)
    const agentId = ctx.agents.ensureMain().id
    sessions(ctx).put(newRec(agentId, f.repo, { id: 'old', state: 'idle', branch: 'main' }))
    sessions(ctx).put(newRec(agentId, '/definitely/not/here', { id: 'nowhere', state: 'idle' }))
    await recoverAll(ctx)
    for (const id of ['old', 'nowhere']) assert.ok(sessions(ctx).get(id)!.phase, id)
    assert.equal(sessions(ctx).get('nowhere')!.result?.worktreeGone, true)
  } finally { cleanup(); f.cleanup() }
})

test('boot does not wait for git: migrate returns at once while facts hang, and the phases arrive after start', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const f = fixture()
  const real = gitEnv.execFile
  let release!: () => void
  const gate = new Promise<void>((r) => { release = r })
  try {
    setup(ctx, f.repo)
    const agentId = ctx.agents.ensureMain().id
    const wt = wtree(f, 'w-slow', true)
    for (let i = 0; i < 12; i++) sessions(ctx).put(newRec(agentId, wt, { id: `old-${i}`, state: 'idle', branch: 'w-slow' }))
    gitEnv.execFile = async (...a) => { await gate; return real(...a) } // every git call hangs until released
    const t0 = Date.now()
    await plugin.migrate!(ctx)
    assert.ok(Date.now() - t0 < 1000, `migrate took ${Date.now() - t0} ms`)
    assert.ok(sessions(ctx).list().every((s) => !s.phase), 'nothing measured yet')
    const stop = plugin.start!(ctx)
    try {
      release()
      for (let i = 0; i < 200 && !sessions(ctx).list().every((s) => s.phase); i++) await new Promise((r) => setTimeout(r, 50))
      assert.ok(sessions(ctx).list().every((s) => s.phase === 'ready' && s.result?.commitsAhead === 1))
    } finally { stop() }
  } finally { gitEnv.execFile = real; release(); await new Promise((r) => setTimeout(r, 50)); cleanup(); f.cleanup() }
})
