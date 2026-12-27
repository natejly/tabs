import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { test } from 'node:test'
import { clearErrors, recentErrors } from '../../errors.js'
import type { Sandbox } from '../../slots.js'
import type { DockerFn } from './docker.js'
import { createDockerDisplay, xdotoolArgs } from './docker-display.js'

const ok = { stdout: '', stderr: '', combined: '', code: 0 }
function setup(reply: (a: string[]) => Partial<typeof ok> = () => ({})) {
  const calls: string[][] = []
  const execs: string[] = []
  const run: DockerFn = async (a) => (calls.push(a), { ...ok, ...reply(a) })
  const box = { exec: async (_i: string, c: string) => (execs.push(c), { output: '', exitCode: 0 }), state: async () => 'running' } as unknown as Sandbox
  const children: (EventEmitter & { stdin: PassThrough; stdout: PassThrough; killed: boolean; kill(): void; args: string[] })[] = []
  const spawn = ((cmd: string, args: string[]) => {
    const c = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), killed: false, args: [cmd, ...args], kill() { c.killed = true; c.emit('close', 0) } })
    children.push(c)
    return c
  }) as never
  return { calls, execs, children, d: createDockerDisplay({ box, run, name: (i) => `box-${i}`, spawn }) }
}

test('input: user text is one argv element after --, never through a shell', async () => {
  const s = setup()
  const evil = `;$(rm -rf /) "quoted" 'single' \`tick\``
  await s.d.input('a', { type: 'type', text: evil })
  const c = s.calls[0]
  assert.deepEqual(c.slice(0, 4), ['exec', 'box-a', 'env', 'DISPLAY=:1'])
  assert.equal(c.at(-1), evil)
  assert.equal(c.at(-2), '--')
  assert.ok(!c.includes('sh') && !c.includes('bash'))
  assert.deepEqual(s.execs, [':']) // counted as activity on the box
})

test('input: every action maps to xdotool; bad coordinates and keys throw before anything runs', async () => {
  assert.deepEqual(xdotoolArgs({ type: 'click', x: 10, y: 20, button: 'right', count: 2 }), ['mousemove', '10', '20', 'click', '--repeat', '2', '--delay', '60', '3'])
  assert.deepEqual(xdotoolArgs({ type: 'drag', x: 1, y: 2, toX: 3, toY: 4 }), ['mousemove', '1', '2', 'mousedown', '1', 'mousemove', '3', '4', 'mouseup', '1'])
  assert.deepEqual(xdotoolArgs({ type: 'scroll', x: 5, y: 6, dir: 'down', amount: 3 }), ['mousemove', '5', '6', 'click', '--repeat', '3', '5'])
  assert.deepEqual(xdotoolArgs({ type: 'key', keys: 'ctrl+l' }), ['key', '--clearmodifiers', '--', 'ctrl+l'])
  for (const bad of [{ x: 1280, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 800 }, { x: 1.5, y: 0 }, { x: NaN, y: 0 }]) assert.throws(() => xdotoolArgs({ type: 'move', ...bad }))
  assert.throws(() => xdotoolArgs({ type: 'key', keys: 'a; rm -rf /' }))
  assert.throws(() => xdotoolArgs({ type: 'type', text: 'x'.repeat(2001) }))
  assert.throws(() => xdotoolArgs({ type: 'scroll', x: 1, y: 1, dir: 'up', amount: 0 }))
  const s = setup()
  await assert.rejects(s.d.input('a', { type: 'move', x: 5000, y: 0 }))
  assert.equal(s.calls.length, 0)
})

test('ensure: concurrent callers share one box-display run; exit 127 means no display image', async () => {
  let n = 0
  const s = setup((a) => (a.includes('sh') ? (n++, { code: 0 }) : {}))
  assert.deepEqual(await Promise.all([s.d.ensure('a'), s.d.ensure('a')]), ['ready', 'ready'])
  assert.equal(n, 1)
  const missing = setup(() => ({ code: 127, stderr: 'exec: "box-display": executable file not found' }))
  assert.equal(await missing.d.ensure('a'), 'unavailable')
  const broken = setup(() => ({ code: 1, stderr: 'boom' }))
  await assert.rejects(broken.d.ensure('a'), /did not start: boom/)
})

test('ensure: clears a stale X lock before box-display (as chrome when isolated) and retries a non-127 failure once', async () => {
  let n = 0
  const s = setup((a) => (a.includes('sh') ? (n++, n === 1 ? { code: 1, stderr: 'x11vnc exited' } : { code: 0 }) : {}))
  assert.equal(await s.d.ensure('a'), 'ready')
  assert.equal(n, 2)
  const c = s.calls.find((x) => x.includes('sh'))!
  assert.match(c.at(-1)!, /pgrep -r R,S,D -u chrome -x Xvfb.*rm -f \/tmp\/\.X1-lock.*exec box-display/)
  let m = 0
  const gone = setup(() => (m++, { code: 127, stderr: 'sh: exec: box-display: not found' }))
  assert.equal(await gone.d.ensure('a'), 'unavailable')
  assert.equal(m, 1)
})

