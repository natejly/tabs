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

test('unserve runs serve --https=443 off', async () => {
  const { deps, calls, asked } = fake({ served: false, err: WARN, code: 0 })
  const st = await unserve('4000', deps)
  assert.deepEqual(calls[0], ['serve', '--https=443', 'off'])
  assert.equal(st.serveUrl, undefined)
  assert.deepEqual(asked, ['/bin/tailscale', '/bin/tailscale'], 'the status comes from the same CLI, not from whatever this computer has installed')
})
