import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import type { Ctx } from '../../ctx.js'
import { createApp } from '../../http.js'
import { initLog } from '../../log.js'
import { redactSecrets } from '../../redact.js'
import { FakeBox, FakeClaude, makeCtx } from '../../testutil.js'
import { refuseSecret } from '../memory/secret.js'
import { importCsv, MAX_FILE, previewCsv, type CsvPreview } from './importcsv.js'
import vault from './index.js'
import { byName, fieldsOf, MAX_SECRETS, secrets, upsert } from './store.js'
import { vaultToolDefs } from './tools.js'

// Every value here is made up.
const PW = 'tr0ub4dor,&"3" x'
const NL = 'line one\nline "two", é漢字'
const q = (s: string) => `"${s.replaceAll('"', '""')}"`
const auth = { authorization: 'Bearer tok' }

function setup() {
  const m = makeCtx(new FakeClaude([]), new FakeBox())
  const main = m.ctx.agents.ensureMain()
  m.ctx.agents.update(main.id, { plugins: [...(main.plugins ?? []), 'vault'] })
  void vault.migrate!(m.ctx)
  const app = createApp(m.ctx, 'tok')
  const send = (url: string, body: BodyInit) => app.request(url, { method: 'POST', headers: { ...auth, 'content-type': 'text/csv' }, body })
  const preview = async (body: BodyInit) => (await (await send('/api/vault/import/preview', body)).json()) as CsvPreview & { error?: string }
  const add = async (body: BodyInit, pick: number[]) => (await (await send(`/api/vault/import?pick=${pick.join(',')}`, body)).json()) as { added?: number; error?: string }
  const all = async (body: string) => add(body, (await preview(body)).logins.map((l) => l.i))
  return { ...m, main, app, send, preview, add, all }
}
const fields = (ctx: Ctx, name: string) => fieldsOf(ctx, byName(ctx, name)!)

/** The header each manager writes, and one login in it. All use CRLF or LF, quote as needed, and are UTF-8. */
const EXPORTS: Record<string, { head: string; row: (user: string, pw: string) => string; other: string }> = {
  Chrome: { head: 'name,url,username,password,note', row: (u, p) => `github.com,https://github.com/session,${u},${q(p)},`, other: 'com.example.app,android://abc==@com.example.app/,me,app-pass-1,' },
  '1Password': { head: 'Title,Url,Username,Password,OTPAuth,Favorite,Archived,Tags,Notes', row: (u, p) => `GitHub,https://github.com/session,${u},${q(p)},otpauth://totp/x?secret=AAAA,false,false,,${q('recovery: 1111\n2222')}`, other: 'Wi-Fi,,,wifi-pass-1,,false,false,,' },
  Bitwarden: { head: 'folder,favorite,type,name,notes,fields,reprompt,login_uri,login_username,login_password,login_totp', row: (u, p) => `Work,1,login,GitHub,${q('a, b')},,0,"https://github.com/login,https://gist.github.com",${u},${q(p)},`, other: ',,note,My note,"secret text",,0,,,,' },
  LastPass: { head: 'url,username,password,totp,extra,name,grouping,fav', row: (u, p) => `https://github.com/login,${u},${q(p)},,,GitHub,Dev,0`, other: 'http://sn,,,,"NoteType:Server",Server note,,0' },
  'iCloud Keychain': { head: 'Title,URL,Username,Password,Notes,OTPAuth', row: (u, p) => `github.com (${u}),https://github.com/,${u},${q(p)},,`, other: 'Passkey only,https://example.org/,me,,,' },
}

for (const [who, x] of Object.entries(EXPORTS)) {
  test(`${who}: a login with commas, quotes, a newline and non-ASCII text in its password comes over exactly; the rest is skipped`, async () => {
    const s = setup()
    try {
      const csv = [x.head, x.row('sam@example.com', PW), x.row('second@example.com', NL), x.other, ''].join('\r\n')
      const p = await s.preview(csv)
      assert.deepEqual([p.logins.length, p.duplicates, p.changed, p.skipped, p.room, p.guessed], [2, 0, [], 1, MAX_SECRETS, undefined])
      assert.deepEqual(p.logins.map((l) => [l.site, l.hint]), [['github.com', 's•••'], ['github.com', 's•••']])
      const base = who === 'Chrome' || who === 'iCloud Keychain' ? 'github-com' : 'github'
      assert.deepEqual(p.logins.map((l) => l.name), [base, `${base}-2`], 'the title, without the username iCloud puts in it')
      assert.deepEqual(await s.all(csv), { added: 2 })
      assert.deepEqual(fields(s.ctx, base), { username: 'sam@example.com', password: PW })
      assert.equal(fields(s.ctx, `${base}-2`).password, NL)
      const row = byName(s.ctx, base)!
      assert.deepEqual(row.sites, who === 'Bitwarden' ? ['github.com', 'www.github.com', 'gist.github.com'] : ['github.com', 'www.github.com'])
      assert.deepEqual([row.kind, row.tools, row.agents, row.useWithoutAsking, row.touchid, row.note], ['login', ['vault_fill'], [], false, false, ''], 'asks each time; notes and codes are not imported')
    } finally { s.cleanup() }
  })
}

