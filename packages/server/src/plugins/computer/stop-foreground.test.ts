import assert from 'node:assert/strict'
import { type ChildProcess, spawn } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import { clearErrors, recentErrors } from '../../errors.js'
import type { ExecOpts } from '../../slots.js'
import { alive, FakeClaude, family, makeCtx, reap, text, toolUse, waitFor } from '../../testutil.js'
import { createDockerBox } from './docker.js'

/**
 * A stand-in for Docker that keeps its one property these tests are about: the command belongs to the daemon (this process), in a session of its own, and the
 * `docker` program on PATH is only a client. Killing the client leaves the command running, and what it prints after that is dropped.
 */
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fakedaemon-')), sock = path.join(root, 'd.sock')
fs.mkdirSync(path.join(root, 'bin')); fs.mkdirSync(path.join(root, 'home'))
fs.writeFileSync(path.join(root, 'bin', 'docker'), `#!${process.execPath}
const s = require('net').connect(${JSON.stringify(sock)})
const args = process.argv.slice(2)
s.write(JSON.stringify({ args, input: args.includes('-i') ? require('fs').readFileSync(0, 'base64') : '' }) + '\\n')
let buf = Buffer.alloc(0)
s.on('data', (b) => {
  buf = Buffer.concat([buf, b])
  while (buf.length >= 5 && buf.length >= 5 + buf.readUInt32BE(1)) {
    const kind = buf[0], n = buf.readUInt32BE(1), data = buf.subarray(5, 5 + n); buf = buf.subarray(5 + n)
    if (kind === 0) process.exitCode = Number(data), s.destroy(); else (kind === 1 ? process.stdout : process.stderr).write(data)
  }
})
`, { mode: 0o755 })
// The terminal of the Bot's screen: runs what it is given and keeps in `window` what it would show.
const screen = { log: path.join(root, 'box-shell.log'), window: path.join(root, 'window'), pid: path.join(root, 'window.pid') }
fs.writeFileSync(path.join(root, 'bin', 'lxterminal'), `#!/bin/sh
while [ "$1" != -e ]; do shift; done; shift
echo $$ >>'${screen.pid}'; exec "$@" >'${screen.window}' 2>&1
`, { mode: 0o755 })
fs.writeFileSync(path.join(root, 'home', '.bash_profile'), `PATH='${path.join(root, 'bin')}':$PATH\n`) // a login shell may set PATH anew, and this machine's own terminal must never open

/** `slow`: ms before a command starts. `asked`: commands that arrived, started or not. `stop`: what happens to a stop script (`refuse`: the daemon answers with an error). */
const daemon = { slow: 0, stop: { slow: 0, refuse: false }, warn: false, asked: 0, started: [] as { command: string; pid: number }[] }
const isStop = (argv: string[]) => /^S=\d+\n/.test(argv.at(-1)!)
const kids = new Set<ChildProcess>()
const server = net.createServer((c) => {
  c.on('error', () => {})
  const send = (kind: number, data: string | Buffer) => { const d = Buffer.from(data), h = Buffer.alloc(5); h[0] = kind; h.writeUInt32BE(d.length, 1); if (!c.destroyed) c.write(Buffer.concat([h, d])) }
  const reply = (out: string, code = 0, err = '') => { send(1, out); send(2, err); send(0, String(code)) }
  let asked = ''
  c.setEncoding('utf8').on('data', (d: string) => {
    if (!(asked += d).endsWith('\n')) return
    const { args, input } = JSON.parse(asked) as { args: string[]; input: string }
    if (args[0] !== 'exec') return reply(args[0] === 'inspect' ? 'true' : '')
    let i = 1
    for (; args[i]!.startsWith('-'); i++) if (args[i] !== '-i') i++
    const argv = args.slice(i + 1).map((a) => a.replaceAll('/tmp/box-shell.log', screen.log)), stop = isStop(argv)
    if (argv.at(-1)!.includes('box-provision')) return reply('isolated')
    if (stop && daemon.stop.refuse) return reply('', 1, 'Error response from daemon: no answer\n')
    if (daemon.warn) send(2, 'WARNING: Error loading config file\n')
    if (!stop) daemon.asked++
    setTimeout(() => {
      const kid = spawn(argv[0]!, argv.slice(1), { detached: true, stdio: ['pipe', 'pipe', 'pipe'], env: { PATH: process.env.PATH, HOME: path.join(root, 'home') } })
      kids.add(kid)
      if (!stop) daemon.started.push({ command: argv.at(-1)!, pid: kid.pid! })
      kid.stdin.on('error', () => {})
      kid.stdin.end(Buffer.from(input, 'base64'))
      kid.stdout.on('data', (d: Buffer) => send(1, d)); kid.stderr.on('data', (d: Buffer) => send(2, d))
      const end = (code: number | null, sig: NodeJS.Signals | null) => { if (kids.delete(kid)) send(0, String(code ?? 128 + os.constants.signals[sig!])) }
      kid.on('close', end)
      kid.on('exit', (code, sig) => setTimeout(end, 300, code, sig)) // like Docker, it does not wait for something left in the background that holds the output open
    }, stop ? daemon.stop.slow : daemon.slow)
  })
})
const saved = process.env.PATH
process.env.PATH = `${path.join(root, 'bin')}${path.delimiter}${saved}`
await new Promise<void>((r) => server.listen(sock, r))
after(() => {
  process.env.PATH = saved
  server.close()
  for (const k of kids) reap(family(k.pid!))
  fs.rmSync(root, { recursive: true, force: true })
})

