import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { RequestFrame, ResponseFrame } from '@boathouse/protocol'
import { createExecutor } from './executor.js'
import { appleToMs, createImsg, defaultRunner, normalizeHandle, SEND_SCRIPT, type Runner } from './imsg.js'
import { buildAddressBook, buildChatDb, T0 } from './imsg.fixture.js'

/** Fixtures are built with the system sqlite3 (macOS ships it); elsewhere those tests skip instead of failing. */
const needsSqlite = existsSync('/usr/bin/sqlite3') ? {} : { skip: 'needs /usr/bin/sqlite3 (preinstalled on macOS)' }

type Call = { bin: string; args: string[] }
type Canned = { code: number; stdout: string; stderr: string }
/** Records every call; `fake` answers non-default cases, otherwise the real runner (sqlite3 on the temp fixture only). */
function recorder(fake?: (bin: string, args: string[]) => Canned | undefined): { run: Runner; calls: Call[] } {
  const calls: Call[] = []
  return {
    calls,
    run: async (bin, args, o) => {
      calls.push({ bin, args })
      const f = fake?.(bin, args)
      if (f) return f
      if (bin !== '/usr/bin/sqlite3') throw new Error(`unexpected real ${bin}`)
      return defaultRunner(bin, args, o)
    },
  }
}
const ok = (stdout = ''): Canned => ({ code: 0, stdout, stderr: '' })
const err = (stderr: string): Canned => ({ code: 1, stdout: '', stderr })

function mkHome(withContacts = true) {
  const home = mkdtempSync(join(tmpdir(), 'imsg-'))
  mkdirSync(join(home, 'Library', 'Messages'), { recursive: true })
  if (needsSqlite.skip) return home // no fixture DBs; only tests that never read run here
  buildChatDb(join(home, 'Library', 'Messages', 'chat.db'))
  if (withContacts) buildAddressBook(join(home, 'Library', 'Application Support', 'AddressBook'))
  return home
}
const mk = (home: string, run?: Runner) => createImsg({ home, platform: 'darwin', hostApp: 'Tabs', run: run ?? recorder().run })
const data = async (im: ReturnType<typeof createImsg>, op: Parameters<ReturnType<typeof createImsg>['handle']>[0], args = {}) => {
  const r = await im.handle(op, args)
  assert.ok(r.ok, JSON.stringify(r))
  return r.data as any
}
const fail = async (im: ReturnType<typeof createImsg>, op: Parameters<ReturnType<typeof createImsg>['handle']>[0], args = {}) => {
  const r = await im.handle(op, args)
  assert.ok(!r.ok)
  return r as { ok: false; code: string; message: string }
}

test('normalizeHandle', () => {
  assert.equal(normalizeHandle('(415) 555-0100'), '+14155550100')
  assert.equal(normalizeHandle('1 415 555 0100'), '+14155550100')
  assert.equal(normalizeHandle('+44 20 7946 0958'), '+442079460958')
  assert.equal(normalizeHandle(' Pat@Example.COM '), 'pat@example.com')
  for (const bad of ['Sam', 'iMessage;+;chat123', '12345', '', '555-0100', '+1', 'a b@c.d']) assert.equal(normalizeHandle(bad), null, bad)
})

test('appleToMs handles ns, seconds and the epoch edge', () => {
  assert.equal(appleToMs(0), 978307200000)
  assert.equal(appleToMs(700000000), 1678307200000)
  assert.equal(appleToMs(721692800000000000), 978307200000 + 721692800000)
})

