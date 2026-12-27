import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test, type TestContext } from 'node:test'
import type { ChromeGrant } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { loadConfig } from '../../config.js'
import { createCtx } from '../../ctx.js'
import { createApp } from '../../http.js'
import { redact } from '../../redact.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { backup, listFiles, snapshots } from '../backup/engine.js'
import { deps as backupDeps, localBackups } from '../backup/index.js'
import type { KeyStore } from '../backup/crypto.js'
import { copiedLogins, signOutEverywhere } from '../boathouse-browser/copy.js'
import { putPasswords, secretsFor } from '../boathouse-browser/vault.js'
import { encrypt } from '../chromeimport/sealed.js'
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
  const fillVault = (ctx = old.ctx) => {
    upsert(ctx, { name: 'site', kind: 'login', fields: { username: 'owner', password: PW } }, byName(ctx, 'site'))
    upsert(ctx, { name: 'visa', kind: 'card', fields: { number: '4111 1111 1111 1111', cvc: '123' } }, byName(ctx, 'visa'))
  }
  const shareWeb = (ctx = old.ctx) => sealWeb(ctx, bot, 'example.com', [{ host: 'example.com', name: 'sid', value: 'cookie-value-1', path: '/', secure: true, httpOnly: true, sameSite: 'Lax' }], { fileKey: true })
  const fillBot = (ctx = old.ctx) => {
    putPasswords(ctx, bot, 'example.com', [{ origin: 'https://example.com', username: 'owner', password: PW }])
    shareWeb(ctx)
    ctx.store<ChromeGrant>('chromeimport_grants').put({ id: 'g1', agentId: bot, site: 'example.com', importedAt: Date.now(), cookieCount: 1, status: 'active', machine: 'a Browser tab', expiresAt: Date.now() + 9e8, source: 'web-tab' })
  }
  const fill = (ctx = old.ctx) => { fillVault(ctx); fillBot(ctx) }
  /** The key to the copy of a Bot's logins on its computer. Only a Mac with its key writes one again. */
  const boxKey = (ctx = old.ctx, id = bot) => ctx.store<{ id: string; agentId: string; k: string; at: number }>('chromeimport_keys').put({ id, agentId: id, k: encrypt(ctx, []).k, at: Date.now() })
  /** The folder gets another path: its key is still in the Keychain, under the name of the old one. */
  const rename = () => { const right = kc.items.get(nameOf(old.root))!; kc.items.delete(nameOf(old.root)); kc.items.set(nameOf('/the/old/path'), right); resetKeys(); return right }
  const backUp = async () => {
    assert.equal((await api(old.ctx)('PUT', '', { enabled: true, mode, passphrase: mode === 'passphrase' ? PASS : undefined, intervalHours: 24, keep: 14, targets: {} })).status, 200)
    const r = (await api(old.ctx)('POST', '/run', {})).json.lastRuns.local
    assert.equal(r.status, 'ok', JSON.stringify(r))
    return r as { status: string; message?: string; snapshot: string }
  }
  /** A snapshot of a damaged database, as versions before the check of the copy made them. A run refuses now, but those are still there to restore. Returns what that run said. */
  const backUpDamaged = async (table: string) => {
    await backUp()
    damage(old.ctx, old.root, table)
    const now = (await api(old.ctx)('POST', '/run', {})).json.lastRuns.local
    assert.deepEqual([now.status, now.message, now.snapshot], ['error', 'The database may be damaged, so nothing was backed up. Earlier backups are kept.', undefined])
    const lines: string[] = [], db = path.join(tmp, 'damaged.db')
    const values = await vault.backupSecrets!(old.ctx, (l) => void lines.push(l))
    await old.ctx.db.backup(db)
    const { snapshot } = await backup(repo(), keyStore.get(`${repoId()}.passphrase`)!, old.root, db, listFiles(old.root, []), values && { [vault.id]: values })
    assert.equal(snapshots(repo())[0], snapshot)
    return lines.join(' ')
  }
  /** The first Mac is gone: its Keychain items and the backup key it kept go with it. */
  const newMac = () => { kc.items.clear(); keyStore.clear(); resetKeys() }
  const dest = path.join(tmp, 'restored')
  const repoId = () => localBackups(old.ctx).repoId!
  const repo = () => path.join(localBackups(old.ctx).dir, repoId())
  const fresh = () => { const m = makeCtx(new FakeClaude([])); t.after(m.cleanup); return m }
  /** Restores through the HTTP route of `ctx` (a fresh install by default). */
  const restore = async (ctx: Ctx = fresh().ctx, to = dest) => {
    const r = await api(ctx)('POST', '/restore', { target: 'local', repo: repoId(), snapshot: snapshots(repo())[0], dest: to, ...(mode === 'passphrase' ? { passphrase: PASS } : {}) })
    assert.equal(r.status, 200, JSON.stringify(r.json))
    return r.json as { dest: string; files: number; warnings: string[] }
  }
  /** Starts Tabs on a folder, as the owner would, with nothing remembered from this process. */
  const start = (root: string) => { resetKeys(); const c = createCtx({ claude: new FakeClaude([]), cfg: loadConfig({}, root) }); extra.push(c); return c }
  const opened = (c: Ctx) => ({
    password: fieldsOf(c, byName(c, 'site')!).password, card: fieldsOf(c, byName(c, 'visa')!).number,
    login: secretsFor(c, bot, 'https://example.com')[0]?.password, cookie: openWeb(c, bot, 'example.com')[0]?.value,
  })
  return { kc, tmp, ctx: old.ctx, root: old.root, bot, dest, repo, api, fresh, fill, fillVault, fillBot, shareWeb, boxKey, rename, backUp, backUpDamaged, newMac, restore, start, opened }
}
// What a backup says. The vault's lines start with "The" (no entry opens) or "Some of the".
const NO_KEY = "can't be opened on this computer, so this backup can't open them either: the Keychain has no key that fits them."
const MAC = `saved passwords, cards and keys ${NO_KEY} If the data folder was renamed or moved, move it back, then back up again. If not, enter them again in the vault.`
// With values that the key does open, moving the folder back costs those: said, and after the way that costs nothing.
const TRADE = 'If the data folder was renamed or moved, moving it back opens them too, but what was saved since then stops opening.'
const MAC_SOME = `saved passwords, cards and keys ${NO_KEY} To fix it, enter them again in the vault. ${TRADE}`
const LINUX = "saved passwords, cards and keys can't be opened on this computer, so this backup can't open them either: their key is in a Mac's Keychain. To fix it, enter them again in the vault, or make the backup on that Mac."
const BOTS = "Some logins saved for Bots (Tabby) can't be opened on this computer, so this backup can't open them either: "
const AGAIN = "sign those Bots out of the sites in Settings > Browser or in the Bot's Details, then give them the logins again."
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
  assert.equal((await s.backUp()).message, `Some of the vault's ${MAC_SOME}`)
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
  assert.equal((await s.backUp()).message, `The vault's ${MAC}`)
  assert.equal(s.kc.items.size, 0, 'a backup never makes a key')
  // Using the vault there made a new key, which opens none of the old entries.
  s.kc.items.set(name, crypto.randomBytes(32).toString('base64')); resetKeys()
  assert.equal((await s.backUp()).message, `The vault's ${MAC}`)
  assert.equal(await vault.backupSecrets!(s.ctx, () => {}), undefined, 'a wrong key is not put in the backup')
  // Moved back: the right key is found again and the next backup is whole.
  s.kc.items.set(name, right); resetKeys()
  assert.equal((await s.backUp()).message, undefined)
  assert.deepEqual(await vault.backupSecrets!(s.ctx, () => {}), { key: right })
  // A Mac's folder on a computer with no Keychain.
  s.kc.on = false; resetKeys()
  assert.equal((await s.backUp()).message, `The vault's ${LINUX}`)
})