test('encodings: UTF-8 with a BOM, UTF-16 both ways, and Windows-1252 (flagged as a guess); semicolons and tabs', async () => {
  const s = setup()
  try {
    const csv = 'name,url,username,password\nCafé,https://example.com,sam,pässwörd€1\n'
    const le = Buffer.from(`\ufeff${csv}`, 'utf16le')
    const west = Buffer.from(csv.replace('€', '\x80'), 'latin1')
    for (const [what, bytes, guessed] of [['utf-8', Buffer.from(csv), undefined], ['bom', Buffer.from(`\ufeff${csv}`), undefined], ['utf-16le', le, undefined], ['utf-16be', Buffer.from(le).swap16(), undefined], ['1252', west, true], [';', Buffer.from(csv.replaceAll(',', ';')), undefined], ['tab', Buffer.from(csv.replaceAll(',', '\t')), undefined]] as const) {
      const p = await previewCsv(s.ctx, bytes)
      assert.equal(p.guessed, guessed, what)
      assert.deepEqual(p.logins.map((l) => [l.name, l.site]), [['cafe', 'example.com']], what)
      await importCsv(s.ctx, bytes, new Set([0]))
      assert.equal(fields(s.ctx, 'cafe').password, 'pässwörd€1', what)
      secrets(s.ctx).del(byName(s.ctx, 'cafe')!.id)
    }
  } finally { s.cleanup() }
})

test('duplicates: repeats in the file and logins already saved are left out; a changed password is reported, not overwritten', async () => {
  const s = setup()
  try {
    upsert(s.ctx, { name: 'gh', kind: 'login', fields: { username: 'Sam@example.com', password: 'old-pass-11', url: 'https://github.com/login' } })
    upsert(s.ctx, { name: 'shop', kind: 'login', fields: { username: 'sam', password: 'shop-pass-1' }, sites: ['*.shop.example'] })
    const csv = `name,url,username,password
GitHub,https://www.github.com/x,sam@example.com,new-pass-22
Shop,https://login.shop.example,sam,shop-pass-1
Forum,https://forum.example,sam,forum-pass-1
Forum again,http://www.forum.example/login,SAM,forum-pass-1
Forum old,https://forum.example,sam,forum-pass-0
Other user,https://github.com,alex,alex-pass-1
`
    const p = await s.preview(csv)
    assert.deepEqual(p.logins.map((l) => l.name), ['forum', 'forum-old', 'other-user'])
    assert.deepEqual([p.duplicates, p.changed, p.skipped, p.room], [2, ['gh'], 0, MAX_SECRETS - 2])
    assert.deepEqual(await s.add(csv, [2]), { added: 1 })
    assert.equal(fields(s.ctx, 'gh').password, 'old-pass-11')
    assert.deepEqual((await s.preview(csv)).logins.map((l) => l.name), ['other-user'], 'forum is saved now, so its other password is a change')
    assert.match((await s.add(csv, [2])).error!, /already saved/, 'the same import twice adds nothing')
    assert.match((await s.add(csv, [])).error!, /none were picked/)
  } finally { s.cleanup() }
})

test('names: never the password, unique, and the site when the title has nothing usable', async () => {
  const s = setup()
  try {
    const csv = 'name,url,username,password\nBank hunter2hunter2,https://bank.example,sam,hunter2hunter2\n日本,https://jp.example,,longpass-1\nGitHub,https://github.com,github,longpass-2\n,app.example/login,sam,longpass-3\n'
    assert.deepEqual((await s.preview(csv)).logins.map((l) => l.name), ['bank-example', 'jp-example', 'github', 'app-example'])
  } finally { s.cleanup() }
})

test('a full vault: the preview says how much room there is and an import past it saves nothing', async () => {
  const s = setup()
  try {
    for (let i = 0; i < MAX_SECRETS - 1; i++) upsert(s.ctx, { name: `n${i}`, value: 'x' })
    const csv = 'url,username,password\nhttps://a.example,a,longpass-1\nhttps://b.example,b,longpass-2\n'
    assert.equal((await s.preview(csv)).room, 1)
    assert.match((await s.add(csv, [0, 1])).error!, /room for 1 more/)
    assert.equal(secrets(s.ctx).list().length, MAX_SECRETS - 1)
    assert.deepEqual(await s.add(csv, [1]), { added: 1 })
  } finally { s.cleanup() }
})