test('threads: shape, order, caps, unread filter, names from contacts', needsSqlite, async () => {
  const im = mk(mkHome())
  const { threads } = await data(im, 'threads')
  assert.deepEqual(threads.map((t: any) => t.id), ['iMessage;-;+14155550100', 'iMessage;+;chat123', 'iMessage;-;pat@example.com'])
  const sam = threads[0]
  assert.equal(sam.title, 'Sam Rivera')
  assert.deepEqual(sam.handles, ['+14155550100'])
  assert.equal(sam.isGroup, false)
  assert.equal(sam.unread, 2)
  assert.equal(sam.lastAt, T0 + 180_000)
  assert.equal(sam.last, '[attachment]')
  const grp = threads[1]
  assert.equal(grp.title, 'Rowing crew')
  assert.equal(grp.isGroup, true)
  assert.equal(grp.last, 'See you there')
  assert.equal(threads[2].title, 'Pat Lee')
  assert.equal((await data(im, 'threads', { limit: 1 })).threads.length, 1)
  assert.deepEqual((await data(im, 'threads', { unread: true })).threads.map((t: any) => t.id), ['iMessage;-;+14155550100'])
  for (const limit of [0, 31, 1.5, '5']) assert.equal((await fail(im, 'threads', { limit })).code, 'bad_args')
})

test('threads fall back to handles without contacts access', needsSqlite, async () => {
  const im = mk(mkHome(false))
  const { threads } = await data(im, 'threads')
  assert.equal(threads[0].title, '+14155550100')
  assert.equal(threads[1].title, 'Rowing crew')
})

test('messages: by guid, handle and contact name; order, attributedBody, attachments, paging', needsSqlite, async () => {
  const im = mk(mkHome())
  const a = await data(im, 'messages', { thread: 'iMessage;-;+14155550100' })
  assert.equal(a.thread.title, 'Sam Rivera')
  assert.deepEqual(a.messages.map((m: any) => m.id), [1, 2, 3, 4])
  assert.deepEqual(a.messages.map((m: any) => m.text), ['Hello there', 'Running late \u{1F600}', 'Only in the blob', ''])
  assert.deepEqual(a.messages.map((m: any) => m.sender), ['Sam Rivera', 'Me', 'Sam Rivera', 'Sam Rivera'])
  assert.deepEqual(a.messages.map((m: any) => m.fromMe), [false, true, false, false])
  assert.deepEqual(a.messages.map((m: any) => m.attachments), [0, 0, 0, 1])
  assert.equal(a.messages[0].at, T0)
  assert.equal(a.messages[0].thread, 'iMessage;-;+14155550100')
  for (const thread of ['(415) 555-0100', 'sam rivera', '+14155550100']) assert.equal((await data(im, 'messages', { thread })).thread.id, 'iMessage;-;+14155550100', thread)
  assert.equal((await data(im, 'messages', { thread: 'pat@example.com' })).thread.id, 'iMessage;-;pat@example.com')
  const page = await data(im, 'messages', { thread: 'iMessage;-;+14155550100', limit: 2 })
  assert.deepEqual(page.messages.map((m: any) => m.id), [3, 4])
  const older = await data(im, 'messages', { thread: 'iMessage;-;+14155550100', limit: 2, before: 3 })
  assert.deepEqual(older.messages.map((m: any) => m.id), [1, 2])
  const grp = await data(im, 'messages', { thread: 'iMessage;+;chat123' })
  assert.deepEqual(grp.messages.map((m: any) => m.sender), ['+14155550101', 'Me'])
  assert.equal(grp.messages[1].text, 'See you there')
  assert.equal((await fail(im, 'messages', { thread: 'Nobody' })).code, 'not_found')
  assert.equal((await fail(im, 'messages', { thread: 'x', limit: 51 })).code, 'bad_args')
  assert.equal((await fail(im, 'messages', { thread: 'x', before: 0 })).code, 'bad_args')
  assert.equal((await fail(im, 'messages', {})).code, 'bad_args')
})

