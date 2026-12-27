import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test, type TestContext } from 'node:test'
import type { Ctx } from '../../ctx.js'
import { loadConfig } from '../../config.js'
import { createCtx } from '../../ctx.js'
import { createApp } from '../../http.js'
import { redact } from '../../redact.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { snapshots } from '../backup/engine.js'
import { deps as backupDeps, localBackups } from '../backup/index.js'
import type { KeyStore } from '../backup/crypto.js'
import { putPasswords, secretsFor } from '../boathouse-browser/vault.js'
import { sealWeb, openWeb } from '../chromeimport/webshare.js'
import vault from './index.js'
import { deps, resetKeys, vaultKey } from './secure.js'
import { byName, fieldsOf, secrets, upsert } from './store.js'
import { enroll, enrolledKey } from './touchid.js'

// The vault key's way through a backup. The Keychain is always the stand-in below: no test reaches a real one.
const PW = 'hunter2-Correct-Horse'
const PASS = 'a passphrase for backups'
const auth = { authorization: 'Bearer tok', 'content-type': 'application/json' }
const nameOf = (root: string) => crypto.createHash('sha256').update(root).digest('hex').slice(0, 16)

/** `security` with its items in memory. Like the real one, `-i` exits 0 whatever happened, and adding without -U leaves an item that is there alone. */
function fakeKeychain(t: TestContext) {
  const orig = { ...deps }
  const kc = { on: true, locked: false, items: new Map<string, string>(), argv: [] as string[] }
  deps.enabled = () => kc.on
  deps.sec = (a, input) => {
    kc.argv.push(a.join(' '))
    if (a[0] === '-i') {
      const m = /^add-generic-password -s 'boathouse\.vault' -a '([0-9a-f]{16})' -w '([A-Za-z0-9+/=]+)'\n$/.exec(input ?? '')
      assert.ok(m, 'the command on stdin is one well-formed line')
      if (!kc.locked && !kc.items.has(m[1]!)) kc.items.set(m[1]!, m[2]!)
      return ''
    }
    assert.equal(a[0], 'find-generic-password')
    if (kc.locked) throw Object.assign(new Error('locked'), { status: 51 })
    const v = kc.items.get(a[a.indexOf('-a') + 1]!)
    if (!v) throw Object.assign(new Error('not found'), { status: 44 })
    return `${v}\n`
  }
  resetKeys()
  t.after(() => { Object.assign(deps, orig); resetKeys() })
  return kc
}

