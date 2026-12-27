import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import * as entry from './index.js'
import worker, { BACKUP_MAX, check, deps, DRILL_KEY, DRILL_MAX, LATE, RULES, type Bucket, type Done, type Drill, type Env } from './worker.js'

const HOUR = 3_600_000, DAY = 24 * HOUR, MB = 1e6
const NOW = Date.parse('2026-06-17T12:23:00Z')
const PING = 'https://ping.invalid/not-a-real-check'
const real = { ...deps }
let pings: string[], inits: RequestInit[], answer: (init: RequestInit) => Promise<Response>, logs: string[]
const log = console.log

beforeEach(() => {
  pings = []
  inits = []
  logs = []
  answer = async () => new Response('OK')
  deps.now = () => NOW
  deps.fetch = (u, init) => { pings.push(u); inits.push(init); return answer(init) }
  console.log = (s) => { logs.push(String(s)) }
})
afterEach(() => { Object.assign(deps, real); console.log = log })

interface File { size: number; at: number; text?: string }
type Files = Map<string, File>
/** Stands in for R2: sorted keys, at most 1,000 a page. Anything but reading throws. */
function bucket(files: Files, { fail }: { fail?: (call: string, n: number) => void } = {}): { calls: string[]; b: Bucket } {
  const calls: string[] = []
  const called = (what: string): void => { calls.push(what); fail?.(what, calls.length) }
  const b: Bucket = {
    async list({ cursor }) {
      called('list')
      const keys = [...files.keys()].sort(), from = cursor ? Number(cursor) : 0, truncated = from + 1000 < keys.length
      return { objects: keys.slice(from, from + 1000).map((key) => ({ key, size: files.get(key)!.size, uploaded: new Date(files.get(key)!.at) })), truncated, ...(truncated ? { cursor: String(from + 1000) } : {}) }
    },
    async get(key) {
      called(`get ${key}`)
      const f = files.get(key)
      return f ? { text: async () => f.text ?? '' } : null
    },
  }
  return { calls, b: new Proxy(b, { get: (t, k) => { if (k === 'list' || k === 'get') return t[k]; throw new Error(`The bucket was asked to ${String(k)}`) } }) }
}

const ago = (hours: number): number => NOW - hours * HOUR
const json = (files: Files, key: string, at: number, v: unknown): void => { const text = JSON.stringify(v); files.set(key, { size: text.length, at, text }) }
const doneKey = (set: string, hours: number): string => `${set}done/${hours}.json`
/** Adds a backup to a set the way the server would: files first, the note that it is finished last. */
function backup(files: Files, set: string, hours: number, { n = 3, taken = hours, note = {} }: { n?: number; taken?: number; note?: Partial<Record<keyof Done, unknown>> } = {}): void {
  for (let i = 0; i < n; i++) files.set(`${set}objects/${hours}-${i}.bin`, { size: 10 * MB, at: ago(hours + 0.2) })
  files.set(`${set}snapshots/${hours}.bin`, { size: 1000, at: ago(hours + 0.1) })
  const own = [...files].filter(([k]) => k.startsWith(set) && !k.startsWith(`${set}done/`)).map(([, f]) => f)
  json(files, doneKey(set, hours), ago(hours), { v: 1, taken: new Date(ago(taken)).toISOString(), objects: own.length, bytes: own.reduce((s, f) => s + f.size, 0), ...note } satisfies Record<keyof Done, unknown>)
}
const drill = (files: Files, hours: number, d: Partial<Record<keyof Drill, unknown>> = {}): void => json(files, DRILL_KEY, ago(hours), { v: 1, ok: true, at: new Date(ago(hours)).toISOString(), ...d })
const WEEK = 'w/2026-W25/'
function healthy(): Files {
  const files: Files = new Map()
  backup(files, 'm/2026-05/', 40 * 24)
  backup(files, 'w/2026-W24/', 9 * 24)
  backup(files, WEEK, 8.5)
  backup(files, WEEK, 2.5)
  files.set('locktest/2026-W25', { size: 1, at: ago(30) })
  json(files, 'live/server.json', ago(24 * 365), { v: 1 })
  drill(files, 3 * 24)
  return files
}
const envOf = (b: Bucket, e: Partial<Env> = {}): Env => ({ BUCKET: b, PING_URL: PING, EXPECTED_GB: '0.2', ...e })
const run = (files: Files, e?: Partial<Env>): Promise<void> => worker.scheduled({}, envOf(bucket(files).b, e))
/** The run fails for this one reason, and nothing was pinged. */
async function refuses(files: Files, why: RegExp, e?: Partial<Env>): Promise<void> {
  const { problems } = await check(envOf(bucket(files).b, e))
  assert.equal(problems.length, 1, problems.join('\n'))
  assert.match(problems[0]!, why)
  await assert.rejects(run(files, e), why)
  assert.deepEqual(pings, [])
}

