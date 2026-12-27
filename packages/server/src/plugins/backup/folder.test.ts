import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { serve } from '@hono/node-server'
import { FOLDER_FILE, readFolderChoice } from '@tabs/protocol/dataroot'
import { ensureCliToken, ensureToken } from '../../config.js'
import { backupDb } from '../../db.js'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { publishFailed, type FolderView } from './folder.js'
import { deps } from './index.js'

/** A server on loopback whose data folder is the home folder's own, with a passphrase backup of it. */
async function setup() {
  const m = makeCtx(new FakeClaude([]))
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'backup-folder-')))
  fs.symlinkSync(m.root, path.join(home, '.boathouse'))
  Object.assign(deps, { keys: undefined, home, volumes: path.join(home, 'none'), platform: 'linux' })
  const owner = ensureToken(m.root), cli = ensureCliToken(m.root)
  const app = createApp(m.ctx, owner)
  let last: Promise<Response> | undefined // the answer to the newest request, also when nobody waits for it any more
  const server = serve({ fetch: (r, e) => (last = Promise.resolve(app.fetch(r, e))), port: 0, hostname: '127.0.0.1' })
  await new Promise((r) => server.once('listening', r))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const send = async (token: string, method: string, p: string, body?: unknown, headers = {}, signal?: AbortSignal) => {
    const r = await fetch(base + p, { method, signal, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
    return { status: r.status, json: (await r.json().catch(() => ({}))) as any }
  }
  const call = (method: string, p: string, body?: unknown, headers?: object) => send(owner, method, `/api/apps/backup${p}`, body, headers)
  const folder = async () => (await call('GET', '')).json.folder as FolderView
  const pair = async (grant: 'owner' | 'device') => {
    const { code } = (await send(owner, 'POST', '/api/devices/pair/start', { url: 'http://100.64.0.1:4000', grant })).json
    return (await send('', 'POST', '/pair/complete', { code, label: grant, platform: 'darwin', machineId: `m-${grant}` })).json.deviceToken as string
  }
  assert.equal((await call('PUT', '', { enabled: true, mode: 'passphrase', intervalHours: 24, keep: 14, targets: {}, passphrase: 'a long passphrase' })).status, 200)
  const restore = async (name: string) => {
    assert.equal((await call('POST', '/run', {})).json.lastRuns.local.status, 'ok')
    const [snap] = (await call('GET', '/snapshots?target=local')).json
    const dest = path.join(home, name)
    const r = await call('POST', '/restore', { target: 'local', snapshot: snap.id, repo: snap.repo, dest })
    assert.equal(r.status, 200, JSON.stringify(r.json))
    return { dest, made: snap.at as number }
  }
  return { ...m, home, owner, cli, answer: () => last!, send, call, folder, pair, restore, close: () => { server.close(); m.cleanup(); fs.rmSync(home, { recursive: true, force: true }) } }
}
const chosen = (home: string) => readFolderChoice(home).next?.root

test('a restored backup is listed, can be asked for and cancelled; nothing is switched before a start', async () => {
  const s = await setup()
  try {
    assert.deepEqual(await s.folder(), { root: s.root, fixed: false, others: [], restart: 'server' })
    const { dest, made } = await s.restore('Restored')
    const f = await s.folder()
    assert.deepEqual(f.others.map(({ at, ...o }) => [typeof at, o]), [['number', { root: dest, made }]])
    const r = await s.call('POST', '/use', { root: dest })
    assert.equal(r.status, 200, JSON.stringify(r.json))
    assert.deepEqual([r.json.root, r.json.next], [s.root, dest])
    assert.equal(chosen(s.home), dest)
    assert.equal((await s.call('DELETE', '/use')).json.next, undefined)
    assert.ok(!fs.existsSync(path.join(s.home, FOLDER_FILE)))
    fs.rmSync(dest, { recursive: true })
    assert.deepEqual((await s.folder()).others, [], 'one that was deleted is not offered')
  } finally { s.close() }
})

test('an app that is gone before the check of the data is over gets no switch: one at a later start would come as a surprise', async () => {
  const s = await setup()
  try {
    const { dest } = await s.restore('Restored')
    const gone = new AbortController(), home = deps.home
    Object.defineProperty(deps, 'home', { configurable: true, get: () => { setImmediate(() => gone.abort()); return home } }) // read right before the check, which starts a worker and reads the whole database
    await assert.rejects(s.send(s.owner, 'POST', '/api/apps/backup/use', { root: dest }, {}, gone.signal), { name: 'AbortError' })
    Object.defineProperty(deps, 'home', { configurable: true, writable: true, enumerable: true, value: home })
    const r = await s.answer()
    assert.deepEqual([r.status, await r.json()], [409, { error: 'Nothing was changed: the app closed or lost the connection during the check.' }])
    assert.ok(!fs.existsSync(path.join(s.home, FOLDER_FILE)))
    assert.equal(s.ctx.audit.list({ kinds: ['backup_use'] }).length, 0)
  } finally { s.close() }
})

test('only a folder Tabs restored or used before: any other path is refused', async () => {
  const s = await setup()
  try {
    const other = path.join(s.home, 'made by hand')
    fs.mkdirSync(other)
    fs.copyFileSync(backupDb(s.ctx.db, s.root, 'x'), path.join(other, 'server.db'))
    for (const root of [other, s.root, '/', 'relative', '']) assert.equal((await s.call('POST', '/use', { root })).status, 400, root)
    assert.ok(!fs.existsSync(path.join(s.home, FOLDER_FILE)))
  } finally { s.close() }
})

test('a phone, a paired computer with full access, the command and a proxied request can neither see the folders nor switch', async () => {
  const s = await setup()
  try {
    const { dest } = await s.restore('Restored')
    const tokens = { device: await s.pair('device'), 'owner grant': await s.pair('owner'), command: s.cli }
    for (const [who, token] of Object.entries(tokens)) {
      assert.ok(token, who)
      assert.equal((await s.send(token, 'POST', '/api/apps/backup/use', { root: dest })).status, 403, who)
      assert.equal((await s.send(token, 'DELETE', '/api/apps/backup/use')).status, 403, who)
      assert.equal((await s.send(token, 'GET', '/api/apps/backup')).json.folder, undefined, who)
    }
    const via = { 'x-forwarded-for': '100.64.0.9' }
    assert.equal((await s.call('POST', '/use', { root: dest }, via)).status, 403, 'the owner\'s token through a proxy')
    assert.equal((await s.call('GET', '', undefined, via)).json.folder, undefined)
    assert.ok(!fs.existsSync(path.join(s.home, FOLDER_FILE)))
  } finally { s.close() }
})

test('a folder that could not be opened gives one card in the main chat, until it is read or tried again', async () => {
  const s = await setup()
  try {
    const { dest } = await s.restore('Restored')
    const cards = () => s.ctx.inbox.list().filter((i) => i.id === 'backup:folder')
    const failed = { root: dest, why: 'its database is damaged.', at: 7 }
    const fail = () => { fs.writeFileSync(path.join(s.home, FOLDER_FILE), JSON.stringify({ failed })); publishFailed(s.ctx) }
    publishFailed(s.ctx)
    assert.equal(cards().length, 0)
    fail(); fail()
    assert.equal(cards().length, 1)
    assert.equal(cards()[0]!.agentId, s.ctx.agents.ensureMain().id)
    assert.match(cards()[0]!.summary, /could not open .*Restored: its database is damaged\. Your earlier data is unchanged\./)
    assert.deepEqual((await s.folder()).failed, failed)
    assert.equal(await s.ctx.inbox.act('backup:folder', cards()[0]!.actions![0]!.id), true)
    assert.deepEqual([cards().length, (await s.folder()).failed], [0, undefined])
    fail()
    assert.equal((await s.call('POST', '/use', { root: dest })).status, 200)
    assert.deepEqual([cards().length, chosen(s.home)], [0, dest])
  } finally { s.close() }
})