/** A Mac with vault entries, a Bot's saved login and its sealed cookies, and backups on; plus a second, fresh install that restores. */
function setup(t: TestContext, mode: 'passphrase' | 'keychain' = 'passphrase') {
  const kc = fakeKeychain(t)
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-carry-'))
  const keyStore = new Map<string, Buffer>()
  const keys: KeyStore = { get: async (a) => keyStore.get(a), set: async (a, k) => void keyStore.set(a, k) }
  const realBackup = { ...backupDeps }
  Object.assign(backupDeps, { keys, home: path.join(tmp, 'home'), volumes: path.join(tmp, 'Volumes'), platform: 'darwin' })
  const old = makeCtx(new FakeClaude([]))
  const extra: Ctx[] = []
  t.after(() => {
    for (const c of extra) { c.plugins.stop(); c.scheduler.stop(); c.db.close() }
    old.cleanup()
    Object.assign(backupDeps, realBackup)
    fs.rmSync(tmp, { recursive: true, force: true })
  })
  const bot = old.ctx.agents.ensureMain().id
  const api = (ctx: Ctx) => {
    const app = createApp(ctx, 'tok')
    return async (method: string, p: string, body?: object) => {
      const r = await app.request(`/api/apps/backup${p}`, { method, headers: auth, ...(body ? { body: JSON.stringify(body) } : {}) })
      return { status: r.status, json: (await r.json().catch(() => ({}))) as any }
    }
  }
  const fill = (ctx = old.ctx) => {
    upsert(ctx, { name: 'site', kind: 'login', fields: { username: 'owner', password: PW } })
    upsert(ctx, { name: 'visa', kind: 'card', fields: { number: '4111 1111 1111 1111', cvc: '123' } })
    putPasswords(ctx, bot, 'example.com', [{ origin: 'https://example.com', username: 'owner', password: PW }])
    sealWeb(ctx, bot, 'example.com', [{ host: 'example.com', name: 'sid', value: 'cookie-value-1', path: '/', secure: true, httpOnly: true, sameSite: 'Lax' }], { fileKey: true })
  }
  const backUp = async () => {
    assert.equal((await api(old.ctx)('PUT', '', { enabled: true, mode, passphrase: mode === 'passphrase' ? PASS : undefined, intervalHours: 24, keep: 14, targets: {} })).status, 200)
    const r = (await api(old.ctx)('POST', '/run', {})).json.lastRuns.local
    assert.equal(r.status, 'ok', JSON.stringify(r))
    return r as { status: string; message?: string; snapshot: string }
  }
  /** The first Mac is gone: its Keychain items and the backup key it kept go with it. */
  const newMac = () => { kc.items.clear(); keyStore.clear(); resetKeys() }
  const dest = path.join(tmp, 'restored')
  const repoId = () => localBackups(old.ctx).repoId!
  const repo = () => path.join(localBackups(old.ctx).dir, repoId())
  /** Restores through the HTTP route of `ctx` (a fresh install by default). */
  const restore = async (ctx?: Ctx, to = dest) => {
    let c = ctx
    if (!c) { const m = makeCtx(new FakeClaude([])); t.after(m.cleanup); c = m.ctx }
    const r = await api(c)('POST', '/restore', { target: 'local', repo: repoId(), snapshot: snapshots(repo())[0], dest: to, ...(mode === 'passphrase' ? { passphrase: PASS } : {}) })
    assert.equal(r.status, 200, JSON.stringify(r.json))
    return r.json as { dest: string; files: number; warnings: string[] }
  }
  /** Starts Tabs on a folder, as the owner would, with nothing remembered from this process. */
  const start = (root: string) => { resetKeys(); const c = createCtx({ claude: new FakeClaude([]), cfg: loadConfig({}, root) }); extra.push(c); return c }
  const opened = (c: Ctx) => ({
    password: fieldsOf(c, byName(c, 'site')!).password, card: fieldsOf(c, byName(c, 'visa')!).number,
    login: secretsFor(c, bot, 'https://example.com')[0]?.password, cookie: openWeb(c, bot, 'example.com')[0]?.value,
  })
  return { kc, tmp, ctx: old.ctx, root: old.root, dest, repo, api, fill, backUp, newMac, restore, start, opened }
}
const ALL = { password: PW, card: '4111 1111 1111 1111', login: PW, cookie: 'cookie-value-1' }

test('a backup restored on a new Mac opens the vault, the logins Bots hold and their cookies; the folder can be renamed', async (t) => {
  const s = setup(t)
  s.fill()
  assert.equal(enroll(s.ctx, crypto.randomBytes(32).toString('base64')), 'new')
  fs.writeFileSync(path.join(s.root, 'touchid.key'), 'sealed to the old Mac')
  const key = vaultKey(s.ctx)!.toString('base64')
  assert.equal((await s.backUp()).message, undefined)
  s.newMac()

  assert.deepEqual((await s.restore()).warnings, [])
  assert.deepEqual([...s.kc.items], [[nameOf(s.dest), key]], 'saved under the restored folder\'s name, and nothing else was made')
  const c = s.start(s.dest)
  assert.deepEqual(s.opened(c), ALL)
  // A card can only be shown or used with Touch ID, and the old Mac's device key cannot be read here.
  assert.equal(enrolledKey(c), undefined)
  assert.ok(!fs.existsSync(path.join(s.dest, 'touchid.key')))
  assert.equal(enroll(c, crypto.randomBytes(32).toString('base64')), 'new')

  const moved = path.join(s.tmp, 'my data')
  c.db.close(); fs.renameSync(s.dest, moved)
  assert.deepEqual(s.opened(s.start(moved)), ALL)
  assert.equal(s.kc.items.size, 1)
})

