import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { test } from 'node:test'
import { recoverEnv } from './tasks.js'
import { FakeClaude, makeCtx } from './testutil.js'

test('recover kills a codex/cursor pid left by the old server and fails its task as server restarted', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const child = spawn('sleep', ['30'], { stdio: 'ignore' })
  const orig = recoverEnv.isCoder
  try {
    const a = ctx.agents.ensureMain()
    const { task } = ctx.tasks.start(a.id, 'cli', 'Fix', undefined, { where: 'host', watchPid: true, pid: child.pid, handle: 'codex:t1' })
    recoverEnv.isCoder = () => true
    ;(ctx as unknown as { loop: unknown }).loop = { sendPrompt: async () => {} }
    const exited = new Promise((r) => child.on('exit', r))
    ctx.tasks.recover()
    await exited // SIGTERM reached the pid
    const t = ctx.tasks.get(task.id)!
    assert.equal(t.status, 'failed')
    assert.match(String(t.result ?? ''), /server restarted/)
  } finally { recoverEnv.isCoder = orig; child.kill(); cleanup() }
})

test('recover leaves a recycled pid alone when ps does not show codex/cursor', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const child = spawn('sleep', ['30'], { stdio: 'ignore' })
  try {
    const a = ctx.agents.ensureMain()
    ;(ctx as unknown as { loop: unknown }).loop = { sendPrompt: async () => {} }
    ctx.tasks.start(a.id, 'cli', 'Fix', undefined, { where: 'host', watchPid: true, pid: child.pid, handle: 'cursor:t1' })
    ctx.tasks.recover()
    assert.equal(child.killed, false)
    assert.doesNotThrow(() => process.kill(child.pid!, 0))
  } finally { child.kill(); cleanup() }
})
