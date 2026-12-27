/**
 * Backup watch: looks at the off-site backups of a hosted Tabs server from outside that server, once an hour, and pings a health check only when all is well.
 * Silence is the alarm. The health check emails the owner when pings stop, so a dead server, a dead Worker, a refused bucket and a bad backup all end the same way.
 * It holds no passphrase, so it cannot tell a real backup from junk of the right shape: the restore drill does that, on the server.
 * README.md has the bucket layout it expects.
 */
import rules from './rules.json'

export interface Stored { key: string; size: number; uploaded: Date }
export interface Page { objects: Stored[]; truncated: boolean; cursor?: string }
/** The part of an R2 bucket this may touch. Cloudflare has no read-only binding, so this type is what keeps put and delete out. */
export interface Bucket { list(o: { cursor?: string }): Promise<Page>; get(key: string): Promise<{ text(): Promise<string> } | null> }
export interface Env { BUCKET: Bucket; /** A secret: whoever has it can report that all is well. */ PING_URL?: string; /** What the bucket should hold, in GB of 1,000,000,000 bytes. */ EXPECTED_GB?: string }

/** `<set>/done/<any name>.json`, written last: how many files the set then holds, and their size as stored, without the notes in `done/`. A set without one is still being uploaded. */
export interface Done { v: 1; /** When the backup was taken, not uploaded. */ taken: string; objects: number; bytes: number }
/** `DRILL_KEY`, written after each restore drill, also a failed one. */
export interface Drill { v: 1; ok: boolean; at: string }

const HOUR = 3_600_000, DAY = 24 * HOUR, GB = 1e9
/** Per folder: how long the store must keep a file, and when it deletes it. The same numbers as the bucket's own rules, which setup.mjs prints. */
export const RULES: Record<string, { lockDays?: number; deleteDays?: number }> = rules
/** The folders that hold sets. */
const SETS = ['w/', 'm/']
export const DRILL_KEY = 'live/drill.json'
/** Backups run every 6 hours; the rest is time to upload one. */
export const BACKUP_MAX = 8 * HOUR
export const DRILL_MAX = 8 * DAY
/** The store deletes a file up to a day after its time, sometimes later. */
export const LATE = 2 * DAY
export const SIZE_MAX = 1.5
/** How many finished backups to look at before giving up. */
const TRIES = 20
const SMALL = 64 * 1024

/** Swapped by tests. */
export const deps = { fetch: (u: string, init: RequestInit): Promise<Response> => fetch(u, init), now: (): number => Date.now() }

const long = (ms: number): string => (ms < 2 * DAY ? `${(ms / HOUR).toFixed(1)} hours` : `${(ms / DAY).toFixed(1)} days`)
const gb = (bytes: number): string => `${(bytes / GB).toFixed(1)} GB`

/** Every file, a page at a time. A list that stops part way is an error: what was not seen must not pass. */
async function* pages(bucket: Bucket): AsyncGenerator<Stored[]> {
  for (let cursor: string | undefined; ;) {
    const p = await bucket.list(cursor === undefined ? {} : { cursor })
    yield p.objects
    if (p.truncated === false) return
    if (!p.cursor || p.cursor === cursor) throw new Error('The store did not list the whole bucket.')
    cursor = p.cursor
  }
}

/** A small JSON object, or undefined when it is not one. A store error is thrown. */
async function read(bucket: Bucket, o: Stored): Promise<Record<string, unknown> | undefined> {
  if (!(o.size <= SMALL)) return
  const text = await (await bucket.get(o.key))?.text()
  try {
    const v: unknown = JSON.parse(text ?? '')
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : undefined
  } catch { return }
}
/** Both the store and the server must say it is recent: the server can be wrong about the time, and an old backup can be uploaded late. */
const ageOf = (now: number, o: Stored, stated: unknown): number => now - Math.min(o.uploaded.getTime(), typeof stated === 'string' ? Date.parse(stated) : NaN)

/** The age of the backup that `done` finishes, or undefined when part of it is missing. Files that came later belong to a later backup and do not make up for one. */
async function complete(bucket: Bucket, now: number, done: Stored, set: Stored[]): Promise<number | undefined> {
  const d = await read(bucket, done)
  if (d?.v !== 1 || !Number.isSafeInteger(d.objects) || !Number.isSafeInteger(d.bytes) || (d.objects as number) < 1) return
  let objects = 0, bytes = 0
  for (const o of set) if (o.uploaded <= done.uploaded) { objects++; bytes += o.size }
  const age = ageOf(now, done, d.taken)
  return objects >= (d.objects as number) && bytes >= (d.bytes as number) && !Number.isNaN(age) ? age : undefined
}