test('the key is nowhere in plain text: not in any write, folder, log, answer or command line', async (t) => {
  const s = setup(t)
  const written: Buffer[] = []
  for (const fn of ['writeFileSync', 'appendFileSync'] as const) {
    const real = fs[fn] as (...a: any[]) => void
    t.mock.method(fs, fn, (...a: any[]) => { written.push(Buffer.isBuffer(a[1]) ? a[1] : Buffer.from(String(a[1]))); return real(...a) })
  }
  const said: string[] = []
  for (const k of ['log', 'warn', 'error', 'info'] as const) t.mock.method(console, k, (...a: unknown[]) => void said.push(a.map(String).join(' ')))
  for (const w of ['stdout', 'stderr'] as const) { const real = process[w].write.bind(process[w]); t.mock.method(process[w], 'write', (...a: any[]) => { said.push(String(a[0])); return (real as any)(...a) }) }
  s.fill()
  const key = vaultKey(s.ctx)!
  const forms = [key, ...(['base64', 'base64url', 'hex'] as const).map((e) => Buffer.from(key.toString(e))), Buffer.from(JSON.stringify([...key]).slice(1, -1))]
  const clean = (b: Buffer | string, where: string) => { const x = Buffer.from(b as string); for (const f of forms) assert.ok(!x.includes(f), where) }
  const run = await s.backUp()
  const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]))
  s.newMac()
  const res = await s.restore()

  assert.ok(written.length > 10)
  for (const w of written) clean(w, 'a write')
  const files = [s.root, s.repo(), s.dest].flatMap(walk)
  assert.ok(files.some((f) => f.endsWith('server.db')) && files.some((f) => f.includes('objects')))
  for (const f of files) clean(fs.readFileSync(f), f)
  assert.ok(!fs.readdirSync(s.dest).some((f) => /sealed|-wal|-shm/.test(f)), 'the sealed object stays in the backup')
  clean(said.join('\n'), 'the log')
  clean(JSON.stringify([run, res]), 'an answer')
  clean(s.kc.argv.join('\n'), 'a command line')
  assert.equal(redact(`oops ${key.toString('base64')}`), 'oops [secret hidden]')
})