test('after a rename, one value saved with the new key does not hide that the folder should go back', async (t) => {
  const s = setup(t)
  s.fill()
  const right = s.rename()
  s.shareWeb() // a Bot's shared login, saved again with no use of the vault: this makes the new key
  assert.notEqual(vaultKey(s.ctx)!.toString('base64'), right)
  assert.equal((await s.backUp()).message, `The vault's ${MAC}`)
  // The same with one vault entry saved since.
  upsert(s.ctx, { name: 'new', kind: 'password', value: 'saved after the rename' })
  assert.equal((await s.backUp()).message, `Some of the vault's ${MAC_SOME}`)
})

test('entries saved before and after a rename: moving the folder back is said to close the newer ones, and there is a way out on both sides', async (t) => {
  const s = setup(t)
  s.fillVault()
  const right = s.rename()
  for (let i = 0; i < 6; i++) upsert(s.ctx, { name: `new${i}`, kind: 'password', value: `saved after the rename ${i}` })
  assert.equal((await s.backUp()).message, `Some of the vault's ${MAC_SOME}`)
  // Moved back all the same: now the six are closed, and the first thing said is still what opens everything.
  const since = s.kc.items.get(nameOf(s.root))!
  s.kc.items.set(nameOf(s.root), right); resetKeys()
  assert.equal((await s.backUp()).message, `Some of the vault's ${MAC_SOME}`)
  s.kc.items.set(nameOf(s.root), since); resetKeys()
  s.fillVault()
  assert.equal((await s.backUp()).message, undefined)
})

