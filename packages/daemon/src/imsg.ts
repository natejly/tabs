import { execFile } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { ImsgError, ImsgMsg, ImsgOp, ImsgPerson, ImsgStatus, ImsgThread } from '@boathouse/protocol'
import { decodeAttributedBody } from './attributed-body.js'

export type Runner = (bin: string, args: string[], o: { timeoutMs: number }) => Promise<{ code: number; stdout: string; stderr: string }>
export type ImsgResult = { ok: true; data: unknown } | { ok: false; code: ImsgError; message: string }

const SQLITE = '/usr/bin/sqlite3'
const OSASCRIPT = '/usr/bin/osascript'
const READ_MS = 10_000
const SEND_MS = 20_000
const MAX_OUT = 1024 * 1024
const APPLE_EPOCH_MS = 978307200000
const UNREADABLE = '[message could not be read]'

export const defaultRunner: Runner = (bin, args, { timeoutMs }) => new Promise((resolve) => {
  execFile(bin, args, { timeout: timeoutMs, maxBuffer: MAX_OUT, encoding: 'utf8' }, (err, stdout, stderr) => {
    if (!err) return resolve({ code: 0, stdout, stderr })
    const e = err as NodeJS.ErrnoException & { killed?: boolean }
    resolve({
      code: typeof e.code === 'number' ? e.code : -1, stdout: stdout ?? '',
      stderr: e.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' ? 'output too large' : e.killed ? 'timed out' : (stderr || 'failed'),
    })
  })
})

/** The one fixed send script; recipient and text only ever arrive as argv items 1 and 2. Exported for the injection tests. */
export const SEND_SCRIPT = [
  'on run argv',
  'set theHandle to item 1 of argv',
  'set theText to item 2 of argv',
  'tell application "Messages"',
  'set theService to 1st account whose service type = iMessage',
  'set theBuddy to participant theHandle of theService',
  'send theText to theBuddy',
  'end tell',
  'end run',
] as const
export const PROBE_SCRIPT = 'tell application "Messages" to get name'
const scriptArgs = (lines: readonly string[]) => lines.flatMap((l) => ['-e', l])

class Fail extends Error {
  constructor(readonly code: ImsgError, message: string) { super(message) }
}

/** (415) 555-0100 -> +14155550100; emails lowercase; anything else (names, chat guids) -> null. */
export function normalizeHandle(raw: string): string | null {
  const t = raw.trim()
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t)) return t.toLowerCase()
  if (!/^\+?[\d\s().-]+$/.test(t)) return null
  const d = t.replace(/\D/g, '')
  if (t.startsWith('+')) return d.length >= 7 && d.length <= 15 ? `+${d}` : null
  if (d.length === 10) return `+1${d}`
  if (d.length === 11 && d[0] === '1') return `+${d}`
  return null
}

/** Apple stores ns since 2001-01-01 (seconds on very old rows). */
export const appleToMs = (d: number): number => (Math.abs(d) > 1e11 ? Math.floor(d / 1e6) : Math.floor(d) * 1000) + APPLE_EPOCH_MS

const trunc = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

type Row = Record<string, unknown>
const s = (v: unknown) => (typeof v === 'string' ? v : '')
const n = (v: unknown) => (typeof v === 'number' ? v : Number(v) || 0)

function int(v: unknown, def: number, min: number, max: number): number {
  if (v === undefined || v === null) return def
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) throw new Fail('bad_args', `Expected an integer from ${min} to ${max}`)
  return v
}
function str(v: unknown, min: number, max: number): string {
  if (typeof v !== 'string') throw new Fail('bad_args', 'Expected text')
  const t = v.trim()
  if (t.length < min || t.length > max || t.includes('\0')) throw new Fail('bad_args', `Text must be ${min}-${max} characters`)
  return t
}

// Values reach sqlite only as `.parameter set` of a hex blob cast to text: no quoting, no escaping, nothing to break out of.
const param = (name: string, v: string) => `.parameter set @${name} "CAST(X'${Buffer.from(v, 'utf8').toString('hex')}' AS TEXT)"`

const PERM = /operation not permitted|authorization denied|not authorized/i
const OPEN_ERR = /unable to open|disk i\/o/i

