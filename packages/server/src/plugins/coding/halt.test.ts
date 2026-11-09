import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { test } from 'node:test'
import type { Ctx } from '../../ctx.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import code from '../code/index.js'
import codex from '../codex/index.js'
import { beginRun, type Job, type Sink } from '../codex/run.js'
import coding, { sweep } from './index.js'
import { grantCoding } from './skill.js'

/** A paused codex run for the main Bot; `sigs` records every signal sent to the fake process. */
const paused = async (signalFor?: (ctx: Ctx, agentId: string) => AbortSignal) => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const a = ctx.agents.ensureMain()
  grantCoding(ctx)
  const sigs: string[] = []
  const h = {
    spawn() { return Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), kill: (s?: string) => (sigs.push(String(s)), true) }) },
    worktree: async () => '/wt', gitFiles: async () => [], cwdFor: () => '/wt', remember: () => {}, bin: () => '/fake/codex',
  }
  const sink: Sink = { signal: signalFor ? signalFor(ctx, a.id) : new AbortController().signal, progress: () => {}, finish: () => {} }
  await beginRun(ctx, { agentId: a.id, repo: '/repo', prompt: 'p', sandbox: 'workspace-write', title: 'Fix', taskId: 't1' } as Job, sink, h as never)
  ;(ctx as unknown as { loop: unknown }).loop = { sendPrompt: async () => {} }
  return { ctx, a, sigs, cleanup }
}

test('halt continues a paused run once, and is silent when nothing is paused', async () => {
  const { ctx, sigs, cleanup } = await paused()
  try {
    assert.equal(coding.halt!(ctx), 0) // running: nothing to continue
    assert.deepEqual(sigs, [])
    sweep(ctx, 5)
    assert.equal(coding.halt!(ctx), 0)
    coding.halt!(ctx)
    assert.deepEqual(sigs, ['SIGSTOP', 'SIGCONT'])
  } finally { cleanup() }
})

test("haltAgent continues only that Bot's paused run", async () => {
  const { ctx, a, sigs, cleanup } = await paused()
  try {
    const other = ctx.agents.create({ name: 'Other' })
    sweep(ctx, 5)
    assert.equal(coding.haltAgent!(ctx, other.id), 0)
    assert.deepEqual(sigs, ['SIGSTOP'])
    assert.equal(coding.haltAgent!(ctx, a.id), 0)
    assert.deepEqual(sigs, ['SIGSTOP', 'SIGCONT'])
  } finally { cleanup() }
})

test('Stop all on a memory-paused run delivers SIGTERM and then SIGCONT', async () => {
  const { ctx, sigs, cleanup } = await paused((c, id) => c.tasks.start(id, 'cli', 'codex:1', undefined, { handle: 'codex:1' }).signal)
  try {
    sweep(ctx, 5)
    codex.halt!(ctx) // cancels the task: its signal aborts and SIGTERMs the stopped process
    coding.halt!(ctx)
    assert.deepEqual(sigs, ['SIGSTOP', 'SIGTERM', 'SIGCONT'])
  } finally { cleanup() }
})

test('Code mode halt exists and stops nothing', () => {
  assert.equal(code.halt!({} as never), 0)
})
