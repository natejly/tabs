// Boot migration: old records (no phase) get the same stored phase a new one gets, idempotently and without touching worktrees, branches or events.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { newRec, setup } from './fakesdk.js'
import { fixture, type Fix } from './gitfix.js'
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
    for (const s of sessions(ctx).list()) assert.equal(before.ev(s.id), evBefore[s.id]! + (s.id === 'live-idle-at-crash' ? 1 : 0), s.id)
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