// ---- fixed SQL (chat.db). Integers are validated before they are interpolated; text is always a bound parameter. ----
const THREAD_COLS = `c.guid AS id, c.display_name AS name, c.style AS style,
  (SELECT group_concat(h.id, char(31)) FROM chat_handle_join chj JOIN handle h ON h.ROWID = chj.handle_id WHERE chj.chat_id = c.ROWID) AS handles,
  m.date AS date, substr(m.text, 1, 2100) AS text, CASE WHEN m.text IS NULL OR m.text = '' THEN substr(hex(m.attributedBody), 1, 16000) END AS body,
  (SELECT count(*) FROM message_attachment_join a WHERE a.message_id = m.ROWID) AS att,
  (SELECT count(*) FROM chat_message_join j2 JOIN message m2 ON m2.ROWID = j2.message_id WHERE j2.chat_id = c.ROWID AND m2.is_from_me = 0 AND m2.is_read = 0) AS unread`
const THREAD_FROM = `FROM chat c JOIN message m ON m.ROWID = (SELECT j.message_id FROM chat_message_join j JOIN message mm ON mm.ROWID = j.message_id WHERE j.chat_id = c.ROWID ORDER BY mm.date DESC, mm.ROWID DESC LIMIT 1)`
const threadsSql = (limit: number, unread: 0 | 1) => `SELECT * FROM (SELECT ${THREAD_COLS} ${THREAD_FROM}) WHERE (${unread} = 0 OR unread > 0) ORDER BY date DESC LIMIT ${limit}`
const THREAD_ONE_SQL = `SELECT * FROM (SELECT ${THREAD_COLS} ${THREAD_FROM}) WHERE id = @g`
const MSG_COLS = `m.ROWID AS id, m.date AS date, m.is_from_me AS me, substr(m.text, 1, 2100) AS text, CASE WHEN m.text IS NULL OR m.text = '' THEN substr(hex(m.attributedBody), 1, 16000) END AS body,
  h.id AS handle, (SELECT count(*) FROM message_attachment_join a WHERE a.message_id = m.ROWID) AS att,
  (SELECT c.guid FROM chat_message_join jj JOIN chat c ON c.ROWID = jj.chat_id WHERE jj.message_id = m.ROWID LIMIT 1) AS thread`
const messagesSql = (limit: number, before: number) => `SELECT ${MSG_COLS} FROM message m JOIN chat_message_join j ON j.message_id = m.ROWID LEFT JOIN handle h ON h.ROWID = m.handle_id
  WHERE j.chat_id = (SELECT ROWID FROM chat WHERE guid = @g) AND COALESCE(m.associated_message_type, 0) = 0 AND (${before} = 0 OR m.ROWID < ${before}) ORDER BY m.ROWID DESC LIMIT ${limit}`
// ponytail: blob-only rows can't be matched in SQL, so the newest 400 candidates are decoded and filtered here
const SEARCH_SQL = `SELECT ${MSG_COLS} FROM message m LEFT JOIN handle h ON h.ROWID = m.handle_id
  WHERE COALESCE(m.associated_message_type, 0) = 0 AND (instr(lower(m.text), lower(@q)) > 0 OR ((m.text IS NULL OR m.text = '') AND m.attributedBody IS NOT NULL)) ORDER BY m.ROWID DESC LIMIT 400`
const CHAT_BY_GUID_SQL = `SELECT guid FROM chat WHERE guid = @g`
const CHAT_BY_HANDLE_SQL = `SELECT c.guid AS guid FROM chat c JOIN chat_handle_join chj ON chj.chat_id = c.ROWID JOIN handle h ON h.ROWID = chj.handle_id
  WHERE h.id = @h AND c.style = 45 ORDER BY (SELECT max(m.date) FROM chat_message_join j JOIN message m ON m.ROWID = j.message_id WHERE j.chat_id = c.ROWID) DESC LIMIT 1`
