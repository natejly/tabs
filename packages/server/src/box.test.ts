import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createDockerBox, DEFAULT_BOX_IMAGE, DISPLAY_BOX_IMAGE, HARDENING_FLAGS, resolveImage, type DockerFn } from './box.js'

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

test('resolveImage: explicit override, then the local display image, then the node fallback; new boxes get --shm-size', async () => {
  const has = (built: boolean): DockerFn => async (a) => ({ stdout: '', stderr: '', combined: '', code: a[0] === 'image' && built ? 0 : 1 })
  assert.equal(await resolveImage('my:img', has(true)), 'my:img')
  assert.equal(await resolveImage(DEFAULT_BOX_IMAGE, has(true)), DISPLAY_BOX_IMAGE)
  assert.equal(await resolveImage(DEFAULT_BOX_IMAGE, has(false)), DEFAULT_BOX_IMAGE)
  assert.equal(await resolveImage(DEFAULT_BOX_IMAGE, async () => { throw new Error('no docker') }), DEFAULT_BOX_IMAGE)
  const f = fakeDocker()
  await createDockerBox(DEFAULT_BOX_IMAGE, { docker: f.docker }).exec('a2', 'true')
  const run = f.calls.find((c) => c[0] === 'run')!
  assert.deepEqual(run.slice(run.indexOf('--shm-size'), run.indexOf('--shm-size') + 2), ['--shm-size', '512m'])
})
