import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'
import { unserve, type ServeDeps } from '../main/tailscale'

const ST = JSON.stringify({ BackendState: 'Running', Self: { DNSName: 'mac.tail.ts.net.' } })
const ON = JSON.stringify({ Web: { 'mac.tail.ts.net:443': { Handlers: { '/': { Proxy: 'http://127.0.0.1:4000' } } } } })

function fake(opts: { served: boolean; out?: string; err?: string; code?: number | null; hang?: boolean }) {
  const calls: string[][] = []
  const asked: string[] = []
  const state = { killed: false }
  const deps: ServeDeps = {
    cli: '/bin/tailscale',
    timeoutMs: 50,
    run: async (c, args) => (asked.push(c), args[0] === 'status' ? ST : opts.served ? ON : '{}'),
    spawn: ((_c: string, args: string[]) => {
      calls.push(args)
      const c = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), kill: () => { state.killed = true } })
      setImmediate(() => {
        if (opts.out) c.stdout.emit('data', opts.out)
        if (opts.err) c.stderr.emit('data', opts.err)
        if (!opts.hang && opts.code !== null) c.emit('close', opts.code ?? 0)
      })
      return c
    }) as unknown as ServeDeps['spawn'],
  }
  return { deps, calls, asked, state }
}

const WARN = 'Warning: client version "1.102.5" != tailscaled server version "1.102.4"\n'

test('unserve: a real error is thrown without the version warning', async () => {
  const { deps } = fake({ served: true, err: WARN + 'boom happened\n', code: 1 })
  await assert.rejects(unserve('4000', deps), (e: Error) => e.message === 'boom happened')
})

test('unserve: timeout kills and throws', async () => {
  const { deps, state } = fake({ served: true, hang: true })
  await assert.rejects(unserve('4000', deps), /did not respond/)
  assert.ok(state.killed)
})

const PORTS = JSON.stringify({ TCP: { 443: { HTTPS: true }, 8443: { HTTPS: true } }, Web: { 'mac.tail.ts.net:443': { Handlers: { '/': { Proxy: 'http://127.0.0.1:3000' } } }, 'mac.tail.ts.net:8443': { Handlers: { '/': { Proxy: 'http://127.0.0.1:4000' } } } } })
test('unserve turns off the port this server is on, not another app\'s 443', async () => {
  for (const [before, port] of [[ON, 443], [PORTS, 8443]] as const) {
    const { deps, calls } = fake({ served: true, err: WARN, code: 0 })
    const st = await unserve('4000', { ...deps, run: async (_c, args) => (args[0] === 'status' ? ST : calls.length ? '{}' : before) })
    assert.deepEqual(calls, [['serve', `--https=${port}`, '--set-path=/', 'off']], 'only its own path: another app may be beside it on that port')
    assert.equal(st.serveUrl, undefined)
  }
})
test('unserve: still published afterwards is a failure whatever the exit code, and nothing runs when this server is not published', async () => {
  await assert.rejects(unserve('4000', fake({ served: true, code: 0 }).deps), /tailscale serve/)
  const off = fake({ served: false, code: 0 })
  await unserve('4000', off.deps)
  assert.deepEqual(off.calls, [])
  assert.ok(off.asked.length && off.asked.every((c) => c === '/bin/tailscale'), 'the status comes from the same CLI, not from whatever this computer has installed')
})
