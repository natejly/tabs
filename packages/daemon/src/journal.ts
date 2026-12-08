import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { ResponseFrame } from '@boathouse/protocol'

/**
 * Append-only journal of side-effecting request ids, so a frame the server redelivers (its ack was lost when the
 * daemon died) is never run twice. `begin` is fsynced BEFORE the work starts; `finish` stores the terminal frame.
 */
export interface JournalEntry { id: string; type: string; at: number; state: 'running' | 'done'; /** The terminal frame, when small. */ result?: ResponseFrame; /** Finished, but the result was too big to keep. */ big?: boolean }
export interface Journal {
  lookup(id: string): JournalEntry | undefined
  begin(id: string, type: string): void
  finish(id: string, result: ResponseFrame): void
  readonly size: number
}
export interface JournalOpts { maxAgeMs?: number; maxIds?: number; maxResultBytes?: number; now?: () => number }

export const JOURNAL_FILE = 'exec-journal.jsonl'
const MAX_AGE_MS = 24 * 3600_000
const MAX_IDS = 5000
const MAX_RESULT_BYTES = 32 * 1024

export function createJournal(root: string, o: JournalOpts = {}): Journal {
  const file = join(root, JOURNAL_FILE)
  const now = o.now ?? Date.now
  const maxAge = o.maxAgeMs ?? MAX_AGE_MS
  const maxIds = o.maxIds ?? MAX_IDS
  const maxResult = o.maxResultBytes ?? MAX_RESULT_BYTES
  const entries = new Map<string, JournalEntry>()
  let lines = 0

  const append = (rec: unknown) => {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
    const fd = openSync(file, 'a', 0o600)
    try { writeSync(fd, JSON.stringify(rec) + '\n'); fsyncSync(fd) } finally { closeSync(fd) }
    lines++
  }
  const apply = (r: any) => {
    if (!r || typeof r.id !== 'string') return
    if (r.k === 'b') entries.set(r.id, { id: r.id, type: String(r.type), at: Number(r.at) || 0, state: 'running' })
    else if (r.k === 'd') {
      const e = entries.get(r.id) ?? { id: r.id, type: String(r.type ?? ''), at: Number(r.at) || 0, state: 'running' as const }
      entries.set(r.id, { ...e, state: 'done', ...(r.result ? { result: r.result } : {}), ...(r.big ? { big: true } : {}) })
    }
  }
  const prune = () => {
    const cut = now() - maxAge
    for (const [id, e] of entries) if (e.at < cut) entries.delete(id)
    while (entries.size > maxIds) entries.delete(entries.keys().next().value!)
  }
  // a torn last line (crash mid-write) is skipped: begin() was fsynced before any work, so no started request is lost
  try { for (const l of readFileSync(file, 'utf8').split('\n')) { if (!l) continue; lines++; try { apply(JSON.parse(l)) } catch { /* torn line */ } } } catch { /* none yet */ }
  const before = entries.size
  prune()
  if (lines > before + 200 || entries.size < before) compact()

  /** Rewrite only the live entries (atomic): the file stays bounded. */
  function compact() {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
    const tmp = `${file}.${process.pid}.tmp`
    const fd = openSync(tmp, 'w', 0o600)
    try {
      for (const e of entries.values()) {
        writeSync(fd, JSON.stringify({ k: 'b', id: e.id, type: e.type, at: e.at }) + '\n')
        if (e.state === 'done') writeSync(fd, JSON.stringify({ k: 'd', id: e.id, ...(e.result ? { result: e.result } : {}), ...(e.big ? { big: true } : {}) }) + '\n')
      }
      fsyncSync(fd)
    } finally { closeSync(fd) }
    renameSync(tmp, file)
    lines = entries.size * 2
  }

  return {
    get size() { return entries.size },
    lookup: (id) => entries.get(id),
    begin(id, type) {
      const at = now()
      append({ k: 'b', id, type, at })
      entries.set(id, { id, type, at, state: 'running' })
      if (entries.size > maxIds * 1.2) { prune(); compact() }
    },
    finish(id, result) {
      const small = JSON.stringify(result).length <= maxResult
      append({ k: 'd', id, ...(small ? { result } : { big: true }) })
      const e = entries.get(id)
      if (e) entries.set(id, { ...e, state: 'done', ...(small ? { result } : { big: true }) })
    },
  }
}
