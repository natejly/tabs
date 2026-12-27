import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'
import { createDockerBox, DEFAULT_BOX_IMAGE, type DockerFn, type RunOpts } from './docker.js'
import { createDockerDisplay } from './docker-display.js'
import { DRIVES_SCREEN } from './tools.js'

/** Fake docker: the box exists after `run`; the provision exec answers "isolated" when `iso`. */
function fake(iso = true, noDisplayImage = false) {
  const calls: string[][] = []
  const opts: (RunOpts | undefined)[] = []
  let exists = false
  const docker: DockerFn = async (args, o) => {
    calls.push(args)
    opts.push(o)
    const ok = { stdout: '', stderr: '', combined: '', code: 0 }
    if (noDisplayImage && args[0] === 'image' && args[1] === 'inspect') return { ...ok, code: 1 } // no display image built: the default name stays the plain node image
    if (args[0] === 'inspect') return exists ? { ...ok, stdout: 'true' } : { ...ok, stderr: 'Error: No such object', code: 1 }
    if (args[0] === 'run') exists = true
    if (args[0] === 'exec' && args.includes('sh') && args.includes('-c')) return iso ? { ...ok, stdout: 'isolated', combined: 'isolated' } : { ...ok, code: 3 }
    return ok
  }
  const last = () => calls.filter((c) => c[0] === 'exec').at(-1)!
  return { calls, opts, docker, last }
}

const SRC = fs.readFileSync(new URL('./docker.ts', import.meta.url), 'utf8')

test('execArgv: the argv reaches docker as separate elements, with no shell', async () => {
  const f = fake()
  const box = createDockerBox('img', { lazyStart: true, docker: f.docker })
  const hostile = '$(touch /tmp/x) "q" \'s\' `t` ; && a b'
  const r = await box.execArgv!('a1', ['printf', '%s', hostile])
  assert.equal(r.exitCode, 0)
  const c = f.last()
  assert.deepEqual(c.slice(-3), ['printf', '%s', hostile])
  assert.ok(!c.includes('bash') && !c.includes('sh') && !c.includes('-lc') && !c.includes('-c'))
  assert.deepEqual(c.slice(0, 5), ['exec', '-u', 'box', 'boathouse-box-a1', 'env'])
  assert.deepEqual(c.slice(5, 11), ['DISPLAY=:1', 'timeout', '-k', '5', '120', 'printf'])
})

test('execArgv: input goes to stdin (-i), never argv', async () => {
  const f = fake()
  const box = createDockerBox('img', { lazyStart: true, docker: f.docker })
  await box.execArgv!('a1', ['cat'], { input: 'SECRET-TEXT' })
  const c = f.last()
  assert.equal(c[1], '-i')
  assert.ok(!c.some((a) => a.includes('SECRET-TEXT')))
  assert.equal(f.opts.at(-1)?.input, 'SECRET-TEXT')
  await box.execArgv!('a1', ['true'])
  assert.ok(!f.last().includes('-i'))
})

test('execArgv: timeout is clamped to 1..600 seconds', async () => {
  const f = fake()
  const box = createDockerBox('img', { lazyStart: true, docker: f.docker })
  const sec = () => f.last()[f.last().indexOf('timeout') + 3]
  await box.execArgv!('a1', ['true'], { timeoutSec: 0 }); assert.equal(sec(), '1')
  await box.execArgv!('a1', ['true'], { timeoutSec: 9999 }); assert.equal(sec(), '600')
  await box.execArgv!('a1', ['true'], { timeoutSec: 30 }); assert.equal(sec(), '30')
})

test('execArgv: detach adds -d; a detached start that fails is an error', async () => {
  const f = fake()
  const box = createDockerBox('img', { lazyStart: true, docker: f.docker })
  const r = await box.execArgv!('a1', ['sleep', '5'], { detach: true })
  assert.equal(r.exitCode, 0)
  assert.equal(f.last()[1], '-d')
  const bad: DockerFn = async (args) => (args[0] === 'exec' && args.includes('-d') ? { stdout: '', stderr: 'detach not supported', combined: '', code: 125 } : f.docker(args))
  const box2 = createDockerBox('img', { lazyStart: true, docker: bad })
  await assert.rejects(box2.execArgv!('a2', ['sleep', '5'], { detach: true }), /not supported/)
})

