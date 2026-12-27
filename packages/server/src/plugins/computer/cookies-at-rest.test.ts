import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createDockerBox, DISPLAY_BOX_IMAGE, isPrivateBoxPath, PrivatePathError, type DockerFn } from './docker.js'

/** A fake docker where the display image is already there and the box is running. */
function fake() {
  const calls: string[][] = []
  const inputs: (string | undefined)[] = []
  const docker: DockerFn = async (args, o) => {
    calls.push(args); inputs.push(o?.input)
    const ok = { stdout: '', stderr: '', combined: '', code: 0 }
    if (args[0] === 'inspect' && args[2] === '{{.State.Running}}') return { ...ok, stdout: 'true' }
    if (args[0] === 'inspect') return { ...ok, stdout: DISPLAY_BOX_IMAGE }
    if (args[0] === 'exec' && /box-provision && .*echo isolated$/.test(args.at(-1)!)) return { ...ok, stdout: 'isolated\n' }
    if (args[0] === 'image') return ok
    if (args[0] === 'top') return { ...ok, stdout: 'ARGS\nsleep infinity\n' }
    return ok
  }
  return { calls, inputs, docker }
}

test('provision puts the cookie store in RAM before any browser starts: stale stores deleted, Default/Cookies* and Network linked to /dev/shm, closed on failure', async () => {
  const f = fake()
  const box = createDockerBox(DISPLAY_BOX_IMAGE, { lazyStart: true, docker: f.docker })
  await box.exec('a1', 'true')
  const prov = f.calls.find((c) => c[0] === 'exec' && c.at(-1)!.includes('box-provision'))!.at(-1)!
  assert.ok(prov.includes('install -d -o chrome -g chrome -m 700') && prov.includes('R=/dev/shm/chrome-net'), 'private RAM dir for chrome only')
  assert.ok(prov.includes('for f in Cookies Cookies-journal Cookies-wal Cookies-shm Network;'), 'each store file is covered')
  assert.ok(prov.includes('rm -rf "$P/$f" && ln -sfn "$t" "$P/$f" && chown -h chrome:chrome "$P/$f"'), 'a real file is replaced by a link into RAM')
  assert.ok(prov.includes('[ "$(readlink "$P/$f")" = "$t" ] ||') && prov.includes('|| exit 1'), 'idempotent, fails closed')
  assert.ok(prov.indexOf('box-provision &&') < prov.indexOf('R=/dev/shm/chrome-net') && prov.endsWith('&& echo isolated'), 'chained: a failed step fails the provision, nothing is reported isolated')
})

test('snapshot: the -snap copy of the browser volume loses the sealed copy and every cookie store; the home volume is copied as is', async () => {
  const f = fake()
  const box = createDockerBox(DISPLAY_BOX_IMAGE, { lazyStart: true, docker: f.docker })
  await box.snapshot!('a1')
  const copies = f.calls.filter((c) => c[0] === 'run' && c.includes('--rm')).map((c) => c.at(-1)!)
  assert.equal(copies.length, 2)
  const chrome = copies.find((c) => c.includes('.chrome-profile'))!
  for (const gone of ['/to/.boathouse', '/to/.chrome-profile/Default/Network', '/to/.chrome-profile/Default/Cookies*']) assert.ok(chrome.includes(gone), gone)
  assert.ok(chrome.indexOf('cp -a') < chrome.indexOf('.boathouse'), 'wiped after the copy')
  assert.ok(!copies.find((c) => !c.includes('.chrome-profile'))!.includes('.boathouse'))
})

test('exec input goes to stdin (-i), never into the command', async () => {
  const f = fake()
  const box = createDockerBox(DISPLAY_BOX_IMAGE, { lazyStart: true, docker: f.docker })
  await box.exec('a1', 'cat > /x', { as: 'screen', input: 'PAYLOAD_SENTINEL' })
  const i = f.calls.findIndex((c) => c[0] === 'exec' && c.at(-1) === 'cat > /x')
  assert.equal(f.inputs[i], 'PAYLOAD_SENTINEL')
  assert.ok(f.calls[i]!.includes('-i') && !f.calls.flat().some((a) => a.includes('PAYLOAD_SENTINEL')))
})

test('exfil guard: copyOut, readFile and list refuse the browser home, the sealed blob and the RAM store, and report each refusal (tool and path)', async () => {
  const f = fake()
  const blocked: string[][] = []
  const box = createDockerBox(DISPLAY_BOX_IMAGE, { lazyStart: true, docker: f.docker, onBlocked: (a, tool, path) => void blocked.push([a, tool, path]) })
  await box.exec('a1', 'true')
  const before = f.calls.length
  const paths = ['/home/chrome/.boathouse/logins.sealed', '/dev/shm/chrome-net/Cookies', '/home/chrome/.chrome-profile/Default/Network/Cookies', '/home/box/../chrome/x', '~/.chrome-profile/Default/Cookies']
  for (const p of paths) {
    await assert.rejects(box.copyOut!('a1', p), PrivatePathError)
    await assert.rejects(box.readFile('a1', p), PrivatePathError)
    await assert.rejects(box.list('a1', p), PrivatePathError)
  }
  assert.deepEqual(blocked.filter((b) => b[1] === 'copyOut').map((b) => b[2]), paths)
  assert.equal(blocked.length, paths.length * 3)
  assert.equal(f.calls.length, before, 'nothing was run in the box for any of them')
  assert.equal(isPrivateBoxPath('/home/box/notes.txt'), false)
  await box.readFile('a1', '/home/box/notes.txt')
})