test('files that are not a usable export: a fixed sentence, with nothing of the file in it', async () => {
  const s = setup()
  try {
    for (const [body, want] of [
      ['', /does not look like a password export/], ['hunter2hunter2,also-hunter2\n1,2', /does not look like/], ['{"items":[{"password":"hunter2hunter2"}]}', /does not look like/], ['name,password\nx,hunter2hunter2', /does not look like/],
      ['url,username,password\nhttps://a.example,sam,"hunter2hunter2\nhttps://b.example,sam,other-pass', /never closed/],
      [`url,password\n${'https://a.example,hunter2hunter2\n'.repeat(5001)}`, /more than 5000 rows/],
    ] as const) {
      const r = await s.send('/api/vault/import/preview', body)
      assert.equal(r.status, 400)
      const t = await r.text()
      assert.match(t, want)
      assert.ok(!t.includes('hunter2'))
    }
    assert.equal((await s.send('/api/vault/import/preview', new Uint8Array(MAX_FILE + 1))).status, 413)
    const shifted = await s.preview('url,username,password\nhttps://a.example,sam,one,two\nhttps://b.example,sam,ok-pass-11,\n')
    assert.deepEqual([shifted.logins.map((l) => l.site), shifted.skipped], [['b.example'], 1], 'an unquoted comma moved the cells along: not trusted')
    const none = await s.preview('url,username,password\n\n')
    assert.deepEqual([none.logins, none.skipped, none.duplicates], [[], 0, 0])
  } finally { s.cleanup() }
})

test('passwords stay out of answers, logs, audit, disk and what a Bot can read; a username is not hidden from chats', async () => {
  const s = setup()
  const real = { log: console.log, err: console.error, warn: console.warn }
  let out = ''
  console.log = console.error = console.warn = (...a: unknown[]) => void (out += a.join(' ') + '\n')
  const tmpBefore = new Set(fs.readdirSync(os.tmpdir()))
  try {
    initLog(s.root)
    const pw = 'canary-Pass-9f8e7d'
    const csv = `Title,URL,Username,Password,Notes\nMail,https://mail.example,sam@example.com,${pw},note-canary-77\nWord,https://word.example,sam@example.com,sunshine,\n`
    const p = await (await s.send('/api/vault/import/preview', csv)).text()
    assert.deepEqual((JSON.parse(p) as CsvPreview).logins.map((l) => l.common), [undefined, true], 'a plain word is flagged: saved, it would be hidden wherever it appears')
    const bad = await (await s.send('/api/vault/import/preview', `${csv}"${pw}`)).text()
    const done = await (await s.send('/api/vault/import?pick=0', csv)).text()
    const list = await (await s.app.request('/api/vault', { headers: auth })).text()
    const log = (await (await s.app.request('/api/vault/log', { headers: auth })).json()) as { kind: string; count?: number }[]
    assert.deepEqual(log.map((r) => [r.kind, r.count]), [['vault_import', 1]])
    const bot = await vaultToolDefs.find((t) => t.name === 'vault_list')!.run({}, { ctx: s.ctx, t: { agent: s.main, tAgentId: s.main.id } } as never) as string
    assert.match(bot, /\{\{vault:mail\}\} \(login, fields: username\/password\) tools: vault_fill; sites: mail\.example/)
    const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]))
    const disk = walk(s.root).map((f) => fs.readFileSync(f, 'latin1')).join('\n')
    for (const [what, t] of Object.entries({ p, bad, done, list, bot, out, disk, log: JSON.stringify(log) })) for (const v of [pw, 'note-canary-77', 'sam@example.com']) assert.ok(!t.includes(v), `${what} holds ${v === pw ? 'the password' : 'a note or username'}`)
    for (const f of fs.readdirSync(os.tmpdir()).filter((f) => !tmpBefore.has(f))) { const at = path.join(os.tmpdir(), f); let t = ''; try { t = fs.readFileSync(at, 'latin1') } catch { /* a folder, or not ours */ } assert.ok(!t.includes(pw), `temp file ${f}`) }
    // Hidden everywhere from here on, but the owner's own address and the site are ordinary text.
    const say = `write to sam@example.com about https://mail.example with ${pw}`
    assert.equal(s.ctx.vault!.scrubAll!(say), 'write to sam@example.com about https://mail.example with {{vault:mail.password}}')
    assert.equal(redactSecrets(say), 'write to sam@example.com about https://mail.example with [secret hidden]')
    assert.doesNotThrow(() => refuseSecret(s.ctx, 'The owner uses sam@example.com for mail'))
    assert.throws(() => refuseSecret(s.ctx, `mail is ${pw}`))
  } finally { Object.assign(console, { log: real.log, error: real.err, warn: real.warn }); initLog(':memory:'); s.cleanup() }
})