test('screenshot: parses base64, honours maxWidth, rejects bad widths', async () => {
  const s = setup(() => ({ stdout: 'QUJD\n' }))
  assert.deepEqual(await s.d.screenshot('a', { maxWidth: 640 }), { jpegBase64: 'QUJD', width: 640, height: 400 })
  assert.equal(s.calls[0].at(-1), '640')
  assert.deepEqual(await s.d.screenshot('a'), { jpegBase64: 'QUJD', width: 1280, height: 800 })
  await assert.rejects(s.d.screenshot('a', { maxWidth: 4000 }))
  const p = setup(() => ({ stdout: 'QUJD\n' }))
  await p.d.screenshot('a', { maxWidth: 480, peek: true })
  assert.deepEqual(p.execs, []) // a peek is not a use: no box.exec, so nothing starts and the idle stop is not held off
  await p.d.screenshot('a')
  assert.deepEqual(p.execs, [':'])
  clearErrors()
  const broken = setup(() => ({ code: 1, stderr: 'no x' }))
  await assert.rejects(broken.d.screenshot('a', { maxWidth: 480, peek: true }), /Screenshot failed: no x/)
  assert.deepEqual(recentErrors(), []) // a poller would fill the log
  await assert.rejects(broken.d.screenshot('a'), /Screenshot failed: no x/)
  assert.equal(recentErrors().length, 1)
})

test('view: socat to 127.0.0.1:5900 as an argv array, pipes bytes, does not touch the box, closeAll ends it', async () => {
  const s = setup()
  const v = await s.d.view('a')
  assert.equal(v.kind, 'rfb')
  const st = await (v as { open(): Promise<import('./sandbox.js').DisplayStream> }).open()
  assert.deepEqual(s.children[0].args, ['docker', 'exec', '-i', 'box-a', 'socat', '-', 'TCP:127.0.0.1:5900'])
  const got: Buffer[] = []
  st.onData((b) => got.push(b))
  s.children[0].stdout.write('RFB')
  st.send(Buffer.from('hi'))
  assert.equal(Buffer.concat(got).toString(), 'RFB')
  assert.equal(s.children[0].stdin.read().toString(), 'hi')
  assert.deepEqual(s.execs, [])
  let closed = 0
  st.onClose(() => closed++)
  s.d.closeAll('a')
  assert.equal(closed, 1)
  assert.ok(s.children[0].killed)
})

test('ensure: on an isolated box the Terminal listener is started as box after box-display', async () => {
  const calls: string[][] = []
  const run: DockerFn = async (a) => (calls.push(a), { ...ok })
  const box = { exec: async () => ({ output: '', exitCode: 0 }), state: async () => 'running', isolated: async () => true } as unknown as Sandbox
  assert.equal(await createDockerDisplay({ box, run, name: (i) => `box-${i}` }).ensure('a'), 'ready')
  assert.deepEqual(calls.at(-1), ['exec', '-u', 'box', 'box-a', 'box-term-listen'])
  assert.ok(!setup().calls.some((c) => c.includes('box-term-listen')))
})

test('typing gets a UTF-8 locale; the pointer is drawn only when asked', async () => {
  const calls: string[][] = []
  const d = createDockerDisplay({ box: { exec: async () => ({ output: '', exitCode: 0 }), state: async () => 'running' as const, isolated: async () => false }, run: async (args: string[]) => (calls.push(args), { code: 0, stdout: 'QUJD', stderr: '', combined: '' }), name: () => 'box-a' })
  await d.input('a', { type: 'type', text: 'héllo ✓' })
  assert.deepEqual(calls.at(-1)!.slice(2, 6), ['env', 'DISPLAY=:1', 'LANG=C.UTF-8', 'xdotool'])
  assert.equal(calls.at(-1)!.at(-1), 'héllo ✓')
  await d.screenshot('a', { pointer: true })
  assert.match(calls.at(-1)!.join(' '), /scrot -o -p "\$f"/)
  await d.screenshot('a')
  assert.match(calls.at(-1)!.join(' '), /scrot -o "\$f"/)
})

test('screenshot: the pixel fingerprint comes back only when asked, and a box without it still gives the picture', async () => {
  let stdout = 'QUJD\nfeed'; const calls: string[][] = []
  const d = createDockerDisplay({ box: { exec: async () => ({ output: '', exitCode: 0 }), state: async () => 'running' as const, isolated: async () => false }, name: () => 'box-a', run: async (args: string[]) => (calls.push(args), { code: 0, stdout, stderr: '', combined: '' }) } as never)
  assert.deepEqual(await d.screenshot('a', { maxWidth: 320, pixels: true }), { jpegBase64: 'QUJD', width: 320, height: 200, pixels: 'feed' })
  assert.match(calls.at(-1)!.join(' '), /identify -format '%#' "\$f"/)
  stdout = 'QUJD\n'
  assert.deepEqual(await d.screenshot('a', { maxWidth: 320, pixels: true }), { jpegBase64: 'QUJD', width: 320, height: 200 })
  assert.doesNotMatch((await d.screenshot('a'), calls.at(-1)!.join(' ')), /identify/)
})
