import fs from 'node:fs'
import type { CodeSession } from '@boathouse/protocol'
import { gather } from './facts.js'
import { phaseOf } from './phase.js'

export interface WorktreeRow { id: string; title: string; repo: string; branch?: string; cwd: string; phase: string; exists: boolean; dirty?: boolean; commitsAhead?: number; pushed?: boolean; advice: string }

const plural = (n: number): string => `${n} unpushed commit${n === 1 ? '' : 's'}`

/** Read-only: one row per stored session with plain advice about its folder. Only git reads (status, rev-list, rev-parse, merge-base); nothing is removed, fetched or written. */
export async function buildReport(recs: CodeSession[], repoOf: (repoId: string) => { label: string; base?: string }, now: number): Promise<WorktreeRow[]> {
  const prevLocks = process.env.GIT_OPTIONAL_LOCKS
  process.env.GIT_OPTIONAL_LOCKS = '0' // `git status` must not even refresh the index
  try {
    const out: WorktreeRow[] = []
    for (const s of recs) {
      const repo = repoOf(s.repoId)
      const phase = s.phase ?? phaseOf(s)
      const exists = fs.existsSync(s.cwd)
      const f = exists ? await gather({ cwd: s.cwd, branch: s.branch, ship: s.ship, now, fallbackBase: repo.base, noPr: true }) : undefined
      const row: WorktreeRow = { id: s.id, title: s.title, repo: repo.label, ...(s.branch ? { branch: s.branch } : {}), cwd: s.cwd, phase, exists, ...(f?.dirty !== undefined ? { dirty: f.dirty } : {}), ...(f?.commitsAhead !== undefined ? { commitsAhead: f.commitsAhead } : {}), ...(f?.pushed !== undefined ? { pushed: f.pushed } : {}), advice: '' }
      const ahead = f?.commitsAhead ?? 0
      row.advice = !exists ? 'worktree directory gone'
        : f?.dirty === undefined || f.commitsAhead === undefined ? 'git could not be read here, keep'
        : f.dirty ? 'has uncommitted changes, keep'
        : ahead > 0 && !f.pushed ? `has ${plural(ahead)}, keep`
        : phase === 'done' ? 'safe to remove: clean and merged'
        : `clean and ${ahead > 0 ? 'pushed' : 'no commits of its own'}, but not marked done (${phase}): keep until its PR is merged or it is discarded`
      out.push(row)
    }
    return out
  } finally { if (prevLocks === undefined) delete process.env.GIT_OPTIONAL_LOCKS; else process.env.GIT_OPTIONAL_LOCKS = prevLocks }
}

/** The report as text, one block per session (the script prints this). */
export const reportText = (rows: WorktreeRow[]): string => rows.map((r) => `${r.id}  ${r.title}\n  ${r.repo}${r.branch ? ` · ${r.branch}` : ''}  phase ${r.phase}\n  ${r.cwd}${r.exists ? '' : ' (missing)'}\n  ${r.advice}`).join('\n\n') || 'No coding sessions stored.'