test('long text and last are truncated; epoch rows convert', needsSqlite, async () => {
  const home = mkHome()
  execFileSync('/usr/bin/sqlite3', [join(home, 'Library/Messages/chat.db')], { input: `insert into message (ROWID,guid,text,handle_id,date,is_from_me,is_read) values (20,'g20','${'z'.repeat(3000)}',1,800000000000000000,0,1);insert into chat_message_join values (1,20);` })
  const im = mk(home)
  const r = await data(im, 'messages', { thread: 'iMessage;-;+14155550100', limit: 1 })
  assert.equal(r.messages[0].text.length, 2000)
  assert.ok(r.messages[0].text.endsWith('…'))
  assert.equal(r.thread.last.length, 200)
  const pat = await data(im, 'messages', { thread: 'iMessage;-;pat@example.com' })
  assert.ok(pat.messages.some((m: any) => m.at === 978307200000) && pat.messages.some((m: any) => m.at === 1678307200000))
})

test('search: case-insensitive, blob-only rows, bound (injection query is harmless)', needsSqlite, async () => {
  const im = mk(mkHome())
  assert.deepEqual((await data(im, 'search', { query: 'LUNCH' })).hits.map((m: any) => m.id), [5])
  assert.deepEqual((await data(im, 'search', { query: 'only in the BLOB' })).hits.map((m: any) => m.id), [3])
  assert.equal((await data(im, 'search', { query: 'he' })).hits.length, 3)
  assert.equal((await data(im, 'search', { query: 'he', limit: 1 })).hits.length, 1)
  assert.deepEqual((await data(im, 'search', { query: "'; drop table message; --" })).hits, [])
  assert.equal((await data(im, 'threads')).threads.length, 3) // table still there
  for (const query of ['a', 'x'.repeat(101), 5, '']) assert.equal((await fail(im, 'search', { query })).code, 'bad_args')
  assert.equal((await fail(im, 'search', { query: 'ok', limit: 21 })).code, 'bad_args')
})

test('contacts op: matches, groups by person, max 5, no access -> no_contacts_access', needsSqlite, async () => {
  const im = mk(mkHome())
  assert.deepEqual((await data(im, 'contacts', { name: 'sam' })).people, [
    { name: 'Sam Rivera', handles: ['+14155550100'] }, { name: 'Sam Smith', handles: ['+12125550199'] },
  ])
  assert.deepEqual((await data(im, 'contacts', { name: 'lee' })).people, [{ name: 'Pat Lee', handles: ['pat@example.com'] }])
  assert.deepEqual((await data(im, 'contacts', { name: 'zzz' })).people, [])
  assert.equal((await fail(mk(mkHome(false)), 'contacts', { name: 'sam' })).code, 'no_contacts_access')
})

test('status: reports each permission; automation only probed on check', needsSqlite, async () => {
  const home = mkHome()
  const rec = recorder((bin) => (bin === '/usr/bin/osascript' ? ok('Messages') : undefined))
  const im = mk(home, rec.run)
  assert.deepEqual(await data(im, 'status'), { fullDiskAccess: true, automation: 'unknown', contacts: true, hostApp: 'Tabs' })
  assert.ok(!rec.calls.some((c) => c.bin === '/usr/bin/osascript'))
  assert.equal((await data(im, 'status', { check: true })).automation, true)
  const osa = rec.calls.filter((c) => c.bin === '/usr/bin/osascript')
  assert.deepEqual(osa.map((c) => c.args), [['-e', 'tell application "Messages" to get name']])
  const denied = mk(home, recorder((bin) => (bin === '/usr/bin/osascript' ? err('execution error: Not authorized to send Apple events to Messages. (-1743)') : undefined)).run)
  assert.equal((await data(denied, 'status', { check: true })).automation, false)
})

test('permission mapping: unreadable db -> no_full_disk_access; contacts denied still reads', needsSqlite, async () => {
  const eperm = err('Error: unable to open database "/x/chat.db": authorization denied')
  const rec = recorder((bin, args) => (args.some((a) => a.endsWith('chat.db') || a.includes('chat.db')) ? eperm : undefined))
  const im = mk(mkHome(), rec.run)
  assert.equal((await fail(im, 'threads')).code, 'no_full_disk_access')
  assert.equal((await data(im, 'status')).fullDiskAccess, false)
  const noAb = mk(mkHome(), recorder((bin, args) => (args.some((a) => a.endsWith('.abcddb')) ? err('authorization denied') : undefined)).run)
  const { threads } = await data(noAb, 'threads')
  assert.equal(threads[0].title, '+14155550100')
  assert.equal((await data(noAb, 'status')).contacts, false)
})