test('a fresh, complete backup is pinged once', async () => {
  const s = bucket(healthy())
  await worker.scheduled({}, envOf(s.b))
  assert.deepEqual(pings, [PING])
  assert.deepEqual(s.calls, ['list', `get ${doneKey(WEEK, 2.5)}`, `get ${DRILL_KEY}`])
  assert.match(logs[0]!, /^Pinged\. .*w\/2026-W25\/, 2\.5 hours old.*3\.0 days ago/)
})

test('a monthly set counts as a backup too', async () => {
  const files = healthy()
  for (const k of files.keys()) if (k.startsWith(WEEK)) files.delete(k)
  backup(files, 'm/2026-06/', 1)
  await run(files)
  assert.equal(pings.length, 1)
})

test('a set outside the two backup folders is not one: nothing locks it there', async () => {
  const files = healthy()
  for (const k of files.keys()) if (k.startsWith(WEEK)) files.delete(k)
  backup(files, 'live/2026-W25/', 1)
  await refuses(files, /newest complete backup is 9\.0 days old/)
})

test('a stale backup is not', async () => {
  const files = healthy()
  files.delete(doneKey(WEEK, 2.5))
  for (const k of files.keys()) if (k.includes('/2.5')) files.delete(k)
  await refuses(files, /newest complete backup is 8\.5 hours old/)
})

test('the limit itself is too old, and a minute before it is not', async () => {
  const at = (hours: number): Files => { const f = healthy(); for (const k of f.keys()) if (k.startsWith(WEEK)) f.delete(k); backup(f, WEEK, hours); return f }
  await refuses(at(BACKUP_MAX / HOUR), /backup is 8\.0 hours old/)
  await run(at(BACKUP_MAX / HOUR - 1 / 60))
  assert.equal(pings.length, 1)
})

test('an old backup that was uploaded late is still old', async () => {
  const files = healthy()
  backup(files, 'w/2026-W26/', 0.5, { taken: 70 })
  await run(files) // the one before it is fresh
  assert.equal(pings.length, 1)
  pings = []
  for (const k of files.keys()) if (k.startsWith(WEEK)) files.delete(k)
  await refuses(files, /backup is 2\.9 days old/)
})

test('a server clock that is ahead does not make a backup newer', async () => {
  const files = healthy()
  for (const k of files.keys()) if (k.startsWith(WEEK)) files.delete(k)
  backup(files, WEEK, 9, { taken: -500 })
  await refuses(files, /backup is 9\.0 hours old/)
})

test('a half-uploaded set is not a backup', async () => {
  const files = healthy()
  for (const k of files.keys()) if (k.startsWith(WEEK)) files.delete(k)
  backup(files, WEEK, 1)
  const whole = new Map(files)

  files.delete(doneKey(WEEK, 1)) // still uploading
  await refuses(files, /newest complete backup is 9\.0 days old/)

  files.set(doneKey(WEEK, 1), whole.get(doneKey(WEEK, 1))!) // finished, but a file is gone
  files.delete(`${WEEK}objects/1-1.bin`)
  await refuses(files, /9\.0 days old.*Parts are missing from a newer one/)

  files.set(`${WEEK}objects/1-1.bin`, { size: 9 * MB, at: ago(1.2) }) // or cut short
  await refuses(files, /Parts are missing from a newer one/)

  files.delete(`${WEEK}objects/1-1.bin`) // or gone, with another large enough to hide it
  files.set(`${WEEK}objects/1-0.bin`, { size: 90 * MB, at: ago(1.2) })
  await refuses(files, /Parts are missing from a newer one/)
  files.set(`${WEEK}objects/1-0.bin`, whole.get(`${WEEK}objects/1-0.bin`)!)

  files.set(`${WEEK}objects/1-1.bin`, whole.get(`${WEEK}objects/1-1.bin`)!)
  await run(files)
  assert.equal(pings.length, 1)
})