test('execArgv: as bot is user box, as screen is user chrome, a non-isolated box has no -u', async () => {
  const f = fake()
  const box = createDockerBox('img', { lazyStart: true, docker: f.docker })
  await box.execArgv!('a1', ['id'], { as: 'bot' }); assert.deepEqual(f.last().slice(1, 3), ['-u', 'box'])
  await box.execArgv!('a1', ['id'], { as: 'screen' }); assert.deepEqual(f.last().slice(1, 3), ['-u', 'chrome'])
  await box.execArgv!('a1', ['id']); assert.deepEqual(f.last().slice(1, 3), ['-u', 'box'])
  // The only non-isolated box still allowed: the plain node image (it runs as its own user, so there is no -u).
  const g = fake(false, true)
  const plain = createDockerBox(DEFAULT_BOX_IMAGE, { lazyStart: true, docker: g.docker })
  await plain.execArgv!('a1', ['id'])
  assert.ok(!g.last().includes('-u'))
})

test('execArgv: a non-isolated box on any other image is refused at start, and nothing runs in it', async () => {
  const g = fake(false)
  const box = createDockerBox('img', { lazyStart: true, docker: g.docker })
  await assert.rejects(box.execArgv!('a1', ['id'], { as: 'bot' }), /no isolation step \(box-provision\)/)
  await assert.rejects(box.execArgv!('a1', ['id']), /no isolation step \(box-provision\)/)
  assert.ok(!g.calls.some((c) => c[0] === 'exec' && c.includes('id')), 'no command ran in the box')
})

test('execArgv: an empty argv, a non-string element and a NUL are rejected before docker runs', async () => {
  const f = fake()
  const box = createDockerBox('img', { lazyStart: true, docker: f.docker })
  await assert.rejects(box.execArgv!('a1', []))
  await assert.rejects(box.execArgv!('a1', ['ls', 5 as unknown as string]))
  await assert.rejects(box.execArgv!('a1', ['ls', 'a\0b']))
  await assert.rejects(box.execArgv!('a1', ['']))
  assert.equal(f.calls.length, 0)
})

test("execArgv: no 'root' value anywhere in the slot or its implementation", () => {
  const slots = fs.readFileSync(new URL('../../slots.ts', import.meta.url), 'utf8')
  const iface = /interface ExecArgvOpts[^\n]*/.exec(slots)![0]
  assert.ok(!/root/.test(iface.replace(/There is no root\./, '')), iface)
  const start = SRC.indexOf('const execArgv =')
  const end = SRC.indexOf('const FILE_OP_SEC')
  const body = SRC.slice(start, end)
  assert.ok(body.length > 100)
  assert.ok(!/'root'|"root"|`root`/.test(body))
  assert.ok(!/bash|\bsh\b|-lc/.test(body.replace(/no shell/g, '')))
})

test('display input: an already-aborted signal starts nothing; the signal reaches the exec; no signal changes nothing', async () => {
  const calls: string[][] = []
  const sigs: (AbortSignal | undefined)[] = []
  const run: DockerFn = async (a, o) => (calls.push(a), sigs.push(o?.signal), { stdout: '', stderr: '', combined: '', code: 0 })
  const box = { exec: async () => ({ output: '', exitCode: 0 }), state: async () => 'running' } as never
  const d = createDockerDisplay({ box, run, name: (i) => `box-${i}` })
  const ac = new AbortController()
  ac.abort()
  await assert.rejects(d.input('a', { type: 'key', keys: 'Tab' }, { signal: ac.signal }))
  assert.equal(calls.length, 0)
  const live = new AbortController()
  await d.input('a', { type: 'key', keys: 'Tab' }, { signal: live.signal })
  assert.equal(sigs[0], live.signal)
  await d.input('a', { type: 'key', keys: 'Tab' })
  assert.equal(sigs[1], undefined)
  assert.equal(calls.length, 2)
})

test('display input: Stop while the box wakes starts no xdotool', async () => {
  const calls: string[][] = []
  const run: DockerFn = async (a) => (calls.push(a), { stdout: '', stderr: '', combined: '', code: 0 })
  const ac = new AbortController()
  const box = { exec: async () => { ac.abort(); return { output: '', exitCode: 0 } }, state: async () => 'running' } as never
  const d = createDockerDisplay({ box, run, name: (i) => `box-${i}` })
  await assert.rejects(d.input('a', { type: 'key', keys: 'Tab' }, { signal: ac.signal }))
  assert.equal(calls.length, 0)
})

test('DRIVES_SCREEN: clipboard, window, a11y programs match; ordinary commands do not', () => {
  for (const s of ['xclip -o', 'xsel -b', 'wmctrl -l', 'xprop -root', 'xwininfo -tree', 'gtk-launch app', 'python3 -c "import pyatspi"', 'from gi.repository import Atspi', 'box-a11y dump', 'box-ax tree', 'xdotool key a', 'ydotool type x', 'xdg-open u', 'dbus-send --session'])
    assert.ok(DRIVES_SCREEN.test(s), s)
  for (const s of ['ls', 'cat notes.txt', 'echo hello', 'git status', 'node build.js']) assert.ok(!DRIVES_SCREEN.test(s), s)
})
