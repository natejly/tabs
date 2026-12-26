import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, afterEach, before, beforeEach, test } from 'node:test'
import { deps as worker, fakeGoogle, serve, testDb } from '@boathouse/cloud/testing'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx, mintTestDevice } from '../../testutil.js'
import { uid } from '../../util.js'
import { checkOf, deriveKey } from '../backup/crypto.js'
import { restore } from '../backup/engine.js'
import { deps as backups, localBackups, runBackup } from '../backup/index.js'
import { Gate, init, installFake } from '../claude-code/fakesdk.js'
import { addRepo } from '../claude-code/repos.js'
import { create } from '../claude-code/runner.js'
import { addEvent, events, sessions, type Rec } from '../claude-code/store.js'
import { accounts, net as google, sealRefresh } from '../google/client.js'
import { client, cloudUrl, net } from './client.js'
import { cleanRemote } from './sessions.js'
import { conn, live } from './state.js'

const OWNER = 'me@x.com'
const PASS = 'correct horse battery'
let signer: Awaited<ReturnType<typeof fakeGoogle>>
let db: ReturnType<typeof testDb>, srv: Awaited<ReturnType<typeof serve>>, url: string
let calls: string[] = []
let fake: ReturnType<typeof installFake>
let tmp: string
const realGoogle = google.fetch, realNet = net.fetch, realBackups = { ...backups }

before(async () => { signer = await fakeGoogle(); worker.fetch = signer.fetch })
beforeEach(async () => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cloudsync-')))
  db = testDb()
  srv = await serve({ DB: db, OWNER_EMAIL: OWNER, GOOGLE_CLIENT_IDS: 'cid' })
  url = srv.url
  calls = []
  process.env.GOOGLE_CLIENT_ID = 'cid'; process.env.GOOGLE_CLIENT_SECRET = 'cs'
  google.fetch = async () => new Response(JSON.stringify({ access_token: 'a', expires_in: 3600, id_token: await signer.idToken({ email: OWNER, aud: 'cid' }) }), { headers: { 'content-type': 'application/json' } })
  net.fetch = (u, i) => { calls.push(`${i?.method} ${new URL(String(u)).pathname}`); return realNet(u, i) }
  Object.assign(backups, { platform: 'linux', home: tmp, keys: undefined })
  fake = installFake([[init(), { wait: new Gate().promise }], [init(), { wait: new Gate().promise }]])
})
afterEach(async () => {
  fake.restore()
  google.fetch = realGoogle; net.fetch = realNet; Object.assign(backups, realBackups)
  await srv.close()
  fs.rmSync(tmp, { recursive: true, force: true })
})
after(() => { worker.fetch = (u) => fetch(u) })

function computer() {
  const m = makeCtx(new FakeClaude([]))
  const { ctx } = m
  const app = createApp(ctx, 'tok')
  accounts(ctx).put({ id: 'acct', email: OWNER, color: 'blue', refresh: sealRefresh(ctx, 'r'), connectedAt: Date.now() })
  const call = async (method: string, p = '', body?: unknown, token = 'tok', plugin = 'cloudsync') => {
    const r = await app.request(`/api/apps/${plugin}${p}`, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) })
    return { status: r.status, json: (await r.json().catch(() => ({}))) as any }
  }
  const ok = async (method: string, p = '', body?: unknown) => { const r = await call(method, p, body); assert.equal(r.status, 200, `${method} ${p}: ${JSON.stringify(r.json)}`); return r.json }
  const sync = () => ok('POST', '/sync')
  const connect = async (passphrase = PASS) => { await ok('POST', '/connect', { url, accountId: 'acct', passphrase }); return sync() }
  return { ...m, app, call, ok, sync, connect }
}
type Computer = ReturnType<typeof computer>

/** A git project with an origin, added as a coding folder. */
async function project(c: Computer, dir: string, remote: string) {
  const p = path.join(tmp, dir)
  fs.mkdirSync(p, { recursive: true })
  execFileSync('git', ['init', '-q', '-b', 'main', p])
  execFileSync('git', ['-C', p, 'remote', 'add', 'origin', remote])
  return { path: p, repo: (await addRepo(c.ctx, p)).repo }
}

