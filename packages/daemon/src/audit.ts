import { appendFileSync, chmodSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

export type AuditFn = (e: Record<string, unknown>) => void

/**
 * Local JSONL audit log (0600), independent of the server. Callers pass sizes only; never credentials or file contents.
 * ponytail: unbounded growth, add rotation if it matters.
 */
export function createAudit(root: string): AuditFn {
  const file = join(root, 'local-exec-audit.jsonl')
  let ready = false
  return (e) => {
    try {
      if (!ready) { mkdirSync(root, { recursive: true, mode: 0o700 }); appendFileSync(file, '', { mode: 0o600 }); chmodSync(file, 0o600); ready = true }
      appendFileSync(file, JSON.stringify({ ts: new Date().toISOString(), ...e }) + '\n')
    } catch { /* auditing must never break execution */ }
  }
}
