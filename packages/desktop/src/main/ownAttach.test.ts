import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { cpSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mock, test } from 'node:test'
import { dataRootId } from '@tabs/protocol/dataroot'
import { writeLockNote } from '@tabs/protocol/datalock'

// The app uses this computer's own server: what answers on its port is asked for proof before the app attaches and calls it with the owner token. Needs --experimental-test-module-mocks.
const root = mkdtempSync(join(tmpdir(), 'own-attach-')), CLI = 'c'.repeat(40), seen: string[] = []
writeFileSync(join(root, 'server.json'), JSON.stringify({ token: 'owner-secret' }))
let answer: (proof: string) => { body: string; status?: number; to?: string }
const s = createServer((q, a) => { seen.push(String(q.headers.authorization)); const r = answer(new URL(q.url!, 'http://x').searchParams.get('proof') ?? ''); a.writeHead(r.status ?? 200, r.to ? { location: r.to } : {}); a.end(r.body) })
await new Promise<void>((r) => s.listen(0, 'localhost', r))
const port = (s.address() as AddressInfo).port
process.env.TABS_DATA_ROOT = root
process.env.PORT = String(port)
delete process.env.TABS_E2E
const app = { isPackaged: false, getAppPath: () => root, getPath: () => root, on() {} }
mock.module('electron', { defaultExport: { app }, namedExports: { app, BrowserWindow: { getAllWindows: () => [] } } })
const here = (p: string) => new URL(p, import.meta.url).href
mock.module(here('./local-settings.ts'), { namedExports: { getBackendState: () => ({ activeId: 'local', backends: [] }), getRemoteOnly: () => false, getRemoteServer: () => null, touchBackend() {} } })
mock.module(here('./crashes.ts'), { namedExports: { reportServerExit() {} } })
const says = (o: object) => ({ body: JSON.stringify({ ok: true, ...o }) })
const proof = (key: string, nonce: string) => createHmac('sha256', key).update(`tabs-health:${port}:${nonce}`).digest('hex')

test('the app attaches to its own server only: not to another program on that port that answers /health, whatever it says', async () => {
  const { ensureServer, ownServerToken } = await import('./server')
  try {
    // a data folder no server that proves itself has used yet: one that names the folder is an older Tabs
    answer = () => ({ body: '<!doctype html>' })
    await assert.rejects(ensureServer(), /held by another program/)
    answer = () => says({})
    await assert.rejects(ensureServer(), /held by another program/)
    answer = () => ({ body: '', status: 302, to: '/login' }) // said at once, not after a server of its own failed on the taken port
    await assert.rejects(ensureServer(), /held by another program/)
    answer = (n) => says({ dataRootId: dataRootId(root), proof: proof(CLI, n) }) // one that can prove itself has written cli.json into its folder: this is another computer's, through a tunnel
    await assert.rejects(ensureServer(), /held by another program/)
    answer = () => says({ dataRootId: dataRootId(root) })
    await ensureServer()
    assert.equal(await ownServerToken(), 'owner-secret')
    writeFileSync(join(root, 'cli.json'), JSON.stringify({ token: CLI })) // from here on it can prove itself, so it has to
    for (const other of [() => ({ body: '<!doctype html>' }), () => says({}), () => says({ dataRootId: dataRootId(root) }), (n: string) => says({ dataRootId: dataRootId(root), proof: proof('x'.repeat(40), n) })]) {
      answer = other
      await assert.rejects(ensureServer(), /held by another program/)
      await assert.rejects(ownServerToken(), /Nothing was sent to it/)
    }
    const link = `${root}-link`
    symlinkSync(root, link)
    try {
      answer = (n) => says({ dataRootId: dataRootId(link), proof: proof(CLI, n) })
      await assert.rejects(ensureServer(), /held by another program/, 'the right key, but it names another folder: a copy')
      writeLockNote(link, port) // the same folder by another path, as its server wrote down
      await ensureServer()
      // a copy of the folder brings the note and the key along: what answers is still the original's server
      const copy = mkdtempSync(join(tmpdir(), 'own-attach-copy-'))
      cpSync(root, copy, { recursive: true })
      process.env.TABS_DATA_ROOT = copy
      try { await assert.rejects(ensureServer(), /held by another program/) } finally { process.env.TABS_DATA_ROOT = root; rmSync(copy, { recursive: true, force: true }) }
    } finally { rmSync(link) }
    assert.equal(await ownServerToken(), 'owner-secret')
    assert.deepEqual([...new Set(seen)], ['undefined'], 'the asking itself carries no token')
  } finally { s.closeAllConnections(); s.close(); rmSync(root, { recursive: true, force: true }) }
})