async function codingSession(c: Computer, repoId: string, title = 'Secret title zebra', prompt = 'Secret prompt giraffe') {
  const made = await create(c.ctx, { agentId: c.ctx.agents.ensureMain().id, source: 'user', origin: 'user', repoId, prompt: '', title, bots: [], worktree: 'none' })
  const s = made as Rec
  sessions(c.ctx).put({ ...sessions(c.ctx).get(s.id)!, prompt, turns: 2 })
  addEvent(c.ctx, s.id, { kind: 'note', text: 'Owner: please paint the walrus', from: 'owner' })
  addEvent(c.ctx, s.id, { kind: 'text', text: 'The walrus is painted.' })
  return sessions(c.ctx).get(s.id)!
}

const dump = (): string => ['parts', 'items', 'meta', 'devices'].flatMap((t) => db.raw.prepare(`SELECT * FROM ${t}`).all() as Record<string, unknown>[]).flatMap((r) => Object.values(r).map((v) => (Buffer.isBuffer(v) ? v.toString('latin1') : String(v)))).join('\n')
const items = (space: string) => db.raw.prepare('SELECT key, gone FROM items WHERE space=? ORDER BY key').all(space) as { key: string; gone: number }[]
const liveKeys = (space: string) => items(space).filter((i) => !i.gone).map((i) => i.key)

test('the address must be https (http only for this computer) and remotes lose their logins', () => {
  assert.equal(cloudUrl('tabs.me.workers.dev/x?y=1'), 'https://tabs.me.workers.dev')
  assert.equal(cloudUrl('http://127.0.0.1:8787/'), 'http://127.0.0.1:8787')
  for (const bad of ['http://example.com', 'ftp://x', 'https://u:p@example.com']) assert.throws(() => cloudUrl(bad))
  assert.equal(cleanRemote('https://x-access-token:ghp_abc@github.com/o/r.git?token=1'), 'https://github.com/o/r.git')
  assert.equal(cleanRemote('git@github.com:o/r.git'), 'github.com:o/r.git')
  assert.equal(cleanRemote('/home/me/r'), '')
})

test('a redirect is not followed', async () => {
  net.fetch = async () => new Response(null, { status: 302, headers: { location: 'https://elsewhere.example' } })
  await assert.rejects(client('https://a.example', 't').me(), /somewhere else/)
})

