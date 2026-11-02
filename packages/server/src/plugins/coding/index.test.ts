import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { beginRun, type Job, type Sink } from '../codex/run.js'
import { sweep } from './index.js'
import { grantCoding } from './skill.js'

test('a SIGSTOPped coding job gets SIGCONT once memory recovers, and the Bot is told both times', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const a = ctx.agents.ensureMain()
    grantCoding(ctx)
    const sigs: string[] = []
    const h = {
      spawn() { return Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), kill: (s?: string) => (sigs.push(String(s)), true) }) },
      worktree: async () => '/wt', gitFiles: async () => [], cwdFor: () => '/wt', remember: () => {}, bin: () => '/fake/codex',
    }
    const sink: Sink = { signal: new AbortController().signal, progress: () => {}, finish: () => {} }
    await beginRun(ctx, { agentId: a.id, repo: '/repo', prompt: 'p', sandbox: 'workspace-write', title: 'Fix', taskId: 't1' } as Job, sink, h as never)
    const notes: string[] = []
    ;(ctx as unknown as { loop: unknown }).loop = { sendPrompt: async (r: { text: string }) => void notes.push(r.text) }
    sweep(ctx, 5)
    sweep(ctx, 5) // still low: no second stop, no second note
    sweep(ctx, 20) // between the pause and start levels: stays paused
    sweep(ctx, 60)
    assert.deepEqual(sigs, ['SIGSTOP', 'SIGCONT'])
    assert.equal(notes.length, 2)
    assert.match(notes[0]!, /Paused/)
    assert.match(notes[1]!, /running again/)
  } finally { cleanup() }
})
