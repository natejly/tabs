import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, mock, test } from 'node:test'
import type { Backend } from '@tabs/protocol'
import { encodeJoin } from '@tabs/protocol/joinlink'
import { upsertRemote } from './backends'

// Opening a join link for a server this computer has already: what the question says, and what its box does. Needs --experimental-test-module-mocks.
const root = mkdtempSync(join(tmpdir(), 'join-again-')), here = (p: string) => new URL(p, import.meta.url).href
const X = 'http://100.99.2.50:4000', Y = 'http://100.99.2.51:4000', T = 'http://100.99.2.52:4000'
type Question = { checkboxChecked?: boolean; checkboxLabel?: string; detail: string }
let list: Backend[] = [], asked: Question[] = [], box: (q: Question) => boolean = (q) => !!q.checkboxChecked
mock.module('electron', { defaultExport: {}, namedExports: { app: { on() {} }, BrowserWindow: { getFocusedWindow: () => null }, dialog: { showMessageBox: async (q: Question) => { if (!q.checkboxLabel) return { response: 1 }; asked.push(q); return { response: 0, checkboxChecked: box(q) } } } } })
mock.module(here('./daemon.ts'), { namedExports: { machineId: () => 'm1', syncDaemonServers: async () => {} } })
mock.module(here('./server.ts'), { namedExports: { localToken: async () => 'owner', checkedToken: async () => 'owner', serverUrl: () => 'http://localhost:1' } })
mock.module(here('./paths.ts'), { namedExports: { dataRoot: () => root } })
mock.module(here('./notify.ts'), { namedExports: { nativeNote: () => ({ show() {} }) } })
mock.module(here('./workspaceMain.ts'), { namedExports: { switchBackend() {}, removeBackendAndSwitch: async () => ({ ok: true }) } })
mock.module(here('./local-settings.ts'), { namedExports: { getEndLater: () => [], setEndLater() {}, addBackend: (p: Parameters<typeof upsertRemote>[1]) => { const r = upsertRemote(list, p, 1, () => 'new'); list = r.backends; return r.id }, getBackendState: () => ({ activeId: 'local', backends: list }), renameBackend() {}, setBackendMachine() {}, getRemovedComputers: () => [], addRemovedComputer() {}, keepOutLists: (l: object) => l, setBackendRoutes() {}, dropRevoked: () => null, letServe: () => true, setBackendOneWay: () => true } })
mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
  const auth = (init?.headers as Record<string, string> | undefined)?.authorization
  if (url.endsWith('/pair/complete')) return Response.json({ deviceToken: `fresh-${new URL(url).port}-${new URL(url).hostname}`, grant: 'device' })
  if (url.endsWith('/api/devices/me')) return auth === `Bearer t-${new URL(url).hostname}` ? Response.json({ deviceId: 'm1', grant: 'device' }) : new Response('{}', { status: 401 })
  return new Response('{}', { status: 404 })
})
after(() => rmSync(root, { recursive: true, force: true }))

const has = (url: string, more: object = {}): Backend => ({ id: new URL(url).hostname, name: 'n', url, token: `t-${new URL(url).hostname}`, kind: 'remote', pairedAt: 0, lastUsedAt: 0, ...more })
const link = (...urls: string[]) => encodeJoin(urls.map((url, i) => ({ name: 'XYZ'[i]!, url, code: '12345678' })))
async function join1(before: Backend[], urls: string[], tick?: boolean) {
  const { joinNodes } = await import('./pairing')
  list = before; asked = []; box = tick === undefined ? (q) => !!q.checkboxChecked : () => tick
  const r = await joinNodes(link(...urls))
  return { q: asked[0]!, serves: r.results?.map((x) => (x as { serves?: boolean }).serves), noServe: urls.map((u) => list.find((b) => b.url === u)?.noServe) }
}

test('a server that may run commands here keeps that when the question is answered as it is, and loses it when the owner clears the box, which it says', async () => {
  const kept = await join1([has(X)], [X])
  assert.equal(kept.q.checkboxChecked, true)
  assert.match(kept.q.detail, /X can run commands and read and write files here now\. If you clear the box, that ends, and what is running here for it stops\./)
  assert.deepEqual([kept.serves, kept.noServe], [[true], [undefined]])
  assert.deepEqual((await join1([has(X)], [X], false)).noServe, [true])
})

test('the box is empty for a new server and for one the owner said no to, and then means no', async () => {
  for (const before of [[], [has(X, { noServe: true })]]) {
    const r = await join1(before, [X])
    assert.equal(r.q.checkboxChecked, false)
    assert.doesNotMatch(r.q.detail, /now/)
    assert.deepEqual([r.serves, r.noServe], [[false], [true]])
    assert.deepEqual((await join1(before, [X], true)).noServe, [undefined])
  }
})

test('a new server under a .ts.net name gets an empty box too: anyone can publish a host there', async () => {
  const r = await join1([has(X)], ['https://box.tail1234.ts.net'])
  assert.equal(r.q.checkboxChecked, false)
  assert.deepEqual([r.serves, r.noServe], [[false], [true]])
})

test('a link with both: the empty box is about the new one, and says so', async () => {
  const r = await join1([has(X)], [X, Y])
  assert.equal(r.q.checkboxChecked, false)
  assert.match(r.q.detail, /X can do that already and keeps it: the box is for the others\./)
  assert.deepEqual([r.serves, r.noServe], [[true, false], [undefined, true]])
})

test('one joined in the terminal runs commands here whatever the box says: the question does not promise otherwise', async () => {
  writeFileSync(join(root, 'daemon-servers.json'), JSON.stringify([{ url: T, deviceToken: `t-${new URL(T).hostname}` }]))
  const r = await join1([], [T])
  assert.equal(r.q.checkboxChecked, true)
  assert.match(r.q.detail, /X was joined in the terminal and can run commands here whatever you choose below\./)
  assert.doesNotMatch(r.q.detail, /clear the box/)
  assert.deepEqual((await join1([], [T], false)).serves, [true])
})
