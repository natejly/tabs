import { randomUUID } from 'node:crypto'
import { queryRegex, searchContents, type SearchHit, type SearchOpts } from './filesearch.js'

/**
 * Content search as a job (T3's 250 ms budget): the first answer comes within FIRST_MS with whatever was found so far, and the search keeps filling in the background; the caller asks again
 * with the job id and how many hits it already has. A job lives JOB_TTL after its last ask; at most MAX_JOBS run, the oldest is cancelled first.
 */
export const FIRST_MS = 250, JOB_TTL = 2 * 60_000, MAX_JOBS = 8
export interface GrepSlice { job: string; hits: SearchHit[]; next: number; files: number; truncated: boolean; done: boolean; error?: string }
interface Job { id: string; owner: string; hits: SearchHit[]; files: number; truncated: boolean; done: boolean; error?: string; abort: { aborted: boolean }; wake: (() => void)[]; last: number; ttl?: NodeJS.Timeout }
const jobs = new Map<string, Job>()
const touch = (j: Job): void => { j.last = Date.now(); clearTimeout(j.ttl); j.ttl = setTimeout(() => stop(j.id), JOB_TTL); j.ttl.unref() }
const stop = (id: string): void => { const j = jobs.get(id); if (!j) return; j.abort.aborted = true; clearTimeout(j.ttl); jobs.delete(id) }

/** Wait until the job has more than `since` hits or ends, at most `ms`. */
const settle = (j: Job, since: number, ms: number): Promise<void> => new Promise((ok) => {
  if (j.done || j.hits.length > since) return ok()
  const t = setTimeout(done, ms)
  function done(): void { clearTimeout(t); ok() }
  j.wake.push(done)
})
const slice = (j: Job, since: number): GrepSlice => ({ job: j.id, hits: j.hits.slice(since), next: j.hits.length, files: j.files, truncated: j.truncated, done: j.done, ...(j.error ? { error: j.error } : {}) })

/** Start a search for `owner` (a session id). */
export async function startGrep(owner: string, cwd: string, q: string, o: SearchOpts, firstMs = FIRST_MS): Promise<GrepSlice> {
  queryRegex(q, o) // a pattern that is not a regex answers at once with its 400, before any job exists
  const mine = [...jobs.values()].filter((j) => j.owner === owner)
  for (const j of mine) stop(j.id) // a new search replaces the owner's earlier one
  while (jobs.size >= MAX_JOBS) stop(jobs.keys().next().value as string)
  const j: Job = { id: randomUUID(), owner, hits: [], files: 0, truncated: false, done: false, abort: { aborted: false }, wake: [], last: Date.now() }
  jobs.set(j.id, j); touch(j)
  const ping = (): void => { for (const w of j.wake.splice(0)) w() }
  const run = searchContents(cwd, q, o, { signal: j.abort, onHits: (h, files) => { j.hits.push(...h); j.files = files; ping() } })
  void run.then((r) => { j.hits = r.hits; j.files = r.files; j.truncated = r.truncated; j.done = true; ping() }, (e) => { j.error = e instanceof Error ? e.message : 'Search failed'; j.done = true; ping() })
  await settle(j, 0, firstMs)
  return slice(j, 0)
}

/** The hits after `since` (waits up to FIRST_MS for more). Null when the job is gone or belongs to someone else. */
export async function moreGrep(owner: string, id: string, since: number, ms = FIRST_MS): Promise<GrepSlice | null> {
  const j = jobs.get(id)
  if (!j || j.owner !== owner) return null
  touch(j)
  await settle(j, since, ms)
  const s = slice(j, since)
  if (j.done) stop(j.id)
  return s
}
export const cancelGrep = (owner: string, id: string): void => { if (jobs.get(id)?.owner === owner) stop(id) }
