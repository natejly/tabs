import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'
import { serve, unserve, type ServeDeps } from '../main/tailscale'

const ST = JSON.stringify({ BackendState: 'Running', Self: { DNSName: 'mac.tail.ts.net.' } })
const ON = JSON.stringify({ Web: { 'mac.tail.ts.net:443': { Handlers: { '/': { Proxy: 'http://127.0.0.1:4000' } } } } })

function fake(opts: { served: boolean; out?: string; err?: string; code?: number | null; hang?: boolean }) {
  const calls: string[][] = []
  const state = { killed: false }
  const deps: ServeDeps = {
    cli: '/bin/tailscale',
    timeoutMs: 50,
    run: async (_c, args) => (args[0] === 'status' ? ST : opts.served ? ON : '{}'),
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
  return { deps, calls, state }
}

const WARN = 'Warning: client version "1.102.5" != tailscaled server version "1.102.4"\n'

test('serve: version warning + nonzero exit still succeeds when proxy is on', async () => {
  const { deps } = fake({ served: true, err: WARN, code: 1 })
  assert.equal((await serve('4000', deps)).serveUrl, 'https://mac.tail.ts.net')
})

test('serve: enable URL returns without waiting and kills the child', async () => {
  const { deps, state } = fake({ served: false, out: 'Serve is not enabled. Visit:\nhttps://login.tailscale.com/f/serve?node=abc\n', code: null })
  const st = await serve('4000', deps)
  assert.equal(st.enableUrl, 'https://login.tailscale.com/f/serve?node=abc')
  assert.equal(st.serveUrl, undefined)
  assert.ok(state.killed)
})

test('serve: real error is thrown without the version warning', async () => {
  const { deps } = fake({ served: false, err: WARN + 'boom happened\n', code: 1 })
  await assert.rejects(serve('4000', deps), (e: Error) => e.message === 'boom happened')
})

test('serve: timeout kills and throws', async () => {
  const { deps, state } = fake({ served: false, hang: true })
  await assert.rejects(serve('4000', deps), /did not respond/)
  assert.ok(state.killed)
})

test('unserve runs serve --https=443 off', async () => {
  const { deps, calls } = fake({ served: false, err: WARN, code: 0 })
  const st = await unserve('4000', deps)
  assert.deepEqual(calls[0], ['serve', '--https=443', 'off'])
  assert.equal(st.serveUrl, undefined)
})