const linux = { skip: process.platform !== 'linux', timeout: 60_000 } // a box is always Linux, and the scripts read /proc
const last = () => daemon.started.at(-1)!
const reset = () => { daemon.started = []; daemon.asked = 0; daemon.slow = 0; daemon.warn = false; daemon.stop = { slow: 0, refuse: false }; clearErrors() }
const INSTANT = 1500 // far below the 5 s a stop script may take, with room for a busy machine

/** Run `command`, press Stop once `n` processes of it run, and return them. The answer to Stop must come at once. */
async function stopped(command: string, n: number, o: ExecOpts = {}): Promise<{ pids: number[]; output: string }> {
  const box = createDockerBox('img'), ac = new AbortController(), at = daemon.started.length
  let seen = ''
  const p = box.exec('a1', command, { ...o, signal: ac.signal, onChunk: (s) => { seen = s } })
  await waitFor(() => daemon.started.length > at && /up\n/.test(seen) && family(last().pid).length >= n)
  const pids = family(last().pid), since = Date.now()
  ac.abort()
  const r = await p
  assert.ok(Date.now() - since < INSTANT, `Stop took ${Date.now() - since} ms`)
  assert.equal(r.exitCode, null)
  for (const m of r.output.matchAll(/^daemon (\d+)$/gm)) pids.push(Number(m[1]))
  return { pids, output: r.output }
}

test('Stop ends a command the Bot is waiting on, not just our connection to it: the command, a child in a session of its own, one that ignores TERM, and a daemon that left its parent and session behind', linux, async () => {
  reset()
  const all: number[] = []
  try {
    for (const [command, n] of [
      ['echo up; sleep 41.5; echo done', 4], // shell, timeout, shell, sleep
      ["setsid sh -c 'echo up; exec sleep 42.5' & sleep 43.5; echo done", 5],
      ["(trap '' TERM; exec setsid sh -c 'echo up; exec sleep 44.5') & sleep 45.5; echo done", 5],
      ['(setsid env -i sleep 46.5 & echo daemon $!); echo up; sleep 47.5; echo done', 4],
    ] as const) {
      const { pids, output } = await stopped(command, n)
      all.push(...pids)
      assert.ok(alive(pids).length > 0)
      assert.doesNotMatch(output, /bh-|done/)
      await waitFor(() => alive(pids).length === 0, 15_000)
    }
    assert.deepEqual(recentErrors(), [], 'a Stop is not an error')
  } finally { reap(all) }
})

test('Stop that comes while the computer is still starting the command: the answer is at once, and the command is ended when it starts', linux, async () => {
  reset()
  daemon.slow = 1000
  const box = createDockerBox('img'), ac = new AbortController()
  const p = box.exec('a1', 'sleep 48.5', { signal: ac.signal })
  await waitFor(() => daemon.asked === 1)
  const since = Date.now()
  ac.abort()
  assert.deepEqual([await p, daemon.started.length], [{ output: '', exitCode: null }, 0])
  assert.ok(Date.now() - since < INSTANT)
  await waitFor(() => daemon.started.length === 1)
  const { pid } = last()
  try { await waitFor(() => alive([pid]).length === 0, 15_000) } finally { reap(family(pid)) }
})

