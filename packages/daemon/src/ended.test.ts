import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { Access } from '@tabs/protocol/access'
import { dataRootId } from '@tabs/protocol/dataroot'
import { healthProof } from '@tabs/protocol/serverproof'
import { endedServers } from './ended.js'
import type { ServerEntry } from './servers.js'

const NAME = 'box.t.ts.net', IP = '100.64.0.5', CLI = 'c'.repeat(40)
/** The addresses of the joined servers whose access is over, as this computer's own server has it. `devices`: who is in. */
async function over(joined: ServerEntry[], said: Partial<Access>, o: { devices?: object[] | null; dns?: Record<string, string[]>; settings?: object; /** When the list was last written. */ written?: number; kept?: ServerEntry[] } = {}): Promise<string[]> {
  const root = mkdtempSync(join(tmpdir(), 'ended-')), put = (f: string, v: unknown) => writeFileSync(join(root, f), JSON.stringify(v))
  put('server.json', { token: 'owner' }); put('cli.json', { token: CLI }); put('daemon-servers.json', joined); put('settings.json', o.settings ?? {})
  if (o.written !== undefined) utimesSync(join(root, 'daemon-servers.json'), o.written / 1000, o.written / 1000)
  const f = (async (url: string) => {
    const u = new URL(url)
    assert.equal(u.host, 'localhost:4999', 'the server of the other computer is not asked')
    if (u.pathname === '/health') return Response.json({ dataRootId: dataRootId(root), proof: healthProof(CLI, u.port, u.searchParams.get('proof')!) })
    if (u.pathname === '/api/devices') return Response.json(o.devices ?? [], { status: o.devices === null ? 500 : 200 })
    return Response.json(said)
  }) as unknown as typeof fetch
  try { return (await endedServers(root, ['http://localhost:4999'], f, async (h) => o.dns?.[h] ?? [])).map((e) => e.url) } finally { o.kept?.push(...JSON.parse(readFileSync(join(root, 'daemon-servers.json'), 'utf8')) as ServerEntry[]); rmSync(root, { recursive: true, force: true }) }
}
const box = (more: Partial<ServerEntry> = {}): ServerEntry => ({ url: `https://${NAME}`, deviceToken: 't', joinedAt: 1, ...more })
const ended = (...names: string[]): Partial<Access> => ({ ended: [{ names, at: 100 }] })

test('joined by its name, in the list here by its address: the name is looked up; no answer is no match, not an error', async () => {
  const dns = { [NAME]: [IP, 'fd7a:115c:a1e0::5'] }
  assert.deepEqual(await over([box()], ended('mb', IP), { dns }), [`https://${NAME}`])
  assert.deepEqual(await over([box()], ended('mb', 'fd7a:115c:a1e0::5'), { dns }), [`https://${NAME}`])
  assert.deepEqual(await over([box()], ended('mb', IP)), [])
  assert.deepEqual(await over([box({ machineId: 'mb' })], ended('mb', IP)), [`https://${NAME}`])
  assert.deepEqual(await over([box({ url: `http://${IP}:4000` })], ended('mb', IP)), [`http://${IP}:4000`])
})

test('one that was in through a linked server only is known by its machine id; one joined again since stays; so does the copy of a data folder at another address', async () => {
  assert.deepEqual(await over([box({ machineId: 'mb' })], ended('row', 'mb', IP)), [`https://${NAME}`])
  assert.deepEqual(await over([box({ machineId: 'mb', joinedAt: 101 })], ended('mb', IP)), [])
  const two = [box({ url: `http://${IP}:4000`, machineId: 'mb' }), box({ url: 'http://100.64.0.6:4000', deviceToken: 'copy', machineId: 'mb' })]
  assert.deepEqual(await over(two, ended('mb', IP)), [`http://${IP}:4000`])
  const app = { settings: { backends: [{ id: 'x', kind: 'remote', url: `https://${NAME}`, token: 't', machineId: 'mb', letIn: 50 }] } }
  assert.deepEqual(await over([box({ source: 'desktop', id: 'x' })], ended('mb'), app), [`https://${NAME}`])
})

test('its link for coding sessions is no access; full control under another id is', async () => {
  const joined = [box({ url: `http://${IP}:4000` })], said = { ...ended('mb', IP), inside: [['other', IP]] }
  assert.deepEqual(await over(joined, said, { devices: [{ id: 'other', grant: 'owner', scope: 'code' }] }), [`http://${IP}:4000`])
  assert.deepEqual(await over(joined, said, { devices: [{ id: 'other', grant: 'owner' }] }), [])
  assert.deepEqual(await over(joined, said, { devices: null }), []) // no word on who is in: nothing is dropped
})

test('back in with a code for less than full control, under its own id: its server still runs nothing here', async () => {
  const joined = [box({ machineId: 'mb' })], said = { ...ended('was', 'mb', IP), inside: [['mb', IP]] }
  assert.deepEqual(await over(joined, said, { devices: [{ id: 'mb', grant: 'device' }] }), [`https://${NAME}`])
  assert.deepEqual(await over(joined, said, { devices: [{ id: 'mb', grant: 'owner' }] }), [])
})

test('a server from before `ended`: an address alone says nothing there, as only a link may have ended', async () => {
  assert.deepEqual(await over([box({ url: `http://${IP}:4000` })], { revoked: [['link', IP]], revokedAt: [100], inside: [] }), [])
  assert.deepEqual(await over([box({ machineId: 'mb' })], { revoked: [['mb']], revokedAt: [100], inside: [] }), [`https://${NAME}`])
  assert.deepEqual(await over([box({ machineId: 'mb' })], { ended: [], revoked: [['mb']], revokedAt: [100], inside: [] }), []) // it left by itself
})

test('joined with a version that kept no time: the list was last written then, so an end from before says nothing and one from after counts. That time is kept', async () => {
  const at = 1_700_000_000_000, old = box({ machineId: 'mb', joinedAt: undefined }), said = { ended: [{ names: ['mb'], at }] }, kept: ServerEntry[] = []
  assert.deepEqual(await over([old], said, { written: at + 1000, kept }), [])
  assert.deepEqual(kept, [{ url: old.url, deviceToken: 't', machineId: 'mb', joinedAt: at + 1020 }])
  assert.deepEqual(await over(kept, { ended: [{ names: ['mb'], at: at + 5000 }] }, { written: at + 9000 }), [old.url]) // written again since, for another server
  assert.deepEqual(await over([old], said, { written: at - 1000 }), [old.url])
})

test('handed over by an app that kept no answer: when it was paired says it, also with no id here', async () => {
  const x = { id: 'x', kind: 'remote', url: `https://${NAME}`, token: 't', machineId: 'mb' }, handed = [box({ source: 'desktop', joinedAt: undefined })], kept: ServerEntry[] = []
  const by = (more: object, o: object = {}) => over(handed, ended('mb'), { settings: { backends: [{ ...x, ...more }] }, ...o })
  assert.deepEqual(await by({ pairedAt: 101 }, { kept }), [])
  assert.deepEqual(kept.map((e) => e.joinedAt), [undefined]) // the app's own list says when
  assert.deepEqual(await by({ pairedAt: 99 }), [`https://${NAME}`])
  assert.deepEqual(await by({ pairedAt: 101, letIn: 0 }), [`https://${NAME}`]) // added with nobody asked
})