/** Reads only. Limits are written as `!(x < limit)`, so a time or size that is not a number fails too. */
export async function check(env: Env): Promise<{ problems: string[]; summary: string }> {
  const now = deps.now(), problems: string[] = []
  const sets = new Map<string, Stored[]>(), dones: { o: Stored; set: string }[] = [], late = new Map<string, { n: number; first: Stored }>(), strays: string[] = []
  let files = 0, bytes = 0, drill: Stored | undefined
  // Files of one set come together, so the names are taken apart only when the set changes: the free plan allows little processor time.
  let folder = '', rule: (typeof RULES)[string] | undefined, set = '', own: Stored[] = []
  for await (const page of pages(env.BUCKET)) for (const o of page) {
    files++
    bytes += o.size
    if (!set || !o.key.startsWith(set)) {
      folder = o.key.slice(0, o.key.indexOf('/') + 1)
      rule = RULES[folder]
      set = SETS.includes(folder) ? o.key.slice(0, o.key.indexOf('/', folder.length) + 1) : ''
      if (set) sets.set(set, own = sets.get(set) ?? [])
    }
    if (!rule) { strays.push(o.key); continue }
    if (rule.deleteDays && !(now - o.uploaded.getTime() < rule.deleteDays * DAY + LATE)) {
      const l = late.get(folder)
      if (l) l.n++
      else late.set(folder, { n: 1, first: o })
    }
    if (o.key === DRILL_KEY) drill = o
    if (set) o.key.startsWith('done/', set.length) ? dones.push({ o, set }) : own.push(o)
  }

  // Newest first by the store's clock. Whatever comes after an upload that is itself too old is older still.
  let best: { age: number; set: string } | undefined, broken = 0
  dones.sort((a, b) => b.o.uploaded.getTime() - a.o.uploaded.getTime())
  for (const { o, set } of dones.slice(0, TRIES)) {
    const age = await complete(env.BUCKET, now, o, sets.get(set) ?? [])
    if (age === undefined) broken++
    else if (!best || age < best.age) best = { age, set }
    if (best && (best.age < BACKUP_MAX || !(now - o.uploaded.getTime() < BACKUP_MAX))) break
  }
  if (!best) problems.push(broken ? `Parts are missing from the newest ${broken === 1 ? 'backup' : `${broken} backups`}, and no complete one was found.` : 'There is no finished backup.')
  else if (!(best.age < BACKUP_MAX)) problems.push(`The newest complete backup is ${long(best.age)} old. The limit is ${long(BACKUP_MAX)}.${broken ? ' Parts are missing from a newer one.' : ''}`)

  const d = drill && await read(env.BUCKET, drill)
  const drillAge = drill && d ? ageOf(now, drill, d.at) : NaN
  if (!drill) problems.push('There is no restore drill on record.')
  else if (d?.v !== 1 || Number.isNaN(drillAge)) problems.push('The record of the last restore drill cannot be read.')
  else if (d.ok !== true) problems.push('The last restore drill failed.')
  else if (!(drillAge < DRILL_MAX)) problems.push(`The last restore drill is ${long(drillAge)} old. The limit is ${long(DRILL_MAX)}.`)

  for (const [folder, { n, first }] of late) problems.push(`${n} file${n === 1 ? '' : 's'} in ${folder} should have been deleted after ${RULES[folder]!.deleteDays} days, such as ${first.key}. Check the bucket's delete rules.`)
  if (strays.length) problems.push(`${strays.length} file${strays.length === 1 ? '' : 's'} in no known folder, such as ${strays[0]}. No rule deletes them.`)

  if (!/^https:\/\/\S+$/.test(env.PING_URL ?? '')) problems.push('PING_URL must be an https address.')
  const expected = Number(env.EXPECTED_GB) * GB
  if (!(expected > 0 && Number.isFinite(expected))) problems.push('EXPECTED_GB must be a number above 0.')
  else if (!(bytes < expected * SIZE_MAX)) problems.push(`The bucket holds ${gb(bytes)}. Expected about ${gb(expected)}, and at most ${SIZE_MAX} times that.`)

  return { problems, summary: `${files} files, ${gb(bytes)}.${best ? ` Newest complete backup: ${best.set}, ${long(best.age)} old.` : ''}${Number.isNaN(drillAge) ? '' : ` Restore drill: ${long(drillAge)} ago.`}` }
}

/** healthchecks.io answers 200 also when it has no such check or ignored the ping, and says so only in the text. */
const REFUSED = /not found|rate limited/i

/** The start of an answer: all that is needed, however long the rest is. */
async function start(r: Response): Promise<string> {
  const reader = r.body?.getReader(), utf8 = new TextDecoder()
  let text = ''
  while (reader && text.length < 1000) {
    const { done, value } = await reader.read()
    if (done) break
    text += utf8.decode(value, { stream: true })
  }
  await reader?.cancel()
  return text
}

/** Errors never name the address: it is a secret, and errors go to the log. So of the answer's text they repeat only the words looked for. */
async function ping(url: string): Promise<void> {
  let why = 'no answer'
  try {
    // A redirect is not an answer from the health check, so it is not followed.
    const r = await deps.fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(20_000) })
    const refused = r.ok ? REFUSED.exec(await start(r))?.[0].toLowerCase() : undefined
    if (r.ok && !refused) return
    why = `it answered ${r.status}${refused ? `, "${refused}"` : ''}`
  } catch { /* no answer, or only part of one */ }
  throw new Error(`All is well with the backups, but the health check could not be told: ${why}.`)
}

/** No `fetch` handler: there is no page to visit. A run that throws is marked as failed in Cloudflare's log, with the reason, and has pinged nothing. */
export default {
  async scheduled(_e: unknown, env: Env): Promise<void> {
    const { problems, summary } = await check(env)
    if (problems.length) throw new Error(`No ping sent. ${problems.join(' ')} (${summary})`)
    await ping(env.PING_URL!)
    console.log(`Pinged. ${summary}`)
  },
}