test('reads open read-only and never issue a write statement', needsSqlite, async () => {
  const rec = recorder()
  const im = mk(mkHome(), rec.run)
  await data(im, 'threads'); await data(im, 'messages', { thread: 'Sam Rivera' }); await data(im, 'search', { query: 'hello' }); await data(im, 'contacts', { name: 'sam' })
  assert.ok(rec.calls.length > 4)
  for (const c of rec.calls) {
    assert.equal(c.bin, '/usr/bin/sqlite3')
    assert.equal(c.args[0], '-readonly')
    assert.equal(c.args[1], '-json')
    const sql = c.args.at(-1)!
    assert.match(sql, /^\s*SELECT\b/i)
    assert.doesNotMatch(sql, /\b(insert|update|delete|drop|create|alter|attach|pragma|replace)\b/i)
  }
})

test('WAL fallback: non-permission open error retries once with immutable=1 and flags stale; permission error does not retry', needsSqlite, async () => {
  const home = mkHome()
  const db = join(home, 'Library', 'Messages', 'chat.db')
  const rec = recorder((bin, args) => (args[2] === db ? err('Error: unable to open database file') : undefined))
  // the immutable URI form is passed to real sqlite3, which opens the same fixture
  const r = await data(mk(home, rec.run), 'threads')
  assert.equal(r.stale, true)
  assert.equal(r.threads.length, 3)
  const chat = rec.calls.filter((c) => c.args.some((a) => a.includes('chat.db')))
  assert.equal(chat[0]!.args[2], db)
  assert.ok(chat[1]!.args[2]!.startsWith('file:') && chat[1]!.args[2]!.endsWith('?immutable=1'))
  assert.ok(chat.slice(1).every((c) => c.args[2]!.endsWith('?immutable=1')), 'later queries of the same call stay immutable')
  assert.equal(chat.filter((c) => c.args[2] === db).length, 1)
  const denied = recorder((bin, args) => (args[2] === db ? err('Error: unable to open database "x": Operation not permitted') : undefined))
  assert.equal((await fail(mk(home, denied.run), 'threads')).code, 'no_full_disk_access')
  assert.equal(denied.calls.filter((c) => c.args.some((a) => a.includes('chat.db'))).length, 1)
  const fresh = await data(mk(home), 'threads')
  assert.equal(fresh.stale, undefined)
})

test('non-darwin: every op is not_macos and nothing runs', needsSqlite, async () => {
  const rec = recorder()
  const im = createImsg({ home: mkHome(), platform: 'linux', run: rec.run })
  for (const op of ['status', 'threads', 'messages', 'search', 'contacts', 'send'] as const) assert.equal((await fail(im, op, { thread: 'x', query: 'xx', name: 'x', to: '+14155550100', text: 'hi' })).code, 'not_macos')
  assert.equal(rec.calls.length, 0)
})

// ---- send ----
const sendRec = (stderr?: string) => recorder((bin) => (bin === '/usr/bin/osascript' ? (stderr ? err(stderr) : ok()) : undefined))
const sendIm = (rec = sendRec()) => ({ rec, im: mk(mkHome(), rec.run) })

test('send: fixed script, recipient and text only as argv items', async () => {
  const { rec, im } = sendIm()
  assert.deepEqual(await data(im, 'send', { to: '(415) 555-0100', text: 'Running late' }), { sent: true })
  const c = rec.calls.at(-1)!
  assert.equal(c.bin, '/usr/bin/osascript')
  assert.deepEqual(c.args, [...SEND_SCRIPT.flatMap((l) => ['-e', l]), '--', '+14155550100', 'Running late'])
  assert.ok(!SEND_SCRIPT.join('\n').includes('Running'))
})