test('files that came after a backup do not stand in for ones it lost', async () => {
  const files = healthy()
  files.delete(`${WEEK}objects/2.5-1.bin`)
  for (let i = 0; i < 5; i++) files.set(`${WEEK}objects/later-${i}.bin`, { size: 10 * MB, at: ago(0.1) })
  await refuses(files, /8\.5 hours old.*Parts are missing/)
})

test('a set being uploaded does not hide the finished one before it', async () => {
  const files = healthy()
  backup(files, 'w/2026-W26/', 0.2)
  files.delete('w/2026-W26/objects/0.2-0.bin')
  await run(files)
  assert.equal(pings.length, 1)
})

test('a note that cannot be trusted finishes nothing', async () => {
  for (const note of [{ objects: 0 }, { objects: '1' }, { objects: -1 }, { bytes: undefined }, { bytes: 'NaN' }, { taken: 'yesterday' }, { taken: undefined }, { taken: NOW }, { v: 2 }]) {
    const files = healthy()
    for (const k of files.keys()) if (/^[wm]\//.test(k)) files.delete(k)
    backup(files, WEEK, 1, { note })
    await refuses(files, /Parts are missing from the newest backup, and no complete one was found/)
  }
  for (const text of ['', '{', 'null', '1', '[]']) {
    const files = healthy()
    files.set(doneKey(WEEK, 2.5), { size: text.length, at: ago(2.5), text })
    await refuses(files, /8\.5 hours old.*Parts are missing/)
  }
})

test('a huge note is not read, and many bad ones do not keep it busy', async () => {
  const files = healthy(), key = doneKey(WEEK, 2.5)
  files.get(key)!.size = 50 * MB
  const s = bucket(files)
  assert.match((await check(envOf(s.b))).problems.join(), /Parts are missing/)
  assert.ok(!s.calls.includes(`get ${key}`))

  for (let i = 0; i < 500; i++) files.set(`${WEEK}done/junk-${i}.json`, { size: 1, at: ago(0.1), text: '{' })
  const many = bucket(files)
  assert.match((await check(envOf(many.b))).problems.join(), /newest 20 backups/)
  assert.equal(many.calls.filter((c) => c.startsWith('get w/')).length, 20)
})

test('an empty bucket is not a pass', async () => {
  await assert.rejects(run(new Map()), /There is no finished backup.*no restore drill/)
  assert.deepEqual(pings, [])
})

test('a file older than its rule means the delete rules do not work', async () => {
  const cases: [string, number][] = [['w/2026-W18/objects/a.bin', 42], ['m/2025-11/objects/a.bin', 200], ['locktest/2026-W24', 2]]
  assert.deepEqual(cases.map(([k, days]) => [k.slice(0, k.indexOf('/') + 1), days]), Object.entries(RULES).flatMap(([k, r]) => (r.deleteDays ? [[k, r.deleteDays]] : [])))
  for (const [key, days] of cases) {
    pings = []
    const at = NOW - days * DAY - LATE
    const files = healthy()
    files.set(key, { size: 1, at: at + 60_000 }) // the store may take a while
    await run(files)
    assert.equal(pings.length, 1, key)
    pings = []
    files.set(key, { size: 1, at })
    await refuses(files, new RegExp(`1 file in ${key.slice(0, key.indexOf('/') + 1)} should have been deleted after ${days} days`))
  }
})

test('the live folder has no age limit, and a file in no known folder is reported', async () => {
  const files = healthy()
  files.set('live/server.json', { size: 1, at: ago(24 * 2000) })
  await run(files)
  assert.equal(pings.length, 1)
  for (const key of ['other/file', 'loose', 'W/2026-W25/x', '/w/x']) {
    pings = []
    await refuses(new Map([...healthy(), [key, { size: 1, at: NOW }]]), /1 file in no known folder/)
  }
})

test('a bucket much larger than expected is reported', async () => {
  const files = healthy()
  files.set(`${WEEK}big.bin`, { size: 0, at: ago(0.1) })
  const now = [...files.values()].reduce((s, f) => s + f.size, 0)
  files.get(`${WEEK}big.bin`)!.size = 300 * MB - now
  await refuses(files, /The bucket holds 0\.3 GB\. Expected about 0\.2 GB/)
  files.get(`${WEEK}big.bin`)!.size -= 1
  await run(files)
  assert.equal(pings.length, 1)
})

test('without an expected size or an address it never passes', async () => {
  for (const EXPECTED_GB of [undefined, '', '0', '-5', 'lots', 'Infinity', 'NaN']) await refuses(healthy(), /EXPECTED_GB/, { EXPECTED_GB })
  for (const PING_URL of [undefined, '', 'http://ping.invalid/x', 'not an address']) await refuses(healthy(), /PING_URL/, { PING_URL })
})

test('the restore drill must be there, recent and passed', async () => {
  const none = healthy()
  none.delete(DRILL_KEY)
  await refuses(none, /no restore drill on record/)
  const at = (hours: number, d?: Parameters<typeof drill>[2]): Files => { const f = healthy(); drill(f, hours, d); return f }
  await refuses(at(DRILL_MAX / HOUR), /restore drill is 8\.0 days old/)
  await refuses(at(1, { ok: false }), /last restore drill failed/)
  await refuses(at(1, { ok: 'true' }), /last restore drill failed/)
  await refuses(at(1, { at: new Date(NOW - 20 * DAY).toISOString() }), /restore drill is 20\.0 days old/)
  await refuses(at(1, { at: 'last week' }), /cannot be read/)
  await refuses(at(1, { v: 2 }), /cannot be read/)
  await run(at(DRILL_MAX / HOUR - 0.1))
  assert.equal(pings.length, 1)
})

test('more than 1,000 files: every page is read', async () => {
  const files = healthy()
  for (let i = 0; i < 2500; i++) files.set(`m/2026-05/objects/${String(i).padStart(5, '0')}.bin`, { size: 10, at: ago(40 * 24 - 1) })
  const s = bucket(files)
  await worker.scheduled({}, envOf(s.b))
  assert.equal(s.calls.filter((c) => c === 'list').length, 3)
  assert.equal(pings.length, 1)
  pings = []

  // The newest backup is on the last page, and so is what is wrong with it.
  files.delete(`${WEEK}objects/2.5-2.bin`)
  await refuses(files, /8\.5 hours old/)
  files.set(`${WEEK}objects/2.5-2.bin`, { size: 10 * MB, at: ago(2.7) })
  files.set('w/zz/objects/old.bin', { size: 1, at: NOW - 60 * DAY })
  await refuses(files, /should have been deleted/)
})

test('one set of more than 1,000 files is counted across pages', async () => {
  const files = healthy()
  backup(files, 'w/2026-W26/', 1, { n: 1500 })
  const e = { EXPECTED_GB: '20' }
  await run(files, e)
  assert.match(logs[0]!, /w\/2026-W26\/, 1\.0 hours old/)
  pings = []
  for (const k of files.keys()) if (k.startsWith(WEEK)) files.delete(k)
  files.delete('w/2026-W26/objects/1-999.bin')
  await refuses(files, /9\.0 days old.*Parts are missing/, e)
})

test('a store error is not a pass, whichever call it hits', async () => {
  const files = healthy()
  for (let i = 0; i < 1500; i++) files.set(`m/2026-05/objects/${i}.bin`, { size: 10, at: ago(40 * 24 - 1) })
  const whole = bucket(files)
  await worker.scheduled({}, envOf(whole.b))
  assert.equal(whole.calls.length, 4) // two pages, the note, the drill
  pings = []
  for (let at = 1; at <= whole.calls.length; at++) {
    const s = bucket(files, { fail: (_c, n) => { if (n === at) throw new Error('store: internal error (10001)') } })
    await assert.rejects(worker.scheduled({}, envOf(s.b)), /store: internal error/, whole.calls[at - 1])
    assert.deepEqual(pings, [])
  }
})

test('a list that stops part way is an error', async () => {
  const { b } = bucket(healthy())
  const page = await b.list({})
  const bad: { truncated: boolean; cursor?: string }[] = [{ truncated: true }, { truncated: true, cursor: '' }, { truncated: true, cursor: 'same' }, { truncated: undefined as unknown as boolean }]
  for (const p of bad) {
    await assert.rejects(worker.scheduled({}, envOf({ list: async () => ({ objects: page.objects, ...p }), get: (k) => b.get(k) })), /did not list the whole bucket/)
  }
  assert.deepEqual(pings, [])
})

test('a ping that is not accepted fails the run without naming the address', async () => {
  for (const a of [async () => new Response('no', { status: 404 }), async () => new Response(null, { status: 302, headers: { location: 'https://ping.invalid/login' } }), async () => { throw new TypeError(`fetch failed: ${PING}`) }]) {
    answer = a
    await assert.rejects(run(healthy()), (e: Error) => /could not be told/.test(e.message) && !e.message.includes('ping.invalid'))
  }
  assert.equal(pings.length, 3)
  assert.deepEqual(logs, [])
})

test('an answer of 200 that says the ping did not count fails the run', async () => {
  // What healthchecks.io answers for an address with a typo or of a deleted check, and for too many pings.
  for (const said of ['not found', 'rate limited']) {
    answer = async () => new Response(`OK (${said})`)
    await assert.rejects(run(healthy()), (e: Error) => e.message.includes(`could not be told: it answered 200, "${said}"`) && !e.message.includes('ping.invalid'))
  }
  // The text can arrive in pieces, and can hold the address.
  answer = async () => new Response(new ReadableStream({ start(c) { for (const part of [`${PING}: Not `, 'Found']) c.enqueue(new TextEncoder().encode(part)); c.close() } }))
  await assert.rejects(run(healthy()), (e: Error) => /it answered 200, "not found"/.test(e.message) && !e.message.includes('ping.invalid'))
  assert.equal(pings.length, 3)
  assert.deepEqual(logs, [])
})

test('any other 200 counts, with or without text, and only the start of a long one is read', async () => {
  let sent = 0, stopped = false
  const endless = new ReadableStream({ pull(c) { sent++; c.enqueue(new Uint8Array(500).fill(97)) }, cancel() { stopped = true } })
  for (const r of [new Response('OK'), new Response(null, { status: 204 }), new Response('{"ok":true}'), new Response(endless)]) {
    answer = async () => r
    await run(healthy())
  }
  assert.equal(logs.length, 4)
  assert.ok(sent < 10, String(sent))
  assert.ok(stopped)
})

test('redirects are not followed, and a health check that hangs is given up on', async (t) => {
  const limits: number[] = [], giveUp = new AbortController()
  t.mock.method(AbortSignal, 'timeout', (ms: number) => { limits.push(ms); return giveUp.signal })
  await run(healthy())
  assert.equal(inits[0]!.redirect, 'manual')
  assert.equal(inits[0]!.signal, giveUp.signal)
  assert.deepEqual(limits, [20_000])
  logs = []

  // It stops part way through its answer: the start of it is not enough to pass.
  answer = async ({ signal }) => new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('OK')); signal!.addEventListener('abort', () => c.error(signal!.reason)) } }))
  const hung = assert.rejects(run(healthy()), /could not be told: no answer/)
  setTimeout(() => giveUp.abort(), 20)
  await hung
  assert.deepEqual(logs, [])
})

test('the entry has a timer and no page', () => {
  assert.deepEqual(Object.keys(entry), ['default'])
  assert.deepEqual(Object.keys(entry.default), ['scheduled'])
})
