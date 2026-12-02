import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

// The main checkout, also from a linked worktree, so shots land in one place on any machine (a hardcoded /Users path breaks on Linux).
function shotsRoot(): string {
  if (process.env.QA_SHOTS_DIR) return resolve(process.env.QA_SHOTS_DIR)
  try {
    const common = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: import.meta.dirname, encoding: 'utf8' }).trim()
    return join(dirname(common), '.claude/worktrees/qa-shots')
  } catch {
    return resolve(import.meta.dirname, '../test-results/qa-shots')
  }
}

/** `<main checkout>/.claude/worktrees/qa-shots/<name>` (gitignored), or `$QA_SHOTS_DIR/<name>`; created on first use. */
export function shotsDir(name: string): string {
  const d = join(shotsRoot(), name)
  mkdirSync(d, { recursive: true })
  return d
}