test('send: control chars stripped except newline, length limit, groups and non-handles refused', async () => {
  const { rec, im } = sendIm()
  await data(im, 'send', { to: 'Pat@Example.com', text: 'a\u0000b\tc\u001bd\ne\u007ff\u0085g' })
  assert.equal(rec.calls.at(-1)!.args.at(-2), 'pat@example.com')
  assert.equal(rec.calls.at(-1)!.args.at(-1), 'abcd\nefg')
  await data(im, 'send', { to: '+14155550100', text: 'x'.repeat(4000) })
  const n = rec.calls.length
  for (const args of [{ to: '+14155550100', text: 'x'.repeat(4001) }, { to: '+14155550100', text: '\u0000\u0001 ' }, { to: 'iMessage;+;chat123', text: 'hi' }, { to: 'Sam', text: 'hi' }, { to: '+14155550100' }, { text: 'hi' }])
    assert.equal((await fail(im, 'send', args)).code, 'bad_args')
  assert.equal(rec.calls.length, n)
})

test('send: -1743 -> no_automation, other failure -> send_failed without echoing stderr', async () => {
  assert.equal((await fail(sendIm(sendRec('Not authorized to send Apple events to Messages. (-1743)')).im, 'send', { to: '+14155550100', text: 'hi' })).code, 'no_automation')
  const r = await fail(sendIm(sendRec('secret body text leaked')).im, 'send', { to: '+14155550100', text: 'hi' })
  assert.equal(r.code, 'send_failed')
  assert.ok(!r.message.includes('secret'))
})

const PAYLOADS = [`it's "quoted"`, 'back\\slash \\n \\"', 'line1\nline2', `"; do shell script "touch /tmp/pwned"`, `' ; drop table message; --`, `\\"; do shell script "x" --`, '$(touch /tmp/x) `id`', '%s %d {}', '\u{1F600}‮', '-e evil', '--help']

test('fuzz: payloads through every input arrive unchanged in argv; script source and SQL stay byte-identical', needsSqlite, async () => {
  const home = mkHome()
  const rec = recorder((bin) => (bin === '/usr/bin/osascript' ? ok() : undefined))
  const im = mk(home, rec.run)
  const sqlSeen = new Set<string>()
  for (const p of PAYLOADS) {
    const before = rec.calls.length
    await im.handle('send', { to: '+14155550100', text: p })
    const send = rec.calls.at(-1)!
    assert.equal(rec.calls.length, before + 1)
    assert.deepEqual(send.args.slice(0, -3), SEND_SCRIPT.flatMap((l) => ['-e', l]))
    assert.equal(send.args.at(-3), '--')
    assert.equal(send.args.at(-1), p.replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/g, ''))
    // recipient position: a hostile `to` never reaches osascript at all
    assert.equal((await im.handle('send', { to: p, text: 'hi' })).ok, false)
    const mark = rec.calls.length
    for (const [op, args] of [['messages', { thread: p }], ['search', { query: p + 'xx' }], ['contacts', { name: p }]] as const) {
      await im.handle(op, args)
      assert.ok(!JSON.stringify(rec.calls.slice(mark)).includes('evil') || p === '-e evil')
    }
    for (const c of rec.calls.slice(mark)) {
      assert.equal(c.bin, '/usr/bin/sqlite3')
      const sql = c.args.at(-1)!
      assert.ok(!sql.includes(p) || p.length < 3, 'payload never lands in the SQL text')
      sqlSeen.add(sql.replace(/\d+/g, '#'))
      for (const a of c.args.slice(3, -1)) assert.match(a, /^\.parameter set @\w+ "CAST\(X'[0-9a-f]*' AS TEXT\)"$/)
    }
  }
  assert.equal(await dbIntact(home), true)
  assert.ok(sqlSeen.size <= 8, `fixed SQL set, got ${sqlSeen.size}`)
})
async function dbIntact(home: string) {
  const out = execFileSync('/usr/bin/sqlite3', ['-readonly', join(home, 'Library/Messages/chat.db'), 'select count(*) from message'], { encoding: 'utf8' })
  return Number(out) >= 9
}