test('a command that can be stopped runs as it did before: same output, exit code, input and time limit, no pid line, and what it leaves in the background stays', linux, async () => {
  reset()
  const box = createDockerBox('img'), signal = new AbortController().signal
  const both = async (command: string, o: ExecOpts = {}) => {
    const plain = await box.exec('a1', command, o), stoppable = await box.exec('a1', command, { ...o, signal })
    assert.deepEqual(stoppable, plain, command)
    return plain
  }
  assert.deepEqual(await both('echo hi; exit 3'), { output: 'hi\n', exitCode: 3 })
  assert.deepEqual(await both('echo oops >&2'), { output: 'oops\n', exitCode: 0 })
  assert.deepEqual(await both('printf "no newline" >&2'), { output: 'no newline', exitCode: 0 })
  assert.deepEqual(await both(':'), { output: '', exitCode: 0 })
  assert.deepEqual(await both('cat; echo " $0"', { input: 'caf\u00e9 \u65e5' }), { output: 'caf\u00e9 \u65e5 bash\n', exitCode: 0 })
  assert.match((await both('nope-nope')).output, /^bash: line 1: nope-nope: command not found\n$/)
  assert.equal((await both('kill -9 $$')).exitCode, 137)
  assert.deepEqual(await both('sleep 9', { timeoutSec: 1 }), { output: '\n[timed out after 1s]', exitCode: 124 })
  const big = await both('seq 200000')
  assert.ok(big.cut && big.output.endsWith('199999\n200000\n'))
  daemon.warn = true // the CLI's own warning comes before the pid
  assert.deepEqual(await both('echo hi'), { output: 'WARNING: Error loading config file\nhi\n', exitCode: 0 })
  daemon.warn = false
  const { output } = await box.exec('a1', 'sleep 49.5 >/dev/null 2>&1 & (setsid sleep 50.5 >/dev/null 2>&1 & echo $!); echo $!', { signal })
  const left = output.trim().split('\n').map(Number)
  try { assert.deepEqual(alive(left).sort(), left.sort(), output) } finally { reap(left) }
  assert.deepEqual(recentErrors(), [])
})

test('a time limit that has to kill the command says the same as before', linux, async () => {
  reset()
  const box = createDockerBox('img'), command = "trap '' TERM; while :; do sleep 0.2; done"
  const [plain, stoppable] = await Promise.all([box.exec('a1', command, { timeoutSec: 1 }), box.exec('a1', command, { timeoutSec: 1, signal: new AbortController().signal })])
  assert.equal(plain.exitCode, 137)
  assert.deepEqual(stoppable, plain)
})

test('Stop in the moment a command finishes is never an error, whichever comes first', linux, async () => {
  reset()
  const failed: unknown[] = [], on = (e: unknown) => failed.push(e)
  process.on('unhandledRejection', on)
  try {
    const box = createDockerBox('img')
    const seen = new Set<number | null>()
    let left = 0
    for (let ms = 0; ms <= 160 || !seen.has(0); ms += 8) {
      const ac = new AbortController(), at = daemon.started.length
      const p = box.exec('a1', 'echo hi; sleep 0.05', { signal: ac.signal, onStopFailed: () => left++ })
      await waitFor(() => daemon.started.length > at)
      setTimeout(() => ac.abort(), ms)
      const r = await p
      assert.ok(r.exitCode === 0 ? r.output === 'hi\n' : r.exitCode === null && /^(hi\n)?$/.test(r.output), JSON.stringify(r))
      seen.add(r.exitCode)
    }
    assert.deepEqual([seen, left], [new Set([null, 0]), 0], 'both ends of the race were seen')
    await waitFor(() => kids.size === 0, 15_000)
    assert.deepEqual([failed, recentErrors()], [[], []])
  } finally { process.off('unhandledRejection', on) }
})

