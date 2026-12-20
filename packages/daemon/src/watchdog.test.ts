import assert from 'node:assert/strict'
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { after, test } from 'node:test'
import { processIdentity } from './identity.js'
import { WATCHDOG_SOURCE, startWatchdog } from './watchdog.js'

const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }
const until = async (fn: () => unknown, ms = 6000) => { const t = Date.now(); while (!fn()) { if (Date.now() - t > ms) throw new Error('timeout'); await new Promise((r) => setTimeout(r, 20)) } }
const kids: ChildProcess[] = []
const after_ = (c: ChildProcess) => { kids.push(c); return c }
const sleeper = () => after_(spawn('sleep', ['120'], { detached: true, stdio: 'ignore' }))
/** The watchdog as the daemon starts it; `stdin.end()` is the daemon dying. */
const dog = () => after_(spawn(process.execPath, ['-e', WATCHDOG_SOURCE], { detached: true, stdio: ['pipe', 'ignore', 'ignore'], env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } }))
const track = (d: ChildProcess, key: string, pid: number, ident: string | null) => d.stdin!.write(JSON.stringify({ op: 'track', key, pid, pgid: pid, ident }) + '\n')
after(() => { for (const c of kids) try { process.kill(c.pid!, 'SIGKILL') } catch { /* gone */ } })

test('the watchdog computes the same identity as identity.ts', () => {
  const mine = execFileSync(process.execPath, ['-e', WATCHDOG_SOURCE, 'identity', String(process.pid)], { encoding: 'utf8', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } })
  assert.equal(mine, processIdentity(process.pid))
})

test('daemon death (pipe EOF): tracked process GROUPS die, untracked and identity-mismatched processes do not, the watchdog exits', async () => {
  const d = dog()
  const dogExit = new Promise<void>((r) => d.on('exit', () => r()))
  // a tracked child with a grandchild in its group, one that ignores SIGTERM, an untracked one, and a "reused pid"
  const tracked = after_(spawn('sh', ['-c', 'sleep 120 & echo $! ; wait'], { detached: true, stdio: ['ignore', 'pipe', 'ignore'] }))
  const grandPid = Number(await new Promise<string>((r) => tracked.stdout!.once('data', (b) => r(String(b).trim()))))
  const stubborn = after_(spawn('sh', ['-c', 'trap "" TERM; while true; do sleep 1; done'], { detached: true, stdio: 'ignore' }))
  const untracked = sleeper(), reused = sleeper()
  await new Promise((r) => setTimeout(r, 200)) // let sh install its trap
  track(d, 't', tracked.pid!, processIdentity(tracked.pid!))
  track(d, 's', stubborn.pid!, processIdentity(stubborn.pid!))
  track(d, 'u', untracked.pid!, processIdentity(untracked.pid!)); d.stdin!.write(JSON.stringify({ op: 'untrack', key: 'u' }) + '\n')
  track(d, 'r', reused.pid!, 'linux:other-boot:1')
  await new Promise((r) => setTimeout(r, 300))
  assert.ok(alive(tracked.pid!) && alive(grandPid), 'nothing is touched while the daemon lives')
  d.stdin!.end() // the daemon was SIGKILLed: the kernel closes its end
  await until(() => !alive(tracked.pid!) && !alive(grandPid))
  await until(() => !alive(stubborn.pid!)) // SIGTERM ignored: SIGKILL after the grace
  await dogExit
  assert.ok(alive(untracked.pid!) && alive(reused.pid!))
})

test('startWatchdog: one helper in its own session; BOATHOUSE_DAEMON_NO_WATCHDOG=1 disables it', async () => {
  const w = startWatchdog({ env: { ...process.env, BOATHOUSE_DAEMON_NO_WATCHDOG: '' } })
  try {
    assert.ok(w.pid)
    const stat = execFileSync('ps', ['-o', 'stat=', '-p', String(w.pid)], { encoding: 'utf8' }).trim() // sid is procps only; the s state flag (session leader) is in procps and BSD ps
    assert.match(stat, /s/, 'its own session leader: immune to the daemon\'s process group signals')
    const c = sleeper(); w.track('x', c.pid!, c.pid!, processIdentity(c.pid!)!); w.untrack('x')
  } finally { if (w.pid) process.kill(w.pid, 'SIGKILL') }
  assert.equal(startWatchdog({ env: { ...process.env, BOATHOUSE_DAEMON_NO_WATCHDOG: '1' } }).pid, undefined)
})