test('connect, wrong passphrase on the second computer, sync, read, continue, delete', async () => {
  const a = computer(), b = computer()
  try {
    const before = await a.ok('GET')
    assert.equal(before.connected, false)
    assert.equal(before.setupCommand, `pnpm --filter @boathouse/cloud run setup --email=${OWNER} --client=cid`)
    assert.equal(calls.length, 0, 'nothing is sent before it is connected')

    assert.match((await a.call('POST', '/connect', { url, accountId: 'acct', passphrase: 'short' })).json.error, /8 characters/)
    const state = await a.connect()
    assert.equal(state.connected, true)
    assert.equal(state.email, OWNER)
    assert.equal(state.devices.filter((d: any) => d.current).length, 1)
    assert.ok(!JSON.stringify(conn(a.ctx)).includes(live(a.ctx)!.key.toString('hex')), 'the key is sealed at rest')
    assert.ok(!JSON.stringify(a.ctx.store('cloudsync').list()).includes(PASS))

    const wrong = await b.call('POST', '/connect', { url, accountId: 'acct', passphrase: 'another passphrase' })
    assert.equal(wrong.status, 400)
    assert.match(wrong.json.error, /Wrong passphrase/)
    assert.equal((await b.ok('GET')).connected, false)
    assert.equal((db.raw.prepare('SELECT COUNT(*) n FROM devices').get() as { n: number }).n, 1, 'the refused computer keeps no token')

    const onA = await project(a, 'a/site', 'https://tok:sekrit@github.com/me/site.git')
    const s = await codingSession(a, onA.repo.id)
    const side = await codingSession(a, onA.repo.id, 'A side chat')
    sessions(a.ctx).put({ ...side, sideOf: { sessionId: s.id, engine: 'claude-code', title: s.title, at: 1 } })
    assert.equal((await a.sync()).sessions.count, 1)
    assert.deepEqual(liveKeys('sessions'), [s.id])
    calls = []
    await a.sync()
    assert.deepEqual(calls.filter((c) => /^(PUT|POST)/.test(c)), [], 'unchanged means no upload')

    for (const word of ['zebra', 'giraffe', 'walrus', 'sekrit', 'github.com', PASS]) assert.ok(!dump().includes(word), `the cloud holds no plaintext "${word}"`)

    assert.deepEqual(await a.ok('GET', '/sessions'), [], 'its own are never listed as another\'s')
    await b.connect()
    const list = await b.ok('GET', '/sessions')
    assert.equal(list.length, 1)
    assert.deepEqual({ id: list[0].id, title: list[0].title, project: list[0].project, turns: list[0].turns, here: list[0].here, running: list[0].running }, { id: s.id, title: 'Secret title zebra', project: onA.repo.label, turns: 2, here: false, running: false })
    const read = await b.ok('GET', `/sessions/${s.id}`)
    assert.equal(read.prompt, 'Secret prompt giraffe')
    assert.deepEqual(read.lines, [{ who: 'owner', text: 'please paint the walrus' }, { who: 'assistant', text: 'The walrus is painted.' }])
    assert.equal(sessions(b.ctx).list().length, 0)

    const need = await b.call('POST', `/sessions/${s.id}/continue`, {})
    assert.equal(need.status, 409)
    assert.equal(need.json.needsFolder, true)
    assert.equal(need.json.project, onA.repo.label)
    assert.equal(need.json.remote, 'https://github.com/me/site.git')

    // Another folder name, the same origin over ssh.
    const onB = await project(b, 'b/elsewhere', 'git@github.com:me/site.git')
    const { sessionId } = await b.ok('POST', `/sessions/${s.id}/continue`, {})
    const made = sessions(b.ctx).get(sessionId)!
    assert.equal(made.repoId, onB.repo.id)
    assert.equal(made.state, 'idle')
    assert.equal(made.live, false)
    assert.equal(made.tainted, true)
    assert.deepEqual(made.taintSources, ['session-mention'])
    assert.match(made.nextCtx!, /<prior-transcript id=/)
    assert.ok(events(b.ctx, sessionId).some((e) => e.kind === 'text' && e.text === 'The walrus is painted.'))
    assert.equal(fake.fakes.length, 0, 'nothing is started')
    assert.equal((await b.ok('GET', '/sessions'))[0].here, true)
    assert.equal((await b.ok('POST', `/sessions/${s.id}/continue`)).sessionId, sessionId, 'opens the copy already here')

    const r = await b.app.request(`/api/claude-code/sessions/${sessionId}/send`, { method: 'POST', headers: { authorization: 'Bearer tok', 'content-type': 'application/json' }, body: JSON.stringify({ text: 'carry on' }) })
    assert.equal(r.status, 200, await r.clone().text())
    while (!fake.fakes[0]?.pushed.length) await new Promise((ok) => setTimeout(ok, 10))
    const first = JSON.stringify(fake.fakes[0]!.pushed[0]!.message.content)
    assert.match(first, /carry on/)
    assert.match(first, /prior-transcript/)
    assert.match(first, /The walrus is painted/)
    assert.equal(sessions(b.ctx).get(sessionId)!.nextCtx, undefined)

    // With a chosen folder.
    const other = await project(b, 'b/picked', 'https://example.com/unrelated.git')
    const second = await b.ok('POST', `/sessions/${s.id}/continue`, { path: other.path })
    assert.equal(sessions(b.ctx).get(second.sessionId)!.repoId, other.repo.id)

    // Archived while the cloud still says it is running: the end is sent once, then nothing more.
    sessions(a.ctx).put({ ...sessions(a.ctx).get(s.id)!, state: 'running' })
    await a.sync()
    assert.equal((await b.ok('GET', '/sessions')).find((x: any) => x.id === s.id).running, true)
    sessions(a.ctx).put({ ...sessions(a.ctx).get(s.id)!, state: 'stopped', archivedAt: Date.now() })
    await a.sync()
    assert.equal((await b.ok('GET', '/sessions')).find((x: any) => x.id === s.id).running, false)
    calls = []
    await a.sync()
    assert.deepEqual(calls.filter((c) => /^(PUT|POST)/.test(c)), [])

    sessions(a.ctx).del(s.id)
    await a.sync()
    assert.deepEqual(items('sessions').filter((i) => i.key === s.id), [{ key: s.id, gone: 1 }])
    assert.ok(!(await b.ok('GET', '/sessions')).some((x: any) => x.id === s.id))
  } finally { a.cleanup(); b.cleanup() }
})