function turnWith(command: string, input: Record<string, unknown> = {}) {
  const m = makeCtx(new FakeClaude([[toolUse('t1', 'box_shell', { command, ...input })], [text('ok')]]), createDockerBox('img'))
  const main = m.ctx.agents.ensureMain()
  const entries = () => m.ctx.tx.page(main.id, undefined, 200)
  const card = () => entries().flatMap((e) => (e.body.kind === 'tool_call' ? [e.body] : []))[0]
  const notices = () => entries().flatMap((e) => (e.body.kind === 'notice' ? [e.body.text] : []))
  const events = () => entries().flatMap((e) => (e.body.kind === 'task_event' ? [e.body.event] : []))
  const press = async (stop: () => unknown = () => m.ctx.loop.interrupt(main.id), ready = () => true) => {
    void m.ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'go' }).catch(() => {})
    await waitFor(() => daemon.started.length > 0 && family(last().pid).length >= 4 && ready())
    const since = Date.now()
    stop()
    await waitFor(() => card()?.status === 'cancelled')
    assert.ok(Date.now() - since < INSTANT, `Stop took ${Date.now() - since} ms`)
    return family(last().pid)
  }
  return { ...m, main, notices, events, press }
}

test('the owner\'s Stop during box_shell: the card says stopped at once even when the computer is slow to confirm, and the command is gone after it with nothing more said', linux, async () => {
  reset()
  daemon.stop.slow = 2500
  const s = turnWith('echo up; sleep 51.5; echo done')
  let pids: number[] = []
  try {
    pids = await s.press()
    assert.equal(alive(pids).length, 4)
    await waitFor(() => alive(pids).length === 0, 15_000)
    await waitFor(() => kids.size === 0)
    assert.deepEqual([s.ctx.tasks.list(), s.notices(), s.events(), recentErrors()], [[], [], [], []])
  } finally { reap(pids); s.cleanup() }
})

test('a Stop (here Stop all) the computer does not confirm: the command is listed as a job being stopped, the owner is told once, and it is tried again until it is gone', linux, async () => {
  reset()
  daemon.stop.refuse = true
  const s = turnWith('echo up; sleep 52.5; echo done')
  let pids: number[] = []
  try {
    pids = await s.press(() => s.ctx.loop.interruptAll())
    await waitFor(() => s.notices().length > 0)
    const job = s.ctx.tasks.list()[0]!
    assert.deepEqual([job.status, !!job.stoppingAt, !!job.stopFailedAt, job.pid, job.title, job.boxAgentId], ['running', true, true, pids[0], 'echo up; sleep 52.5; echo done', s.main.id])
    await s.ctx.tasks.tick(); await s.ctx.tasks.stopped(job.id)
    assert.match(s.notices().join('\n'), /^Could not confirm that "echo up; sleep 52\.5; echo done" stopped\. It may still be running\.[^\n]*$/)
    assert.deepEqual([s.events(), alive(pids).length], [[], 4], 'nothing says it was started')
    daemon.stop.refuse = false
    await s.ctx.tasks.tick()
    assert.equal(await s.ctx.tasks.stopped(job.id), true)
    assert.deepEqual([s.ctx.tasks.get(job.id)!.status, s.events(), alive(pids)], ['cancelled', ['cancelled'], []])
  } finally { reap(pids); s.cleanup() }
})

test('Stop during a command shown on the screen ends the command and leaves the window it opened, with what was printed', linux, async () => {
  reset()
  const s = turnWith('echo up; sleep 53.5; echo done', { show: true })
  const shown = () => { try { return fs.readFileSync(screen.window, 'utf8') } catch { return '' } }
  let pids: number[] = [], windows: number[] = []
  try {
    pids = await s.press(undefined, () => /^up$/m.test(shown()))
    windows = fs.readFileSync(screen.pid, 'utf8').trim().split('\n').map(Number)
    const command = pids.filter((p) => !windows.includes(p))
    await waitFor(() => alive(command).length === 0 && kids.size === 0, 15_000)
    assert.deepEqual([windows.length, alive(windows), shown()], [1, windows, '\n$ echo up; sleep 53.5; echo done\nup\n'])
    assert.deepEqual([s.ctx.tasks.list(), recentErrors()], [[], []])
  } finally { reap([...pids, ...windows]); s.cleanup() }
})
