import { log } from './log.js';
import { trackIo } from './iometer.js'
import fs from 'node:fs'
import path from 'node:path'
import type { AuditEvent } from '@boathouse/protocol'
import { currentVia } from './actor.js'
import type { DB } from './db.js'
import { redactSecrets } from './redact.js'
import { uid } from './util.js'

// Never write these into the audit log, whatever the caller passes.
const SECRET_KEY = /api.?key|secret|password|credential|authorization|token$|sealed/i

function scrub(v: unknown, depth = 0): unknown {
  if (depth > 6) return '[deep]'
  if (Array.isArray(v)) return v.map((x) => scrub(x, depth + 1))
  if (v && typeof v === 'object')
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, SECRET_KEY.test(k) ? '[redacted]' : scrub(x, depth + 1)]))
  return typeof v === 'string' && v.length > 20_000 ? redactSecrets(`${v.slice(0, 20_000)}...[truncated]`) : typeof v === 'string' ? redactSecrets(v) : v
}

/** H6: append-only JSONL (0600) in the data root plus the same rows in the `audit` table. */
export class Audit {
  private file = ''
  constructor(private db: DB, dataRoot: string) {
    db.exec(`CREATE TABLE IF NOT EXISTS audit(seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, ts INTEGER NOT NULL,
      kind TEXT NOT NULL, agent_id TEXT, data TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS audit_agent ON audit(agent_id, seq)`)
    // Rejected-webhook rows come from unauthenticated callers: keep 30 days.
    try { db.prepare("DELETE FROM audit WHERE kind='webhook_rejected' AND ts<?").run(Date.now() - 30 * 86_400_000) } catch { /* retention is best effort */ }
    if (dataRoot !== ':memory:') {
      this.file = path.join(dataRoot, 'audit.jsonl')
      fs.closeSync(fs.openSync(this.file, 'a', 0o600))
      fs.chmodSync(this.file, 0o600)
    }
  }

  /** Record one event. Never throws: auditing must not break the action being audited. */
  log(kind: string, agentId: string | undefined, data: Record<string, unknown> = {}): AuditEvent {
    const ev: AuditEvent = { id: uid(), ts: Date.now(), kind, ...(agentId ? { agentId } : {}), data: scrub(currentVia() ? { ...data, viaDevice: currentVia() } : data) as Record<string, unknown> } // `viaDevice` is reserved: callers' own `via` labels ('tab', 'inbox') neither suppress nor spoof it
    try {
      this.db.prepare('INSERT INTO audit(id,ts,kind,agent_id,data) VALUES(?,?,?,?,?)').run(ev.id, ev.ts, kind, agentId ?? null, JSON.stringify(ev.data))
      if (this.file) { const line = `${JSON.stringify(ev)}\n`; fs.appendFileSync(this.file, line); trackIo('audit.append', 'write', line.length) }
    } catch (e) {
      log.warn('audit', '[audit] write failed:', { extra: e })
    }
    return ev
  }

  /** Newest first. `before` is the id of the oldest event already seen. */
  list(o: { agentId?: string; limit?: number; before?: string; /** Only these event kinds. */ kinds?: string[] } = {}): AuditEvent[] {
    const beforeSeq = o.before
      ? ((this.db.prepare('SELECT seq FROM audit WHERE id=?').get(o.before) as { seq: number } | undefined)?.seq ?? Number.MAX_SAFE_INTEGER)
      : Number.MAX_SAFE_INTEGER
    const rows = this.db
      .prepare(`SELECT id,ts,kind,agent_id,data FROM audit WHERE seq<? ${o.agentId ? 'AND agent_id=?' : ''} ${o.kinds?.length ? `AND kind IN (${o.kinds.map(() => '?').join(',')})` : ''} ORDER BY seq DESC LIMIT ?`)
      .all(...[beforeSeq, ...(o.agentId ? [o.agentId] : []), ...(o.kinds?.length ? o.kinds : []), Math.min(Math.max(o.limit ?? 200, 1), 1000)]) as
      { id: string; ts: number; kind: string; agent_id: string | null; data: string }[]
    return rows.map((r) => ({ id: r.id, ts: r.ts, kind: r.kind, ...(r.agent_id ? { agentId: r.agent_id } : {}), data: JSON.parse(r.data) }))
  }
}