test('a swapped or changed item is refused', async () => {
  const a = computer(), b = computer()
  try {
    await a.connect()
    const p = await project(a, 'site', 'https://github.com/me/site.git')
    const one = await codingSession(a, p.repo.id, 'One'), two = await codingSession(a, p.repo.id, 'Two')
    await a.sync()
    await b.connect()
    assert.equal((await b.ok('GET', '/sessions')).length, 2)
    const row = (id: string) => db.raw.prepare("SELECT upload, parts, head FROM items WHERE space='sessions' AND key=?").get(id) as { upload: string; parts: number; head: string }
    const set = (id: string, r: { upload: string; parts: number; head: string }, seq: number) => db.raw.prepare("UPDATE items SET upload=?, parts=?, head=?, seq=? WHERE space='sessions' AND key=?").run(r.upload, r.parts, r.head, seq, id)
    const r1 = row(one.id), r2 = row(two.id)
    set(one.id, r2, 900); set(two.id, r1, 901)
    assert.deepEqual(await b.ok('GET', '/sessions'), [])
    assert.match((await b.ok('GET')).sessions.error, /changed or damaged/)
    assert.equal((await b.call('GET', `/sessions/${one.id}`)).status, 409)

    // Right summary, another session's content.
    set(one.id, { ...r2, head: r1.head }, 902)
    assert.equal((await b.ok('GET', '/sessions')).length, 1)
    const bad = await b.call('GET', `/sessions/${one.id}`)
    assert.equal(bad.status, 409)
    assert.match(bad.json.error, /changed or damaged/)
    assert.equal((await b.call('POST', `/sessions/${one.id}/continue`, {})).status, 409)
    assert.equal(sessions(b.ctx).list().length, 0)
  } finally { a.cleanup(); b.cleanup() }
})

test('a paired device may not write or read sessions and backups', async () => {
  const a = computer()
  try {
    await a.connect()
    const { deviceToken } = mintTestDevice(a.ctx, 'd1', 'Phone', 'ios')
    for (const [m, p, body] of [['PUT', '', { sessions: false }], ['POST', '/connect', { url, accountId: 'acct', passphrase: PASS }], ['POST', '/disconnect', {}], ['POST', '/sync', {}], ['DELETE', '/devices/x', undefined], ['POST', '/erase', { confirm: true }], ['GET', '/sessions', undefined], ['GET', '/sessions/x', undefined], ['POST', '/sessions/x/continue', {}], ['GET', '/backups', undefined], ['POST', '/backups/x/download', {}]] as const) {
      assert.equal((await a.call(m, p, body, deviceToken)).status, 403, `${m} ${p}`)
    }
    assert.equal((await a.ok('GET')).connected, true)
  } finally { a.cleanup() }
})

test('a revoked computer is signed out; disconnect keeps the cloud copy; erase removes it', async () => {
  const a = computer(), b = computer()
  try {
    await a.connect(); await b.connect()
    const p = await project(a, 'site', 'https://github.com/me/site.git')
    await codingSession(a, p.repo.id)
    await a.sync()
    const bId = (await b.ok('GET')).device.id
    const after = await a.ok('DELETE', `/devices/${bId}`)
    assert.equal(after.devices.length, 1)
    const out = await b.ok('GET')
    assert.equal(out.connected, false)
    assert.match(out.sessions.error, /signed out of Tabs Cloud: connect again/)
    assert.equal((await b.call('POST', '/sync', {})).status, 409)

    assert.equal((await a.ok('POST', '/disconnect')).connected, false)
    assert.equal(conn(a.ctx), undefined)
    assert.equal(liveKeys('sessions').length, 1)
    calls = []
    await a.ok('GET')
    assert.equal(calls.length, 0)

    await a.connect()
    assert.equal((await a.call('POST', '/erase', {})).status, 400)
    assert.equal((await a.ok('POST', '/erase', { confirm: true })).connected, false)
    assert.equal(items('sessions').length, 0)
    assert.equal((db.raw.prepare('SELECT COUNT(*) n FROM parts').get() as { n: number }).n, 0)
  } finally { a.cleanup(); b.cleanup() }
})

