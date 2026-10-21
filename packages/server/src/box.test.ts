import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createDockerBox, HARDENING_FLAGS, type DockerFn } from './box.js'

/** Fake docker CLI: records calls; the container "exists" after `run`. */
function fakeDocker() {
  const calls: string[][] = []
  let exists = false
  const docker: DockerFn = async (args) => {
    calls.push(args)
    const ok = { stdout: '', stderr: '', combined: '', code: 0 }
    if (args[0] === 'inspect') return exists ? { ...ok, stdout: 'true' } : { ...ok, stderr: 'Error: No such object', code: 1 }
    if (args[0] === 'run') exists = true
    return ok
  }
  return { calls, docker }
}

test('H9: run flags are hardened, no env/host mounts; idle stop after inactivity', async () => {
  const f = fakeDocker()
  const box = createDockerBox('img', { idleMs: 40, docker: f.docker })
  await box.exec('a1', 'echo hi')
  const run = f.calls.find((c) => c[0] === 'run')!
  const joined = run.join(' ')
  for (const flag of ['--security-opt no-new-privileges', '--pids-limit 512', '--cap-drop NET_RAW', '--cap-drop SYS_ADMIN', '--label grokbot.clone=1'])
    assert.ok(joined.includes(flag), flag)
  assert.equal(HARDENING_FLAGS.length, 10)
  assert.ok(!run.includes('-e') && !run.includes('--env') && !run.includes('--privileged'))
  assert.deepEqual(run.filter((_, i) => run[i - 1] === '-v'), ['grokbot-box-a1:/home/box']) // only the named volume
  assert.ok(!f.calls.some((c) => c[0] === 'stop'))
  await new Promise((r) => setTimeout(r, 120))
  assert.deepEqual(f.calls.filter((c) => c[0] === 'stop'), [['stop', 'grokbot-box-a1']])
})

test('files folder: a new box mounts the Bot folder at ~/files; an older box without the mount is replaced once, its volume kept', async () => {
  const calls: string[][] = []
  let mounts = '/home/box ', exists = true
  const docker: DockerFn = async (args) => {
    calls.push(args)
    const ok = { stdout: '', stderr: '', combined: '', code: 0 }
    if (args[0] === 'inspect' && args[2] === '{{.State.Running}}') return exists ? { ...ok, stdout: 'true' } : { ...ok, stderr: 'No such object', code: 1 }
    if (args[0] === 'inspect') return { ...ok, stdout: mounts }
    if (args[0] === 'rm') exists = false
    if (args[0] === 'run') { exists = true; mounts = '/home/box /home/box/files ' }
    return ok
  }
  const box = createDockerBox('img', { docker, mounts: (id) => [{ host: `/data/bots/${id}/files`, dest: '/home/box/files' }] })
  await box.exec('a1', 'ls')
  const run = calls.find((c) => c[0] === 'run')!
  assert.deepEqual(run.filter((_, i) => run[i - 1] === '-v'), ['grokbot-box-a1:/home/box', '/data/bots/a1/files:/home/box/files'])
  assert.ok(calls.some((c) => c[0] === 'rm' && c.includes('grokbot-box-a1')) && !calls.some((c) => c[0] === 'volume'), 'the old box goes, the volume stays')
  const runs = calls.filter((c) => c[0] === 'run').length
  await box.exec('a1', 'ls')
  assert.equal(calls.filter((c) => c[0] === 'run').length, runs, 'checked once per run, not on every call')
})

test('files folder: an old running box with something running in it is not replaced; the output says so, and it is replaced once idle', async () => {
  const calls: string[][] = []
  let mounts = '/home/box ', exists = true, procs = 'ARGS\nsleep infinity\nnode server.js\n'
  const docker: DockerFn = async (args) => {
    calls.push(args)
    const ok = { stdout: '', stderr: '', combined: 'out', code: 0 }
    if (args[0] === 'inspect' && args[2] === '{{.State.Running}}') return exists ? { ...ok, stdout: 'true' } : { ...ok, stderr: 'No such object', code: 1 }
    if (args[0] === 'inspect') return { ...ok, stdout: mounts }
    if (args[0] === 'top') return { ...ok, stdout: procs }
    if (args[0] === 'rm') exists = false
    if (args[0] === 'run') { exists = true; mounts = '/home/box /home/box/files ' }
    return ok
  }
  const box = createDockerBox('img', { docker, mounts: (id) => [{ host: `/data/bots/${id}/files`, dest: '/home/box/files' }] })
  const r = await box.exec('a1', 'ls')
  assert.ok(!calls.some((c) => c[0] === 'rm' || c[0] === 'run'), 'a process is running: nothing is killed')
  assert.match(r.output, /notice: this computer will be rebuilt/)
  procs = 'ARGS\nsleep infinity\n'
  const r2 = await box.exec('a1', 'ls')
  assert.ok(calls.some((c) => c[0] === 'rm') && calls.some((c) => c[0] === 'run'), 'idle now: replaced')
  assert.doesNotMatch(r2.output, /notice/)
})
