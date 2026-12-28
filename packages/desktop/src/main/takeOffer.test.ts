import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mock, test } from 'node:test'

// Another computer offers itself and the app takes the offer. Needs --experimental-test-module-mocks.
const root = mkdtempSync(join(tmpdir(), 'take-offer-')), file = join(root, 'daemon-servers.json'), BOX = 'http://100.99.2.50:4000', OTHER = 'http://100.99.2.51:4000'
let removed: string[][] = [], asked = 0
const added: { url: string; token: string }[] = [], here = (p: string) => new URL(p, import.meta.url).href
mock.module('electron', { defaultExport: {}, namedExports: { app: { on() {} }, BrowserWindow: { getFocusedWindow: () => null }, dialog: { showMessageBox: async () => { asked++; return { response: 1 } } } } })
mock.module(here('./daemon.ts'), { namedExports: { machineId: () => 'm1', syncDaemonServers: async () => {} } })
mock.module(here('./server.ts'), { namedExports: { localToken: async () => 'owner', checkedToken: async () => 'owner', serverUrl: () => 'http://localhost:1' } })
mock.module(here('./paths.ts'), { namedExports: { dataRoot: () => root } })
mock.module(here('./notify.ts'), { namedExports: { nativeNote: () => ({ show() {} }) } })
mock.module(here('./workspaceMain.ts'), { namedExports: { switchBackend() {}, removeBackendAndSwitch: async () => ({ ok: true }) } })
mock.module(here('./local-settings.ts'), { namedExports: { getEndLater: () => [], setEndLater() {}, addBackend: (b: { url: string; token: string }) => { added.push(b); return 'x' }, getBackendState: () => ({ activeId: 'local', backends: [] }), renameBackend() {}, setBackendMachine() {}, getRemovedComputers: () => removed, addRemovedComputer() {}, keepOutLists: (l: object) => l, setBackendRoutes() {}, dropRevoked: () => null, letServe: () => true, setBackendOneWay: () => true } })
mock.method(globalThis, 'fetch', async (url: string) => {
  if (url.endsWith('/pair/back/waiting')) return Response.json({ waiting: 1 })
  if (url.endsWith('/pair/back/claim')) return Response.json([{ url: BOX, name: 'Box', machineId: 'box', code: '123456', ask: false }])
  if (url === `${BOX}/pair/complete`) return Response.json({ deviceToken: 'fresh', grant: 'owner' })
  throw new TypeError('fetch failed')
})

test('taking an offer makes the pairing joined in the terminal with that server dead, so it goes from the background service\'s list; others stay', async () => {
  writeFileSync(file, JSON.stringify([{ url: BOX, deviceToken: 'dead' }, { url: OTHER, deviceToken: 'fine' }]))
  try {
    await (await import('./pairing')).takeOffers()
    assert.deepEqual(added.map((b) => [b.url, b.token]), [[BOX, 'fresh']])
    assert.deepEqual((JSON.parse(readFileSync(file, 'utf8')) as { deviceToken: string }[]).map((e) => e.deviceToken), ['fine'])
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('an offer from a computer the owner removed here is not taken without a question', async () => {
  added.length = 0
  for (const names of [['box'], ['100.99.2.50']]) {
    removed = [names]; asked = 0
    await (await import('./pairing')).takeOffers()
    assert.deepEqual([asked, added.length], [1, 0], names[0])
  }
})
