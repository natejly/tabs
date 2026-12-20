import fs from 'node:fs'
import path from 'node:path'
import { randomBytes } from 'node:crypto'

export type JKind = 'claude-code' | 'turn' | 'task' | 'routine'
export type JStatus = 'running' | 'finished' | 'interrupted' | 'resumed' | 'dismissed'

export interface JEntry {
  /** `kind:sourceId`, stable across restarts. */
  id: string
  kind: JKind
  title: string
  status: JStatus
  agentId?: string
  chatId?: string
  detail?: string
  startedAt: number
  updatedAt: number
  interruptedAt?: number
  /** Kind-specific facts reconcile and resume need (sdk session id, worktree, pid, checkpoint step...). */
  data: Record<string, unknown>
}

const PRUNE_MS = 7 * 86_400_000
const DONE: JStatus[] = ['finished', 'dismissed']

/** The pre-crash picture: a JSON file that is only written atomically and only after boot reconcile has read it. */
export class Journal {
  entries = new Map<string, JEntry>()
  private last = ''
  constructor(readonly file: string) {}

  /** A missing or corrupt file is an empty journal, never a crash. */
  load(): void {
    try {
      const list = JSON.parse(fs.readFileSync(this.file, 'utf8')) as JEntry[]
      if (!Array.isArray(list)) throw new Error('not a list')
      for (const e of list) if (e && typeof e.id === 'string' && typeof e.status === 'string') this.entries.set(e.id, e)
    } catch { this.entries.clear() }
    this.last = this.serialize()
  }

  private serialize(): string { return JSON.stringify([...this.entries.values()]) }

  get = (id: string): JEntry | undefined => this.entries.get(id)

  /** Insert or patch; `updatedAt` only moves when something else changed, so an idle journal never rewrites. */
  upsert(e: Omit<JEntry, 'updatedAt'> & { updatedAt?: number }, now: number): JEntry {
    const cur = this.entries.get(e.id)
    const same = cur && JSON.stringify({ ...cur, updatedAt: 0 }) === JSON.stringify({ ...e, updatedAt: 0 })
    if (same) return cur
    const next = { ...e, updatedAt: now } as JEntry
    this.entries.set(e.id, next)
    return next
  }

  setStatus(id: string, status: JStatus, now: number): void {
    const e = this.entries.get(id)
    if (!e || e.status === status) return
    this.entries.set(id, { ...e, status, updatedAt: now, ...(status === 'interrupted' ? { interruptedAt: now } : {}) })
  }

  prune(now: number): void {
    for (const [id, e] of this.entries) if (DONE.includes(e.status) && now - e.updatedAt > PRUNE_MS) this.entries.delete(id)
  }

  /** Returns true when the file was rewritten. tmp + rename: a crash mid-write leaves the old file whole. */
  save(): boolean {
    const body = this.serialize()
    if (body === this.last) return false
    fs.mkdirSync(path.dirname(this.file), { recursive: true })
    const tmp = `${this.file}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`
    try { fs.writeFileSync(tmp, body); fs.renameSync(tmp, this.file) } catch (e) { fs.rmSync(tmp, { force: true }); throw e } // a full disk must not leave a new temp file every retry
    this.last = body
    return true
  }
}