test('a backup from before it held the key: a new Mac is told, and the same Mac opens it with its own key', async (t) => {
  const s = setup(t)
  s.fill()
  const hook = vault.backupSecrets
  delete vault.backupSecrets // as the older version ran
  try { await s.backUp() } finally { vault.backupSecrets = hook }

  // the same Mac first: its Keychain still has the key
  assert.deepEqual((await s.restore(s.ctx, path.join(s.tmp, 'here'))).warnings, [])
  assert.deepEqual(s.opened(s.start(path.join(s.tmp, 'here'))), ALL)

  s.newMac()
  const { warnings } = await s.restore()
  assert.equal(warnings.length, 1)
  assert.match(warnings[0]!, /can't be opened in the restored folder: this backup does not hold their key/)
  assert.equal(s.kc.items.size, 0, 'no key is made up for it')
  assert.ok(byName(s.start(s.dest), 'site'), 'everything else is there')
})

test('a computer with no Keychain says so, and a vault that never used one needs nothing', async (t) => {
  const s = setup(t)
  s.fill()
  await s.backUp()
  s.newMac(); s.kc.on = false
  const { warnings } = await s.restore()
  assert.equal(warnings.length, 1)
  assert.match(warnings[0]!, /this computer has none\. Restore on a Mac/)
  assert.equal(s.kc.items.size, 0)

  const b = setup(t) // a Linux server: its entries are sealed with the key in the data folder
  b.kc.on = false
  b.fill()
  assert.equal((await b.backUp()).message, undefined)
  assert.deepEqual((await b.restore()).warnings, [])
  assert.deepEqual(b.opened(b.start(b.dest)), ALL)
})

test('a different key already kept for that folder is never replaced; the restored one gets a name of its own', async (t) => {
  const s = setup(t)
  s.fill()
  await s.backUp()
  s.newMac()
  const other = crypto.randomBytes(32).toString('base64')
  s.kc.items.set(nameOf(s.dest), other)
  assert.deepEqual((await s.restore()).warnings, [])
  assert.equal(s.kc.items.get(nameOf(s.dest)), other)
  assert.equal(s.kc.items.size, 2)
  assert.deepEqual(s.opened(s.start(s.dest)), ALL)
})

test('a locked Keychain never fails the backup or the restore, and both say what it costs', async (t) => {
  const s = setup(t)
  s.fill()
  s.kc.locked = true; resetKeys()
  const run = await s.backUp()
  assert.match(run.message!, /could not be read from the Keychain, so this backup cannot open/)
  s.kc.locked = false
  await s.backUp()
  s.newMac(); s.kc.locked = true
  const { warnings, files } = await s.restore()
  assert.ok(files > 1)
  assert.equal(warnings.length, 1)
  assert.match(warnings[0]!, /the Keychain did not take their key\. Unlock the Keychain/)
  assert.equal(s.kc.items.size, 0)
})

test('a backup of a Mac whose vault was never used makes no key and says nothing', async (t) => {
  const s = setup(t, 'keychain')
  assert.equal((await s.backUp()).message, undefined)
  assert.equal(s.kc.items.size, 0)
  assert.deepEqual((await s.restore(s.ctx)).warnings, [])
  assert.equal(s.kc.items.size, 0)
  assert.equal(secrets(s.ctx).list().length, 0)
})

test('entries saved with another key are named as such; the rest open', async (t) => {
  const s = setup(t)
  s.fill()
  secrets(s.ctx).put({ ...byName(s.ctx, 'site')!, id: 'stray', name: 'stray', sealed: `k1:${crypto.randomBytes(60).toString('base64')}` })
  assert.match((await s.backUp()).message!, /^Some of the vault's saved passwords, cards and keys can't be opened with this computer's vault key/)
  s.newMac()
  const { warnings } = await s.restore()
  assert.equal(warnings.length, 1)
  assert.match(warnings[0]!, /^Some of the vault's saved passwords, cards and keys can't be opened/)
  assert.deepEqual(s.opened(s.start(s.dest)), ALL)
})

test('a key that opens nothing is called out by the backup itself, while the right one is still on this Mac', async (t) => {
  const s = setup(t)
  s.fill()
  const name = nameOf(s.root), right = s.kc.items.get(name)!
  // The folder was renamed: its new path names an item that is not there.
  s.kc.items.delete(name); resetKeys()
  const none = /^The vault's saved passwords, cards and keys can't be opened on this computer, so this backup can't open them either: the Keychain has no key that fits them\. If the data folder was renamed/
  assert.match((await s.backUp()).message!, none)
  assert.equal(s.kc.items.size, 0, 'a backup never makes a key')
  // Using the vault there made a new key, which opens none of the old entries.
  s.kc.items.set(name, crypto.randomBytes(32).toString('base64')); resetKeys()
  assert.match((await s.backUp()).message!, none)
  // Moved back: the right key is found again and the next backup is whole.
  s.kc.items.set(name, right); resetKeys()
  assert.equal((await s.backUp()).message, undefined)
  // A Mac's folder on a computer with no Keychain.
  s.kc.on = false; resetKeys()
  assert.match((await s.backUp()).message!, /their key is in a Mac's Keychain\. Make the backup on that Mac\.$/)
})
