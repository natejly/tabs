import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mock, test } from 'node:test'
import type { Backend, CredentialIpcMessage, DaemonServersIpcMessage } from '@boathouse/protocol'

// What the app tells the daemon it started, and when. Needs --experimental-test-module-mocks.
const root = mkdtempSync(join(tmpdir(), 'app-daemon-'))
const app = { isPackaged: true, on() {} }, powerMonitor = { on() {} }
const posted: (CredentialIpcMessage | DaemonServersIpcMessage)[] = []
const B = (id: string, kind: 'local' | 'remote', url: string, token = ''): Backend => ({ id, name: id, url, token, kind, pairedAt: 0, lastUsedAt: 0 })
const OFF = 'http://100.99.2.60:4000'
let list: Backend[] = [B('local', 'local', 'http://localhost:1'), B('off', 'remote', OFF, 't')]
mock.module('electron', { defaultExport: { app, powerMonitor }, namedExports: { app, powerMonitor } })
const here = (p: string) => new URL(p, import.meta.url).href
mock.module(here('./paths.ts'), { namedExports: { dataFile: (f: string) => join(root, f), dataRoot: () => root, logsDir: () => root, launchSpec: () => { throw new Error('not packaged') }, forkPackaged: () => Object.assign(new EventEmitter(), { pid: 1, kill() {}, postMessage: (m: never) => posted.push(m) }) } })
mock.module(here('./local-settings.ts'), { namedExports: { getBackendState: () => ({ activeId: 'local', backends: list }) } })
mock.module(here('./server.ts'), { namedExports: { ownServerToken: async () => 'owner', runningBackendId: () => 'local', serverUrl: () => 'http://localhost:1' } })
mock.method(globalThis, 'fetch', async (url: string) => { if (!url.startsWith('http://localhost:1/')) throw new TypeError('fetch failed'); return Response.json({ credential: 'own' }) })

test('removing a server that is off, or saying no to it, reaches the running daemon at once: a session of it may still run here', async () => {
  const { startDaemon, stopHeartbeat, syncDaemonServers } = await import('./daemon')
  try {
    startDaemon()
    while (!posted.length) await new Promise((r) => setTimeout(r, 10))
    assert.deepEqual(posted[0]!.servers?.map((s) => s.id), ['local'])
    await syncDaemonServers()
    assert.equal(posted.length, 1, 'nothing changed: nothing said')
    list = [list[0]!, { ...list[1]!, noServe: true }]
    await syncDaemonServers()
    assert.equal(posted.length, 2)
    list = [list[0]!]
    await syncDaemonServers()
    assert.deepEqual([posted.length, posted[2]!.servers?.map((s) => s.id)], [3, ['local']])
  } finally { stopHeartbeat(); rmSync(root, { recursive: true, force: true }) }
})
