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
import { approve } from './resolve.js'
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
/** The summary and detail of the card that using a secret raises. */
const asks = (s: ReturnType<typeof setup>) => async (name: string, host: string, field?: string): Promise<string[]> => {
  let got: string[] = []
  s.ctx.gate.ask = (async (a: { summary: string; detail: string }) => { got = [a.summary, a.detail]; return { ok: true, authorizedBy: 'owner' } }) as never
  await approve(s.ctx, { t: { agent: s.main }, def: { name: 'vault_fill' }, turn: {} } as never, byName(s.ctx, name)!, host, field)
  return got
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
      assert.deepEqual([p.logins.length, p.duplicates, p.changed, p.skipped, p.archived, p.room, p.guessed], [2, 0, [], 1, 0, MAX_SECRETS, undefined])
      const sites = who === 'Bitwarden' ? ['github.com', 'gist.github.com'] : ['github.com']
      assert.deepEqual(p.logins.map((l) => [l.sites, l.username, l.clash]), [[sites, 'sam@example.com', undefined], [sites, 'second@example.com', undefined]], 'every site, and which account')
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
      assert.deepEqual(p.logins.map((l) => [l.name, ...l.sites]), [['cafe', 'example.com']], what)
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
    assert.deepEqual(p.logins.map((l) => [l.name, l.clash]), [['forum', true], ['forum-old', true], ['other-user', undefined]], 'one account with two passwords is marked: only the owner knows which one works')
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

test('names: the password and the address are looked for in the name as it is written, whatever the case, accents or spacing', async () => {
  const s = setup()
  try {
    for (const [title, url, user, pw, want] of [
      ['SamPass99', 'https://b.example', 'sam', 'sampass99', ['b-example']],
      ['Sam Pass-99', 'https://b.example', 'sam', 'SAMPASS99', ['b-example']],
      ['Sãm Pass 99', 'https://b.example', 'sam', 'sampass99', ['b-example']],
      [`${'x'.repeat(34)} hunter2hunter2`, 'https://b.example', 'sam', 'hunter2hunter2', ['b-example']], // the name is cut at 40, which would leave part of it
      ['', 'https://sampass99.example', 'sam', 'sampass99', ['login']],
      ['', 'https://login.example', 'sam', 'login', ['entry']],
      ['Bank', 'https://b.example', 'sam', 'pw', ['bank']],
      ['Work Sam@Example.com', 'https://a.example', 'sam@example.com', 'long-Pass-1x', ['work']],
      ['GitHub (SamWise)', 'https://github.com', 'samwise', 'long-Pass-1x', ['github']],
      ['x'.repeat(301), 'https://a.example', 'sam', 'long-Pass-1x', ['a-example']],
    ] as const) assert.deepEqual((await s.preview(`name,url,username,password\n${[title, url, user, pw].map(q).join(',')}\n`)).logins.map((l) => l.name), want, title)
    // The number that keeps names apart must not complete it either.
    assert.deepEqual((await s.preview('name,url,username,password\nHunter,https://a.example,a,hunter2\nHunter,https://b.example,b,hunter2\n')).logins.map((l) => l.name), ['hunter', 'hunter-3'])
    await s.add('name,url,username,password\nSamPass99,https://b.example,sam,sampass99\n', [0])
    const bot = await vaultToolDefs.find((t) => t.name === 'vault_list')!.run({}, { ctx: s.ctx, t: { agent: s.main, tAgentId: s.main.id } } as never) as string
    assert.ok(!bot.includes('sampass99'), bot)
  } finally { s.cleanup() }
})

test('sites: only Bitwarden puts several addresses in a cell; an address inside a link is never allowed, and the preview lists every site', async () => {
  const s = setup()
  try {
    const one = 'Title,Url,Username,Password,OTPAuth,Favorite,Archived,Tags,Notes\n'
    const many = 'folder,favorite,type,name,notes,fields,reprompt,login_uri,login_username,login_password,login_totp\n'
    const link = 'https://bank.example/login?next=,https://evil.example/x'
    let n = 0
    for (const [head, cell, want] of [
      [one, link, ['bank.example']], [one, 'https://bank.example/a,https://evil.example/x', ['bank.example']], [one, 'https://a.example, https://b.example', ['a.example']], [one, 'a.example/?x=,evil.example', ['a.example']],
      [many, link, ['bank.example']], [many, 'https://accounts.google.com/auth#scope=email,https://www.googleapis.com/x', ['accounts.google.com']], [many, 'a.example/?x=,evil.example', ['a.example']],
      [many, 'https://www.bank.example/login,https://pay.bank.example,androidapp://com.bank,https://other.example/?a=b', ['bank.example', 'pay.bank.example', 'other.example']],
    ] as const) {
      const user = `user${n}`, name = `n${n++}`
      const csv = head + (head === one ? `${name},${q(cell)},${user},bank-Pw9x-11,,false,false,,` : `,,login,${name},,,0,${q(cell)},${user},bank-Pw9x-11,`)
      assert.deepEqual((await s.preview(csv)).logins.map((l) => l.sites), [want], cell)
      await s.all(csv)
      assert.deepEqual(byName(s.ctx, name)!.sites.filter((h) => !h.startsWith('www.')), want, 'what is saved is what was shown')
    }
    // Bitwarden allows an address without https://, before or after one with it. No host has a comma in it, so nothing is glued on or dropped.
    for (const [cell, want] of [
      ['https://github.com,github.com', ['github.com']], ['https://a.example,b.example', ['a.example', 'b.example']], ['https://a.example/login,b.example', ['a.example', 'b.example']], ['b.example,https://a.example/login', ['b.example', 'a.example']],
      ['a.example,b.example,https://c.example', ['a.example', 'b.example', 'c.example']], ['https://a.example/x, b.example:8443/y,192.168.1.2', ['a.example', 'b.example', '192.168.1.2']], ['https://a.example,intranet', ['a.example']],
      ['https://a.example/news/0,1518,00.html,b.example', ['a.example', 'b.example']], ['https://a.example/x,y/login,1.php?z=1,b.example', ['a.example']], ['a.example/login?next=,b.example', ['a.example']], ['https://a.example/?next=x,b.example', ['a.example']],
    ] as const) assert.deepEqual((await s.preview(`${many},,login,M,,,0,${q(cell)},mia,bank-Pw9x-13,`)).logins.map((l) => l.sites), [want], cell)
    // In the path of a Bitwarden address it cannot be told from a second address, so it is split, and shown.
    assert.deepEqual((await s.preview(`${many},,login,P,,,0,"https://bank.example/a,https://evil.example/x",sam,bank-Pw9x-12,`)).logins[0]!.sites, ['bank.example', 'evil.example'])
  } finally { s.cleanup() }
})

test('plain passwords: one that could turn up in ordinary text is flagged, a real one is not', async () => {
  const s = setup()
  try {
    const flag = async (pw: string, user = 'sam', url = 'https://a.example') => (await s.preview(`url,username,password\n${[url, user, pw].map(q).join(',')}\n`)).logins[0]!.common
    const plain = ['-', '.', '--------', '!!!', 'n/a', 'N/A', 'none', '1234', '1990-05-12', '12/05/1990 10:30', 'administrator', 'Massachusetts', 'internationalization', 'let me in', 'Let me in, please', 'to be or not to be', 'co-founder', 'iso-8601', 'gpt-4o', 'sha256', 'sunshine', 'GitHub', 'straße', 'пароль', 'sam@example.com', 'other99@mail.example.com', '+1 555 123 4567', '5551234567890']
    for (const pw of plain) assert.equal(await flag(pw), true, pw)
    for (const pw of [PW, 'canary-Pass-9f8e7d', 'Tr0ub4dor&3', 'hunter2hunter2', 'xK9!mQ2z', 'aB3dE6gH9k', 'correct-horse-battery-staple', 'Rhombus gallows tint walrus', 'qkxVbnRtYuPoLmzQ']) assert.equal(await flag(pw), undefined, pw)
    assert.equal(await flag('samwise99', 'SamWise99'), true, 'the username itself')
    assert.equal(await flag('samwise99', 'samwise99@example.com'), true, 'part of an address the owner writes')
    assert.equal(await flag('intranet7', 'sam', 'https://intranet7.example'), true, 'part of a site')
    upsert(s.ctx, { name: 'x', kind: 'login', fields: { username: 'samwise77@example.com', password: 'other-Pw-1x' } })
    assert.equal(await flag('samwise77'), true, 'part of a saved username')
  } finally { s.cleanup() }
})

test('two accounts on one site: told apart in the preview, in Secrets and on the approval card', async () => {
  const s = setup()
  try {
    const csv = 'Title,URL,Username,Password,Notes,OTPAuth\naccounts.google.com (sam.work@gmail.com),https://accounts.google.com/,sam.work@gmail.com,wK9-work-11,,\naccounts.google.com (sam.home@gmail.com),https://accounts.google.com/,sam.home@gmail.com,hM9-home-11,,\n'
    assert.deepEqual((await s.preview(csv)).logins.map((l) => [l.name, l.username, l.clash]), [['accounts-google-com', 'sam.work@gmail.com', undefined], ['accounts-google-com-2', 'sam.home@gmail.com', undefined]])
    assert.deepEqual(await s.add(csv, [1]), { added: 1 })
    assert.equal(fields(s.ctx, 'accounts-google-com-2').username, 'sam.home@gmail.com')
    await s.add(csv, [0])
    const list = (await (await s.app.request('/api/vault', { headers: auth })).json()) as { hint: string }[]
    assert.deepEqual(list.map((r) => r.hint), ['s•••e@gmail.com', 's•••k@gmail.com'])
    // A waiting card shows the title and the summary; `detail` is behind Details, so the account has to be in the summary.
    const ask = asks(s)
    assert.deepEqual(await ask('accounts-google-com-2', 'accounts.google.com', 'password'), ['Fill password for s•••e@gmail.com from "accounts-google-com-2" on accounts.google.com', 'Tool: vault_fill\nField: password\nAccount: s•••e@gmail.com\nSite: accounts.google.com\n(the value is not shown)'])
    assert.equal((await ask('accounts-google-com', 'accounts.google.com'))[0], 'Use "accounts-google-com" for s•••k@gmail.com on accounts.google.com')
    upsert(s.ctx, { name: 'key', value: 'plain-Key-11' })
    assert.equal((await ask('key', 'a.example'))[0], 'Use "key" on a.example', 'a secret with no account reads as before')
    // A password that is the username, or in it, is not shown as one.
    const same = await s.preview('url,username,password\nhttps://a.example,sam@example.com,sam@example.com\nhttps://b.example,sam@example.com,example.com\n')
    assert.deepEqual(same.logins.map((l) => l.username), ['s•••@example.com', 's•••'])
  } finally { s.cleanup() }
})

test('two usernames that would be masked the same show more letters, on the card and in Secrets, until they differ', async () => {
  const s = setup()
  try {
    const add = (name: string, username: string, password = `${name}-Pw9x-11`) => upsert(s.ctx, { name, kind: 'login', fields: { username, password }, sites: ['mail.example'] })
    const hints = async () => Object.fromEntries(((await (await s.app.request('/api/vault', { headers: auth })).json()) as { name: string; hint: string }[]).map((r) => [r.name, r.hint]))
    add('one', 'anna@gmail.example')
    assert.deepEqual(await hints(), { one: 'a•••@gmail.example' })
    const two = add('two', 'alex@gmail.example')
    assert.deepEqual(await hints(), { one: 'an•••@gmail.example', two: 'al•••@gmail.example' }, 'the one saved first changes too')
    assert.equal((await asks(s)('one', 'mail.example', 'password'))[0], 'Fill password for an•••@gmail.example from "one" on mail.example')
    secrets(s.ctx).del(two.id)
    assert.deepEqual(await hints(), { one: 'a•••@gmail.example' })
    secrets(s.ctx).del(byName(s.ctx, 'one')!.id)

    add('a', 'john@gmail.example'); add('b', 'jane@gmail.example'); add('c', 'annamaria'); add('d', 'Annalaria'); add('e', 'sam1'); add('f', 'sam2'); add('g', 'JOHN@gmail.example')
    assert.deepEqual(await hints(), { a: 'jo•••@gmail.example', b: 'ja•••@gmail.example', c: 'annam•••a', d: 'Annal•••a', e: 'sam1', f: 'sam2', g: 'JO•••@gmail.example' }, 'the same account twice is not told apart')
    // A username with the password in it stays short, whatever the others look like.
    add('h', 'xhunter22', 'hunter22'); add('i', 'xhunting2')
    const h = await hints()
    assert.deepEqual([h.h, h.i], ['x•••2', 'xhunti•••2'])
  } finally { s.cleanup() }
})

test('a password with an HTML code in it is marked, never changed, and one saved the right way is not reported as different', async () => {
  const s = setup()
  try {
    const head = 'url,username,password,totp,extra,name,grouping,fav\n'
    const csv = `${head}https://a.example,sam,Rk7&amp;tq&lt;2Lw,,,A,,0\nhttps://b.example,sam,Rk7&tq<2Lw;x&y;,,,B,,0\nhttps://c.example,sam,Rk7&#039;tq&GT;2Lw,,,C,,0\n`
    assert.deepEqual((await s.preview(csv)).logins.map((l) => [l.name, l.coded]), [['a', true], ['b', undefined], ['c', true]])
    assert.deepEqual(await s.add(csv, [0]), { added: 1 })
    assert.equal(fields(s.ctx, 'a').password, 'Rk7&amp;tq&lt;2Lw', 'the owner ticked it: saved as the file has it')
    upsert(s.ctx, { fields: { username: 'sam', password: 'Rk7&tq<2Lw' } }, byName(s.ctx, 'a')!)
    const again = await s.preview(csv)
    assert.deepEqual([again.logins.map((l) => l.name), again.duplicates, again.changed], [['b', 'c'], 1, []])
  } finally { s.cleanup() }
})

test('a login with a new site besides one already saved: only that site is added, and importing again adds nothing', async () => {
  const s = setup()
  try {
    upsert(s.ctx, { name: 'b', kind: 'login', fields: { username: 'sam', password: 'shared-Pw-1x' }, sites: ['b.example'] })
    const head = 'folder,favorite,type,name,notes,fields,reprompt,login_uri,login_username,login_password,login_totp\n'
    const csv = `${head},,login,B and C,,,0,"https://b.example,https://c.example",sam,shared-Pw-1x,
,,login,A,,,0,https://a.example,sam,shared-Pw-1x,
,,login,A and D,,,0,"https://a.example,https://d.example",sam,shared-Pw-1x,
,,login,A again,,,0,https://a.example,sam,shared-Pw-1x,
`
    const p = await s.preview(csv)
    assert.deepEqual([p.logins.map((l) => [l.name, l.sites, l.clash]), p.duplicates], [[['b-and-c', ['c.example'], undefined], ['a', ['a.example'], undefined], ['a-and-d', ['d.example'], undefined]], 1])
    assert.deepEqual(await s.all(csv), { added: 3 })
    assert.deepEqual(byName(s.ctx, 'b')!.sites, ['b.example'], 'a saved login is never changed')
    const again = await s.preview(csv)
    assert.deepEqual([again.logins, again.duplicates], [[], 4])
    // Another password for the saved site: reported, and the other site is still offered.
    const other = await s.preview(`${head},,login,B and E,,,0,"https://b.example,https://e.example",sam,newer-Pw-2x,\n`)
    assert.deepEqual([other.logins.map((l) => l.sites), other.changed, other.duplicates], [[['e.example']], ['b'], 0])
  } finally { s.cleanup() }
})

test('1Password: archived logins are left out and counted', async () => {
  const s = setup()
  try {
    const p = await s.preview('Title,Url,Username,Password,OTPAuth,Favorite,Archived,Tags,Notes\nOld,https://old.example,sam,old-Pw-11x,,false,true,,\nNew,https://new.example,sam,new-Pw-11x,,true,false,,\n')
    assert.deepEqual([p.logins.map((l) => l.name), p.archived, p.skipped], [['new'], 1, 0])
  } finally { s.cleanup() }
})

test('import is all or nothing, and a very long host is saved without its www. twin', async () => {
  const s = setup()
  try {
    const long = `${'a'.repeat(194)}.com`
    assert.deepEqual(await s.all(`url,username,password\nhttps://ok.example,sam,ok-Pw-11x\nhttps://${long},sam,xx-Pw-11x\n`), { added: 2 })
    assert.deepEqual(secrets(s.ctx).list().map((r) => r.sites), [['ok.example', 'www.ok.example'], [long]])
    s.ctx.db.exec("CREATE TRIGGER full BEFORE INSERT ON vault_secrets WHEN (SELECT count(*) FROM vault_secrets) > 2 BEGIN SELECT RAISE(ABORT, 'disk full'); END")
    const r = await s.send('/api/vault/import?pick=0,1', 'url,username,password\nhttps://c.example,sam,cc-Pw-11x\nhttps://d.example,sam,dd-Pw-11x\n')
    assert.ok(r.status >= 400)
    assert.equal(secrets(s.ctx).list().length, 2, 'the first one was not left behind')
    assert.equal(s.ctx.audit.list({ kinds: ['vault_import'] }).length, 1)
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
    assert.deepEqual([shifted.logins.map((l) => l.sites), shifted.skipped], [[['b.example']], 1], 'an unquoted comma moved the cells along: not trusted')
    for (const [head, row] of [['name,url,username,password,note', 'A,https://a.example,sam,one,two,'], ['name,url,username,password,note,', 'A,https://a.example,sam,one,two,,'], ['url,username,password,', 'https://a.example,sam,one,two'], ['Title,Url,Username,Password,OTPAuth,Favorite,Archived,Tags,Notes', 'A,https://a.example,sam,one,two,,false,true,,']] as const) {
      const p = await s.preview(`${head}\n${row}\n`)
      assert.deepEqual([p.logins, p.skipped, p.archived], [[], 1, 0], `${head}: moved along with nothing in the last cell`)
    }
    assert.equal((await s.preview('url,username,password,\nhttps://a.example,sam,ok-pass-11,\n')).logins.length, 1, 'a comma at the end of every line')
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
    // The preview shows the owner which account; nothing else says a whole username.
    for (const [what, t] of Object.entries({ p, bad, done, list, bot, out, disk, log: JSON.stringify(log) })) for (const v of [pw, 'note-canary-77', ...(what === 'p' ? [] : ['sam@example.com'])]) assert.ok(!t.includes(v), `${what} holds ${v === pw ? 'the password' : 'a note or username'}`)
    for (const f of fs.readdirSync(os.tmpdir()).filter((f) => !tmpBefore.has(f))) { const at = path.join(os.tmpdir(), f); let t = ''; try { t = fs.readFileSync(at, 'latin1') } catch { /* a folder, or not ours */ } assert.ok(!t.includes(pw), `temp file ${f}`) }
    // Hidden everywhere from here on, but the owner's own address and the site are ordinary text.
    const say = `write to sam@example.com about https://mail.example with ${pw}`
    assert.equal(s.ctx.vault!.scrubAll!(say), 'write to sam@example.com about https://mail.example with {{vault:mail.password}}')
    assert.equal(redactSecrets(say), 'write to sam@example.com about https://mail.example with [secret hidden]')
    assert.doesNotThrow(() => refuseSecret(s.ctx, 'The owner uses sam@example.com for mail'))
    assert.throws(() => refuseSecret(s.ctx, `mail is ${pw}`))
  } finally { Object.assign(console, { log: real.log, error: real.err, warn: real.warn }); initLog(':memory:'); s.cleanup() }
})