// ---- AddressBook ----
const AB_ALL = `SELECT TRIM(COALESCE(r.ZFIRSTNAME, '') || ' ' || COALESCE(r.ZLASTNAME, '')) AS name, COALESCE(r.ZORGANIZATION, '') AS org, p.ZFULLNUMBER AS handle FROM ZABCDRECORD r JOIN ZABCDPHONENUMBER p ON p.ZOWNER = r.Z_PK
  UNION ALL SELECT TRIM(COALESCE(r.ZFIRSTNAME, '') || ' ' || COALESCE(r.ZLASTNAME, '')), COALESCE(r.ZORGANIZATION, ''), e.ZADDRESS FROM ZABCDRECORD r JOIN ZABCDEMAILADDRESS e ON e.ZOWNER = r.Z_PK`
const AB_FIND = `SELECT * FROM (${AB_ALL}) WHERE instr(lower(name || ' ' || org), lower(@q)) > 0`
const AB_PROBE = `SELECT 1 FROM ZABCDRECORD LIMIT 1`

export interface ImsgOpts { run?: Runner; platform?: NodeJS.Platform; home?: string; hostApp?: string }

export function createImsg(o: ImsgOpts = {}) {
  const run = o.run ?? defaultRunner
  const platform = o.platform ?? process.platform
  const home = o.home ?? homedir()
  const hostApp = o.hostApp ?? process.env['BOATHOUSE_HOST_APP'] ?? 'Boathouse'
  const chatDb = join(home, 'Library', 'Messages', 'chat.db')
  const abRoot = join(home, 'Library', 'Application Support', 'AddressBook')

  type Sess = { imm: boolean }
  const uri = (p: string) => `file:${p.replace(/[%?#\s]/g, (c) => `%${c.charCodeAt(0).toString(16).padStart(2, '0')}`)}?immutable=1`

  /** Runs one fixed query read-only; chat.db falls back once to immutable=1 when the open itself fails (WAL). */
  async function query(db: string, sql: string, params: Record<string, string>, sess: Sess, chat: boolean): Promise<Row[]> {
    const attempt = (imm: boolean) => run(SQLITE, ['-readonly', '-json', imm ? uri(db) : db, ...Object.entries(params).map(([k, v]) => param(k, v)), sql], { timeoutMs: READ_MS })
    let r = await attempt(sess.imm)
    if (r.code !== 0 && chat && !sess.imm && !PERM.test(r.stderr) && OPEN_ERR.test(r.stderr)) { sess.imm = true; r = await attempt(true) }
    if (r.code !== 0) {
      if (PERM.test(r.stderr) || (OPEN_ERR.test(r.stderr))) throw new Fail(chat ? 'no_full_disk_access' : 'no_contacts_access', chat ? 'Messages database is not readable' : 'Contacts are not readable')
      throw new Fail('not_found', /timed out/.test(r.stderr) ? 'The query timed out' : 'The query failed')
    }
    if (r.stdout.length > MAX_OUT) throw new Fail('bad_args', 'Result too large; ask for fewer')
    const t = r.stdout.trim()
    if (!t) return []
    try { return JSON.parse(t) as Row[] } catch { throw new Fail('not_found', 'Unreadable query output') }
  }
  const q = (sql: string, params: Record<string, string>, sess: Sess) => query(chatDb, sql, params, sess, true)

  // ---- contacts (optional) ----
  function abDbs(): string[] {
    const out: string[] = []
    try {
      const f = join(abRoot, 'AddressBook-v22.abcddb')
      if (existsSync(f)) out.push(f)
      for (const d of readdirSync(join(abRoot, 'Sources'))) {
        const g = join(abRoot, 'Sources', d, 'AddressBook-v22.abcddb')
        if (existsSync(g)) out.push(g)
      }
    } catch { /* no access or no Sources: contacts stay off */ }
    return out
  }
  async function abRows(sql: string, params: Record<string, string>): Promise<{ ok: boolean; rows: Row[] }> {
    let ok = false
    const rows: Row[] = []
    for (const db of abDbs()) {
      try { rows.push(...(await query(db, sql, params, { imm: false }, false))); ok = true } catch { /* one source failing is fine */ }
    }
    return { ok, rows }
  }
  const displayName = (r: Row) => s(r['name']) || s(r['org'])
  async function nameMap(): Promise<Map<string, string>> {
    const m = new Map<string, string>()
    for (const r of (await abRows(AB_ALL, {})).rows) {
      const h = normalizeHandle(s(r['handle']))
      const nm = displayName(r)
      if (h && nm && !m.has(h)) m.set(h, nm)
    }
    return m
  }
  async function findPeople(name: string): Promise<ImsgPerson[]> {
    const { ok, rows } = await abRows(AB_FIND, { q: name })
    if (!ok) throw new Fail('no_contacts_access', 'Contacts are not readable')
    const people = new Map<string, Set<string>>()
    for (const r of rows) {
      const h = normalizeHandle(s(r['handle']))
      const nm = displayName(r)
      if (h && nm) (people.get(nm) ?? people.set(nm, new Set()).get(nm)!).add(h)
    }
    return [...people].slice(0, 5).map(([nm, hs]) => ({ name: nm, handles: [...hs] }))
  }

  // ---- row mappers ----
  function textOf(r: Row): string | null {
    const t = s(r['text'])
    const raw = t || (s(r['body']) ? decodeAttributedBody(Buffer.from(s(r['body']), 'hex')) : null)
    if (raw === null) return s(r['body']) ? UNREADABLE : null
    return raw.replaceAll('￼', '').trim()
  }
  const label = (h: string, names: Map<string, string>) => names.get(normalizeHandle(h) ?? h) ?? h
  function toThread(r: Row, names: Map<string, string>): ImsgThread {
    const handles = s(r['handles']) ? s(r['handles']).split('\x1f') : []
    const isGroup = n(r['style']) === 43
    const nm = handles.map((h) => label(h, names))
    const title = s(r['name']) || (isGroup ? nm.slice(0, 3).join(', ') + (nm.length > 3 ? ` +${nm.length - 3}` : '') : (nm[0] ?? 'Unknown'))
    const text = textOf(r) ?? (n(r['att']) ? '[attachment]' : '')
    return { id: s(r['id']), title, handles, isGroup, lastAt: appleToMs(n(r['date'])), unread: n(r['unread']), last: trunc(text || (n(r['att']) ? '[attachment]' : ''), 200) }
  }
  function toMsg(r: Row, names: Map<string, string>): ImsgMsg | null {
    const att = n(r['att'])
    const t = textOf(r)
    if (t === null && !att) return null
    const me = n(r['me']) === 1
    return { id: n(r['id']), thread: s(r['thread']), fromMe: me, sender: me ? 'Me' : label(s(r['handle']) || 'Unknown', names), at: appleToMs(n(r['date'])), text: trunc(t ?? '', 2000), attachments: att }
  }

  async function resolveThread(t: string, sess: Sess): Promise<string> {
    if ((await q(CHAT_BY_GUID_SQL, { g: t }, sess))[0]) return t
    const byHandle = async (h: string) => s((await q(CHAT_BY_HANDLE_SQL, { h }, sess))[0]?.['guid'])
    const direct = normalizeHandle(t)
    if (direct) { const g = await byHandle(direct); if (g) return g }
    else {
      let people: ImsgPerson[] = []
      try { people = await findPeople(t) } catch { /* contacts off: name lookup impossible */ }
      const exact = people.filter((p) => p.name.toLowerCase() === t.toLowerCase())
      for (const p of exact.length ? exact : people) for (const h of p.handles) { const g = await byHandle(h); if (g) return g }
    }
    throw new Fail('not_found', 'No matching conversation')
  }

  // ---- ops ----
  async function threads(a: Record<string, unknown>) {
    const limit = int(a['limit'], 10, 1, 30)
    if (a['unread'] !== undefined && typeof a['unread'] !== 'boolean') throw new Fail('bad_args', 'unread must be true or false')
    const sess = { imm: false }
    const rows = await q(threadsSql(limit, a['unread'] ? 1 : 0), {}, sess)
    const names = await nameMap()
    return { threads: rows.map((r) => toThread(r, names)), ...(sess.imm && { stale: true }) }
  }
  async function messages(a: Record<string, unknown>) {
    const thread = str(a['thread'], 1, 200)
    const limit = int(a['limit'], 20, 1, 50)
    const before = int(a['before'], 0, 1, Number.MAX_SAFE_INTEGER)
    const sess = { imm: false }
    const guid = await resolveThread(thread, sess)
    const names = await nameMap()
    const t = (await q(THREAD_ONE_SQL, { g: guid }, sess))[0]
    if (!t) throw new Fail('not_found', 'No matching conversation')
    const rows = await q(messagesSql(limit, before), { g: guid }, sess)
    const msgs = rows.map((r) => toMsg(r, names)).filter((m): m is ImsgMsg => !!m).reverse()
    return { thread: toThread(t, names), messages: msgs, ...(sess.imm && { stale: true }) }
  }
  async function search(a: Record<string, unknown>) {
    const query_ = str(a['query'], 2, 100)
    const limit = int(a['limit'], 10, 1, 20)
    const sess = { imm: false }
    const rows = await q(SEARCH_SQL, { q: query_ }, sess)
    const names = await nameMap()
    const needle = query_.toLowerCase()
    const hits = rows.map((r) => toMsg(r, names)).filter((m): m is ImsgMsg => !!m && m.text.toLowerCase().includes(needle)).slice(0, limit)
    return { hits, ...(sess.imm && { stale: true }) }
  }
  async function status(a: Record<string, unknown>): Promise<ImsgStatus> {
    const sess = { imm: false }
    let fullDiskAccess = true
    try { await q('SELECT 1 FROM message LIMIT 1', {}, sess) } catch (e) { if (e instanceof Fail) fullDiskAccess = false; else throw e }
    let contacts = false
    for (const db of abDbs()) { try { await query(db, AB_PROBE, {}, { imm: false }, false); contacts = true; break } catch { /* try next */ } }
    let automation: ImsgStatus['automation'] = 'unknown'
    if (a['check'] === true) {
      const r = await run(OSASCRIPT, scriptArgs([PROBE_SCRIPT]), { timeoutMs: SEND_MS })
      automation = r.code === 0 ? true : /-1743|not authorized/i.test(r.stderr) ? false : 'unknown'
    }
    return { fullDiskAccess, automation, contacts, hostApp }
  }
  async function send(a: Record<string, unknown>) {
    if (typeof a['to'] !== 'string' || typeof a['text'] !== 'string') throw new Fail('bad_args', 'to and text are required')
    const to = normalizeHandle(a['to'])
    if (!to || to.startsWith('-')) throw new Fail('bad_args', 'Only a single phone number or email can be texted (no group chats)')
    const text = a['text'].replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/g, '')
    if (!text.trim() || text.length > 4000) throw new Fail('bad_args', 'Text must be 1-4000 characters')
    // `--` ends osascript's options: without it an argument like "-e..." would be read as more script source.
    const r = await run(OSASCRIPT, [...scriptArgs(SEND_SCRIPT), '--', to, text], { timeoutMs: SEND_MS })
    if (r.code !== 0) {
      if (/-1743|not authorized/i.test(r.stderr)) throw new Fail('no_automation', 'Automation access to Messages is not allowed')
      throw new Fail('send_failed', /timed out/.test(r.stderr) ? 'Sending timed out' : 'Messages could not send the text')
    }
    return { sent: true }
  }

  return {
    async handle(op: ImsgOp, args: Record<string, unknown>): Promise<ImsgResult> {
      if (platform !== 'darwin') return { ok: false, code: 'not_macos', message: 'Messages is only available on macOS' }
      const a = args && typeof args === 'object' ? args : {}
      try {
        switch (op) {
          case 'status': return { ok: true, data: await status(a) }
          case 'threads': return { ok: true, data: await threads(a) }
          case 'messages': return { ok: true, data: await messages(a) }
          case 'search': return { ok: true, data: await search(a) }
          case 'contacts': return { ok: true, data: { people: await findPeople(str(a['name'], 1, 100)) } }
          case 'send': return { ok: true, data: await send(a) }
          default: return { ok: false, code: 'bad_args', message: 'Unknown operation' }
        }
      } catch (e) {
        if (e instanceof Fail) return { ok: false, code: e.code, message: e.message }
        return { ok: false, code: 'bad_args', message: 'Unexpected error' } // never echo e.message: it could carry content
      }
    },
  }
}
export type Imsg = ReturnType<typeof createImsg>
