import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mock, test } from 'node:test'
import { dataRootId } from '@boathouse/protocol/dataroot'

// The app is connected to another server, so its own one may not run: what answers on this computer's port is asked for proof before it gets the owner token. Needs --experimental-test-module-mocks.
const root = mkdtempSync(join(tmpdir(), 'own-token-')), CLI = 'c'.repeat(40)
writeFileSync(join(root, 'server.json'), JSON.stringify({ token: 'owner-secret' }))
writeFileSync(join(root, 'cli.json'), JSON.stringify({ token: CLI }))
let key: string | undefined = CLI
const s = createServer((q, a) => a.end(JSON.stringify({ ok: true, dataRootId: dataRootId(root), ...(key ? { proof: createHmac('sha256', key).update(`tabs-health:${(s.address() as AddressInfo).port}:${new URL(q.url!, 'http://x').searchParams.get('proof')}`).digest('hex') } : {}) })))
await new Promise<void>((r) => s.listen(0, 'localhost', r))
process.env.BOATHOUSE_DATA_ROOT = root
process.env.PORT = String((s.address() as AddressInfo).port)
const app = { isPackaged: false, getAppPath: () => root, getPath: () => root, on() {} }
mock.module('electron', { defaultExport: { app }, namedExports: { app, BrowserWindow: { getAllWindows: () => [] } } })
const here = (p: string) => new URL(p, import.meta.url).href
mock.module(here('./local-settings.ts'), { namedExports: { getBackendState: () => ({ activeId: 'r1', backends: [] }), getRemoteOnly: () => true, getRemoteServer: () => ({ url: 'http://100.64.0.2:4000', token: 't' }), touchBackend() {} } })
mock.module(here('./crashes.ts'), { namedExports: { reportServerExit() {} } })

test('the owner token is handed out only while this computer\'s own server answers on its port', async () => {
  const { ownServerToken } = await import('./server')
  try {
    key = undefined
    await assert.rejects(ownServerToken(), /Another server answers/, 'a server that cannot prove it, and this run did not start one')
    key = CLI
    assert.equal(await ownServerToken(), 'owner-secret')
    key = 'x'.repeat(40) // the same user name behind a tunnel
    await assert.rejects(ownServerToken(), /Nothing was sent to it/)
    await new Promise((r) => { s.closeAllConnections(); s.close(r) })
    await assert.rejects(ownServerToken(), /does not answer/)
  } finally { s.closeAllConnections(); s.close(); rmSync(root, { recursive: true, force: true }) }
})