test('imessage: send: a handle that starts with "-" never reaches osascript (it would be read as an option); the text may start with "-"', async () => {
  const { rec, im } = sendIm()
  for (const to of ['-ex@y.co', '-e@example.com', '--x@y.co']) assert.equal((await fail(im, 'send', { to, text: 'hi' })).code, 'bad_args', to)
  assert.ok(!rec.calls.some((c) => c.bin === '/usr/bin/osascript'))
  await data(im, 'send', { to: '+14155550100', text: '-e do shell script "x"' })
  const a = rec.calls.at(-1)!.args
  assert.deepEqual(a.slice(-3), ['--', '+14155550100', '-e do shell script "x"'])
})

test('imessage: send: real osascript treats -- operands as plain argv, even ones that look like options (no app is targeted, no prompt)', { skip: process.platform !== 'darwin' }, async () => {
  const out = execFileSync('/usr/bin/osascript', ['-e', 'on run argv', '-e', 'return (item 1 of argv) & "|" & (item 2 of argv)', '-e', 'end run', '--', '-ex@y.co', '-e quote"s\\n'], { encoding: 'utf8' }).trim()
  assert.equal(out, '-ex@y.co|-e quote"s\\n')
})

test('imessage: executor: a send frame without the server hold id (ref) is refused and never reaches osascript', async () => {
  const { ex, frames, rec, audits } = exec()
  await ex.handle(frame('send', { to: '+14155550100', text: 'hi' }, 'approval'))
  await ex.handle(frame('send', { to: '+14155550100', text: 'hi', ref: '' }, 'approval', 'r2'))
  await ex.handle(frame('send', { to: '+14155550100', text: 'hi', ref: 5 }, 'approval', 'r3'))
  assert.deepEqual(frames.map((f) => f.type), ['refused', 'refused', 'refused'])
  assert.ok(!rec.calls.some((c) => c.bin === '/usr/bin/osascript'))
  const ok = exec()
  await ok.ex.handle(frame('send', { to: '+14155550100', text: 'hi', ref: 'hold-1' }, 'approval'))
  assert.equal(ok.audits.find((e) => e['ev'] === 'imsg')!['ref'], 'hold-1')
  assert.ok(!JSON.stringify(ok.audits).includes('"hi"') && !JSON.stringify(audits).includes('+1415'))
})

test('imessage: executor: unknown ops are read-only and answer bad_args; only the six ops exist', async () => {
  const { ex, frames, rec } = exec()
  for (const op of ['exec', 'sql', 'send ', 'SEND', '__proto__', '']) await ex.handle(frame(op, { to: '+14155550100', text: 'hi', ref: 'r' }, 'standing', `u${op}`))
  assert.ok(frames.every((f) => f.type === 'imsg' && !(f as any).ok && (f as any).code === 'bad_args'))
  assert.equal(rec.calls.length, 0)
})

test('imessage: reads cap the size of one row: a huge text or blob is cut in SQL, not shipped whole', needsSqlite, async () => {
  const home = mkHome()
  execFileSync('/usr/bin/sqlite3', [join(home, 'Library/Messages/chat.db')], { input: `insert into message (ROWID,guid,text,handle_id,date,is_from_me,is_read) values (30,'g30','${'q'.repeat(300_000)}',1,800000000000000001,0,0);insert into chat_message_join values (1,30);` })
  const im = mk(home)
  const t = (await data(im, 'threads')).threads[0]
  assert.equal(t.last.length, 200)
  assert.equal((await data(im, 'messages', { thread: 'iMessage;-;+14155550100', limit: 1 })).messages[0].text.length, 2000)
})

test('NUL in any text input is rejected', needsSqlite, async () => {
  const { im } = sendIm()
  assert.equal((await fail(im, 'messages', { thread: 'a\0b' })).code, 'bad_args')
  assert.equal((await fail(im, 'search', { query: 'a\0bc' })).code, 'bad_args')
  assert.equal((await fail(im, 'contacts', { name: 'a\0b' })).code, 'bad_args')
})