test('a restore uses the key that opens more of the vault, whether it came with the backup or is this computer\'s own', async (t) => {
  const s = setup(t)
  s.fill()
  const right = s.rename()
  s.shareWeb() // makes a new key, which opens this one value and goes into the backup
  const since = vaultKey(s.ctx)!.toString('base64')
  await s.backUp()
  assert.deepEqual(await vault.backupSecrets!(s.ctx, () => {}), { key: since })
  const LEFT = ["Some logins saved for Bots (Tabby) can't be opened in the restored folder: they were saved with another key. Add those again there."]

  // A new Tabs at the old path finds the right key there.
  const again = s.fresh()
  s.kc.items.set(nameOf(again.root), right)
  assert.deepEqual((await s.restore(again.ctx)).warnings, LEFT)
  assert.deepEqual(s.opened(s.start(s.dest)), { ...ALL, cookie: undefined })
  // So does the same Tabs once its folder is moved back.
  s.kc.items.set(nameOf(s.root), right); resetKeys()
  const here = path.join(s.tmp, 'here')
  assert.deepEqual((await s.restore(s.ctx, here)).warnings, LEFT)
  assert.deepEqual(s.opened(s.start(here)), { ...ALL, cookie: undefined })
  assert.equal(s.kc.items.get(nameOf(s.root)), right, "this computer's own key is only read")

  // The other way round: as many entries open with the backup's key, and one Bot login more.
  s.kc.items.set(nameOf(s.root), since); resetKeys()
  s.ctx.db.prepare("DELETE FROM boathouse_browser_vault").run()
  for (const name of ['new1', 'new2']) upsert(s.ctx, { name, kind: 'password', value: 'saved after the rename' })
  await s.backUp()
  s.kc.items.set(nameOf(again.root), right); resetKeys()
  const there = path.join(s.tmp, 'there')
  assert.match((await s.restore(again.ctx, there)).warnings.join(), /^Some of the vault's .* they were saved with another key/)
  assert.equal(s.kc.items.get(nameOf(there)), since)
})

test("on restore the vault's entries count before Bots' logins, however many of those the other key opens", async (t) => {
  const s = setup(t)
  s.fillVault()
  const right = s.rename()
  s.fillBot(); s.boxKey() // three values with the new key against two entries with the right one
  await s.backUp()
  const again = s.fresh()
  s.kc.items.set(nameOf(again.root), right)
  assert.deepEqual((await s.restore(again.ctx)).warnings, ["Some logins saved for Bots (Tabby) can't be opened in the restored folder: they were saved with another key. Add those again there."])
  const c = s.start(s.dest)
  assert.deepEqual([fieldsOf(c, byName(c, 'site')!).password, fieldsOf(c, byName(c, 'visa')!).number], [PW, ALL.card])
})

test("Revoke in a Bot's Details also clears the line: a copied login's saved password goes with it", async (t) => {
  const s = setup(t)
  s.fill()
  s.rename()
  s.fillVault()
  assert.match((await s.backUp()).message!, /^Some logins saved for Bots \(Tabby\)/)
  const app = createApp(s.ctx, 'tok')
  assert.equal((await app.request(`/api/boathouse-browser/${s.bot}/logins/example.com`, { method: 'DELETE', headers: auth })).status, 200)
  assert.equal((await s.backUp()).message, undefined)
})

test("Bots' logins alone are enough to look for this computer's own key on restore", async (t) => {
  const s = setup(t)
  s.fillBot()
  const hook = vault.backupSecrets
  delete vault.backupSecrets // a backup from before it held the key
  try { await s.backUp() } finally { vault.backupSecrets = hook }
  assert.deepEqual((await s.restore(s.ctx)).warnings, [])
  const c = s.start(s.dest)
  assert.equal(secretsFor(c, s.bot, 'https://example.com')[0]?.password, PW)
  assert.equal(openWeb(c, s.bot, 'example.com')[0]?.value, 'cookie-value-1')
})

test("a Mac's folder on Linux: entries that open there are not called lost, and Bots' logins are named as what they are", async (t) => {
  const s = setup(t)
  s.fill(); s.boxKey()
  s.kc.on = false; resetKeys()
  assert.equal((await s.backUp()).message, `The vault's ${LINUX}`)
  upsert(s.ctx, { name: 'new', kind: 'password', value: 'saved on Linux' })
  assert.equal((await s.backUp()).message, `Some of the vault's ${LINUX}`)
  // Everything entered again. Only the key to the copy on the Bot's computer is left: without a Keychain nothing writes that one again.
  s.fill()
  assert.deepEqual(s.opened(s.ctx), ALL)
  const left = `${BOTS}their key is in a Mac's Keychain. To fix it, ${AGAIN}`
  assert.equal((await s.backUp()).message, left)
  const { warnings } = await s.restore()
  assert.equal(warnings.length, 1)
  assert.match(warnings[0]!, /^Some logins saved for Bots \(Tabby\) can't be opened in the restored folder: /)
  // The advice works: signed out and given the logins again, there is nothing left to say.
  await signOutEverywhere(s.ctx)
  s.fillBot()
  assert.equal((await s.backUp()).message, undefined)
  assert.deepEqual(s.opened(s.ctx), ALL)
})

test("a Mac after a rename: with the vault filled again, only Bots' old logins are named, and moving the folder back is not advised", async (t) => {
  const s = setup(t)
  s.fill(); s.boxKey()
  s.rename()
  s.fillVault()
  assert.equal((await s.backUp()).message, `${BOTS}the Keychain has no key that fits them. To fix it, ${AGAIN}`)
  await signOutEverywhere(s.ctx)
  s.fillBot()
  assert.equal((await s.backUp()).message, undefined)
  // Bots' logins alone, and none opens: there the move back does help.
  const b = setup(t)
  b.fillBot()
  b.rename()
  assert.equal((await b.backUp()).message, `${BOTS}the Keychain has no key that fits them. If the data folder was renamed or moved, move it back, then back up again. If not, ${AGAIN}`)
  // One of them saved again by itself, as a Bot's browser does when it stops: the move back is still named, with what it costs.
  b.boxKey()
  assert.equal((await b.backUp()).message, `${BOTS}the Keychain has no key that fits them. To fix it, ${AGAIN} ${TRADE}`)
})

test("the line about Bots' logins names the Bots, and signing out clears it for an archived one and for a login that is gone from its browser", async (t) => {
  const s = setup(t)
  const [ada, bo] = ['Ada', 'Bo'].map((name) => s.ctx.agents.create({ name }).id) as [string, string]
  putPasswords(s.ctx, ada, 'example.com', [{ origin: 'https://example.com', username: 'owner', password: PW }]) // a password never expires
  s.boxKey(s.ctx, bo)
  s.ctx.store<ChromeGrant>('chromeimport_grants').put({ id: 'g2', agentId: bo, site: 'example.org', importedAt: Date.now(), cookieCount: 1, status: 'missing', machine: 'your Mac', expiresAt: Date.now() + 9e8, source: 'chrome' })
  s.ctx.agents.update(ada, { archived: true })
  s.kc.on = false; resetKeys()
  assert.match((await s.backUp()).message!, /^Some logins saved for Bots \((Ada, Bo|Bo, Ada)\) can't be opened on this computer/)
  assert.deepEqual((await copiedLogins(s.ctx)).map((l) => [l.agentName, l.site, l.passwords]), [['Ada', 'example.com', 1]])
  assert.deepEqual(await signOutEverywhere(s.ctx), { bots: 2, sites: 2 })
  assert.equal((await s.backUp()).message, undefined)
})

/** Overwrites the page `table` starts on, as a bad disk would. */
function damage(ctx: Ctx, root: string, table: string): void {
  const size = ctx.db.pragma('page_size', { simple: true }) as number
  const page = ctx.db.prepare('SELECT rootpage FROM sqlite_master WHERE name = ?').pluck().get(table) as number
  ctx.db.pragma('wal_checkpoint(TRUNCATE)')
  const fd = fs.openSync(path.join(root, 'server.db'), 'r+')
  try { fs.writeSync(fd, Buffer.alloc(size, 0xff), 0, size, (page - 1) * size) } finally { fs.closeSync(fd) }
  ctx.db.pragma('shrink_memory') // or the old page is still read from memory
  assert.throws(() => ctx.db.prepare(`SELECT data FROM ${table}`).all(), /malformed/)
}
const PART = /^Part of the saved data could not be read, so some passwords, cards and keys may not open from this backup\./

test('a table that cannot be read leaves neither the backup nor the restored folder without the vault key', async (t) => {
  const s = setup(t)
  s.fill()
  assert.match(await s.backUpDamaged('canvas_versions'), PART) // nothing to do with the vault
  s.newMac()
  const { warnings } = await s.restore()
  assert.equal(warnings.length, 1)
  assert.match(warnings[0]!, /^Part of the restored data could not be read/)
  assert.deepEqual(s.opened(s.start(s.dest)), ALL)
})

test('a Touch ID table that cannot be read does not keep the vault key out of the restored folder', async (t) => {
  const s = setup(t)
  s.fill()
  assert.equal(enroll(s.ctx, crypto.randomBytes(32).toString('base64')), 'new')
  assert.match(await s.backUpDamaged('vault_meta'), PART)
  s.newMac()
  const { warnings } = await s.restore()
  assert.equal(warnings.length, 1)
  assert.match(warnings[0]!, /^Part of the restored data could not be read/)
  assert.equal(s.kc.items.size, 1)
  assert.ok(!fs.readdirSync(s.dest).some((f) => /-wal|-shm/.test(f)))
  assert.deepEqual(s.opened(s.start(s.dest)), ALL)
})

test('with the vault itself unreadable the key is kept, whatever else it fails to open', async (t) => {
  const s = setup(t)
  s.fill()
  s.ctx.store<{ id: string; sealed: string }>('boathouse_browser_vault').put({ id: 'stray', sealed: `k1:${crypto.randomBytes(60).toString('base64')}` })
  s.ctx.db.prepare("DELETE FROM chromeimport_websealed").run()
  s.ctx.db.prepare("DELETE FROM boathouse_browser_vault WHERE id <> 'stray'").run()
  const key = vaultKey(s.ctx)!.toString('base64')
  damage(s.ctx, s.root, 'vault_secrets')
  const lines: string[] = []
  assert.deepEqual(await vault.backupSecrets!(s.ctx, (l) => void lines.push(l)), { key })
  assert.equal(lines.length, 2)
  assert.match(lines[0]!, /^Some logins saved for Bots/)
  assert.match(lines[1]!, PART)
})

test('a wrong key that went along because the check was cut short does not stop this Mac from using its own', async (t) => {
  const s = setup(t)
  s.fill()
  const right = s.rename()
  assert.notEqual(vaultKey(s.ctx)!.toString('base64'), right)
  await s.backUpDamaged('canvas_versions')
  s.kc.items.set(nameOf(s.root), right); resetKeys() // moved back
  const { warnings } = await s.restore(s.ctx)
  assert.equal(warnings.length, 1)
  assert.match(warnings[0]!, /^Part of the restored data could not be read/)
  assert.deepEqual(s.opened(s.start(s.dest)), ALL)
})
