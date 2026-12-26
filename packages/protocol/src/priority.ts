// Node-only (subpath export): on Linux, agent processes run below the app and are the OOM killer's first pick, so a runaway build cannot freeze or take down the server.
import { writeFileSync } from 'node:fs'
import { setPriority } from 'node:os'

export const CHILD_NICE = 10
export const CHILD_OOM_ADJ = 500

/** Best effort, Linux only: a child that cannot be reniced (gone, no /proc) simply runs as before. Raising a score needs no privilege, and what the child starts inherits both. */
export function deprioritize(pid: number, platform = process.platform, write: (file: string, v: string) => void = writeFileSync): void {
  if (platform !== 'linux') return
  try { setPriority(pid, CHILD_NICE) } catch { /* gone */ }
  try { write(`/proc/${pid}/oom_score_adj`, String(CHILD_OOM_ADJ)) } catch { /* gone */ }
}