// ---- executor integration ----
function exec(opts: { platform?: NodeJS.Platform; perm?: 'never' | 'ask' | 'always'; halted?: boolean } = {}) {
  const frames: ResponseFrame[] = []
  const audits: Record<string, unknown>[] = []
  const rec = recorder((bin) => (bin === '/usr/bin/osascript' ? ok() : undefined))
  const settings = { localToolPermission: opts.perm ?? 'ask', localRoot: tmpdir(), halted: opts.halted ?? false } as const
  const ex = createExecutor({
    journal: null, getSettings: () => settings, send: (f) => frames.push(f), audit: (e) => audits.push(e),
    imsg: createImsg({ home: mkHome(), platform: opts.platform ?? 'darwin', run: rec.run }),
  })
  return { ex, frames, audits, rec }
}
const frame = (op: any, args: Record<string, unknown>, authorizedBy: any, id = 'r1'): RequestFrame => ({ type: 'imsg', requestId: id, op, args, authorizedBy })

test('executor: reads allowed by default (ask) and answer with an imsg frame; audit has counts only', needsSqlite, async () => {
  const { ex, frames, audits } = exec()
  await ex.handle(frame('threads', { limit: 2, unread: false }, 'standing'))
  assert.equal(frames.length, 1)
  const f = frames[0] as any
  assert.equal(f.type, 'imsg'); assert.equal(f.ok, true); assert.equal(f.data.threads.length, 2)
  const a = audits.find((e) => e['ev'] === 'imsg')!
  assert.deepEqual({ op: a['op'], rows: a['rows'], ok: a['ok'] }, { op: 'threads', rows: 2, ok: true })
  assert.ok(typeof a['bytes'] === 'number' && (a['bytes'] as number) > 0)
  const text = JSON.stringify(audits)
  assert.ok(!text.includes('Sam') && !text.includes('Hello') && !text.includes('+1415') && !text.includes('"args"'))
  await ex.handle(frame('messages', { thread: 'nobody' }, 'standing', 'r2'))
  assert.deepEqual(frames[1], { type: 'imsg', requestId: 'r2', ok: false, code: 'not_found', message: 'No matching conversation' })
})

test('executor: standing send refused even under always; approval send goes through', async () => {
  const { ex, frames, rec } = exec({ perm: 'always' })
  await ex.handle(frame('send', { to: '+14155550100', text: 'hi', ref: 'h1' }, 'standing'))
  assert.equal(frames[0]!.type, 'refused')
  assert.ok(!rec.calls.some((c) => c.bin === '/usr/bin/osascript'))
  const b = exec()
  await b.ex.handle(frame('send', { to: '+14155550100', text: 'hi', ref: 'h1' }, 'approval'))
  assert.deepEqual(b.frames, [{ type: 'imsg', requestId: 'r1', ok: true, data: { sent: true } }])
  const c = exec()
  await c.ex.handle(frame('send', { to: '+14155550100', text: 'hi', ref: 'h1' }, 'auto-review'))
  assert.equal(c.frames[0]!.type, 'refused')
})

test('executor: never refuses reads and sends; halted refuses', async () => {
  const n = exec({ perm: 'never' })
  await n.ex.handle(frame('threads', {}, 'approval'))
  await n.ex.handle(frame('send', { to: '+14155550100', text: 'hi', ref: 'h1' }, 'approval', 'r2'))
  assert.deepEqual(n.frames.map((f) => f.type), ['refused', 'refused'])
  const h = exec({ halted: true })
  await h.ex.handle(frame('threads', {}, 'approval'))
  assert.equal(h.frames[0]!.type, 'refused')
})

test('executor: non-darwin answers not_macos', async () => {
  const { ex, frames } = exec({ platform: 'linux' })
  await ex.handle(frame('threads', {}, 'standing'))
  assert.equal((frames[0] as any).code, 'not_macos')
})
