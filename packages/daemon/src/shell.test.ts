import assert from 'node:assert/strict'
import { test } from 'node:test'
import { startShell } from './shell.js'

function run(command: string, timeoutSec = 10) {
  const chunks: [string, string][] = []
  const s = startShell({ command, cwd: '/tmp', timeoutSec, onChunk: (st, c) => chunks.push([st, c]) })
  return { ...s, chunks }
}

test('streams stdout/stderr, exit code, BOATHOUSE_AGENT env', async () => {
  const r = run('echo out; echo err >&2; echo $BOATHOUSE_AGENT; exit 3')
  const res = await r.done
  assert.equal(res.exitCode, 3)
  const text = (s: string) => r.chunks.filter(([k]) => k === s).map(([, c]) => c).join('')
  assert.equal(text('stdout'), 'out\n1\n')
  assert.equal(text('stderr'), 'err\n')
})

test('output is batched over time, not per write', async () => {
  const r = run('echo 1; echo 2; echo 3; echo 4; echo 5; sleep 0.4; echo late')
  await r.done
  const out = r.chunks.filter(([k]) => k === 'stdout')
  assert.equal(out.length, 2, JSON.stringify(out))
  assert.equal(out[0][1], '1\n2\n3\n4\n5\n')
})

test('timeout kills the whole process group', async () => {
  const t0 = Date.now()
  const res = await run('sleep 30 & sleep 30; echo never', 1).done
  assert.ok(res.timedOut)
  assert.equal(res.signal, 'SIGKILL')
  assert.ok(Date.now() - t0 < 5000)
})

test('cancel kills', async () => {
  const r = run('sleep 30')
  setTimeout(r.cancel, 200)
  const res = await r.done
  assert.equal(res.signal, 'SIGKILL')
  assert.equal(res.timedOut, false)
})

test('returns when the shell exits even if a backgrounded child holds the pipes', async () => {
  const r = run('sleep 8 & echo started; echo "pid=$!"')
  const t0 = Date.now()
  const res = await r.done
  assert.ok(Date.now() - t0 < 3000)
  assert.equal(res.exitCode, 0)
  assert.equal(res.timedOut, false)
  const out = r.chunks.map(([, c]) => c).join('')
  assert.match(out, /^started\n/)
  const pid = Number(/pid=(\d+)/.exec(out)?.[1])
  process.kill(pid, 0) // still alive (throws if not)
  process.kill(pid, 'SIGKILL')
})

test('timeout still kills a foreground sleep 100 group', async () => {
  const t0 = Date.now()
  const res = await run('sleep 100', 1).done
  assert.ok(res.timedOut)
  assert.equal(res.signal, 'SIGKILL')
  assert.ok(Date.now() - t0 < 4000)
})