test('backups: mirrored as they are, pruned only when safe, downloaded and restored', async () => {
  const a = computer(), b = computer()
  const homeA = path.join(tmp, 'homeA'), homeB = path.join(tmp, 'homeB')
  try {
    await a.connect()
    let st = await a.ok('PUT', '', { backup: true })
    assert.equal(st.backup.ready, false)
    assert.match(st.backup.error, /Turn on backups/)

    backups.home = homeA
    const set = await a.call('PUT', '', { enabled: true, mode: 'passphrase', keep: 1, passphrase: 'backup words' }, 'tok', 'backup')
    assert.equal(set.status, 200, JSON.stringify(set.json))
    const note = path.join(a.ctx.cfg.dataRoot, 'note.txt')
    fs.writeFileSync(note, 'first version pelican')
    await runBackup(a.ctx)
    st = await a.sync()
    assert.equal(st.backup.error, undefined)
    assert.equal(st.backup.ready, true)
    const { repoId, dir } = localBackups(a.ctx)
    const repo = path.join(dir, repoId!)
    const first = liveKeys('backup')
    assert.ok(first.includes(`${repoId}:repo`) && first.some((k) => k.includes(':o:')) && first.some((k) => k.includes(':s:')))
    assert.ok(!dump().includes('pelican'))

    // A new version: keep=1 drops the old snapshot here, so it goes there too.
    fs.writeFileSync(note, 'second version, longer')
    await runBackup(a.ctx)
    await a.sync()
    const second = liveKeys('backup')
    assert.equal(second.filter((k) => k.includes(':s:')).length, 1)
    assert.notDeepEqual(second, first)
    const local = () => fs.readdirSync(path.join(repo, 'objects')).flatMap((h) => fs.readdirSync(path.join(repo, 'objects', h)))
    assert.equal(second.filter((k) => k.includes(':o:')).length, local().length)

    // A damaged or empty local repo removes nothing.
    const kept = path.join(tmp, 'kept')
    fs.cpSync(repo, kept, { recursive: true })
    fs.rmSync(path.join(repo, 'objects'), { recursive: true })
    st = await a.sync()
    assert.match(st.backup.error, /incomplete/)
    assert.deepEqual(liveKeys('backup'), second)
    fs.rmSync(path.join(repo, 'snapshots'), { recursive: true })
    assert.match((await a.sync()).backup.error, /No local snapshot/)
    assert.deepEqual(liveKeys('backup'), second)
    fs.rmSync(repo, { recursive: true })
    await a.sync()
    assert.deepEqual(liveKeys('backup'), second)
    // A fresh repo under the same name never saw the old files, so it removes none of them.
    fs.writeFileSync(note, 'after the disk was lost')
    fs.mkdirSync(repo, { recursive: true })
    fs.copyFileSync(path.join(kept, 'repo.json'), path.join(repo, 'repo.json'))
    await runBackup(a.ctx)
    st = await a.sync()
    assert.equal(st.backup.error, undefined)
    for (const k of second) assert.ok(liveKeys('backup').includes(k), k)

    // The other computer brings it back.
    backups.home = homeB
    await b.connect()
    const found = await b.ok('GET', '/backups')
    assert.equal(found.length, 1)
    assert.equal(found[0].repo, repoId)
    assert.equal(found[0].mine, false)
    assert.equal(found[0].snapshots.length, 2)
    assert.ok(found[0].bytes > 0)
    const got = await b.ok('POST', `/backups/${repoId}/download`)
    assert.ok(got.files >= 3)
    assert.equal((await b.ok('POST', `/backups/${repoId}/download`)).files, 0)
    const there = path.join(localBackups(b.ctx).dir, repoId!)
    const head = JSON.parse(fs.readFileSync(path.join(there, 'repo.json'), 'utf8'))
    const key = deriveKey('backup words', head.kdf)
    assert.equal(checkOf(key), head.check)
    const snap = [...found[0].snapshots].sort((x: any, y: any) => x.at - y.at)[0].id
    const dest = path.join(tmp, 'restored')
    restore(there, key, snap, dest)
    assert.equal(fs.readFileSync(path.join(dest, 'note.txt'), 'utf8'), 'second version, longer')

    fs.writeFileSync(path.join(there, 'repo.json'), '{"other":1}')
    const clash = await b.call('POST', `/backups/${repoId}/download`, {})
    assert.equal(clash.status, 409)
    assert.equal(fs.readFileSync(path.join(there, 'repo.json'), 'utf8'), '{"other":1}')
  } finally { a.cleanup(); b.cleanup() }
})

test('backup names that could leave the folder are refused', async () => {
  const a = computer()
  try {
    await a.connect()
    const cloud = live(a.ctx)!.cloud
    const id = uid()
    await cloud.put('backup', `${id}:repo`, Buffer.from('{}'))
    await cloud.put('backup', `${id}:s:..`, Buffer.from('x'))
    const r = await a.call('POST', `/backups/${id}/download`, {})
    assert.equal(r.status, 409)
    assert.equal(fs.existsSync(path.join(localBackups(a.ctx).dir, id)), false)
    for (const name of ['%2E%2E%2Fx', 'a.b']) assert.notEqual((await a.call('POST', `/backups/${name}/download`, {})).status, 200)
  } finally { a.cleanup() }
})
