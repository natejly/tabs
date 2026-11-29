// Lists git worktrees whose branch is merged into origin/build or origin/main and that look finished.
// Usage: node scripts/wt-prune.mjs [--delete] [--help]   (pnpm wt:prune [-- --delete])
//   Dry run is the default: it only prints. Run `git fetch origin` first; stale refs only under-count merged branches.
//   --delete: for each removable worktree, re-check that it is clean, then `git worktree remove <path>` WITHOUT --force
//   (git itself refuses dirty or locked ones). Git-ignored files (node_modules, .env) do not block it and are removed too. Branch refs are never deleted (they cost no disk). A failure is reported and
//   the loop goes on; exit code 1 if any failed. Unknown flags exit 2.
// Removable = not the primary or current worktree, not missing/locked/detached, branch not main/master/build, branch is an ancestor of
// refs/remotes/origin/build or origin/main (squash merges count as not merged: safe), branch has a commit of its own (a fresh session branch
// is an ancestor of the base too), clean, no process has its cwd inside, idle >= 24 h. Every kept worktree is printed with its reason.
// Tabs locks its session worktrees; a locked one is always kept. Never unlock or force-remove one by hand.
import { spawnSync } from 'node:child_process'
import { existsSync, realpathSync, statSync } from 'node:fs'
import { resolve } from 'node:path'

export const IDLE_MS = 24 * 3600_000
const BASES = ['refs/remotes/origin/build', 'refs/remotes/origin/main'] // full refs only: a stray local branch named origin/build makes short names ambiguous
const HELP = `wt-prune: list (and with --delete, remove) worktrees merged into origin/build or origin/main.
Usage: node scripts/wt-prune.mjs [--delete] [--help]
  (default)  dry run: prints removable worktrees and a summary, deletes nothing
  --delete   re-checks each removable worktree is clean, then runs "git worktree remove <path>" without --force.
             Git-ignored files (node_modules, .env) are removed with the worktree. Never deletes branches. Failures are reported and skipped; exit 1 if any failed.
Run "git fetch origin" first for fresh results.`

const WHY = {
  primary: 'the main checkout', current: 'you are inside it', missing: 'its folder is gone', locked: 'locked (a Tabs session or someone else holds it; unlock only if you know it is finished)',
  detached: 'detached HEAD', 'protected-branch': 'protected branch', 'not-merged': 'branch not merged into origin/build or origin/main',
  'no-commits': 'branch has never had a commit of its own (a fresh or idle session)', dirty: 'uncommitted changes', 'lsof-unavailable': 'cannot tell whether a process is using it',
  'in-use': 'a process is using it', recent: 'touched in the last 24 h',
}
const run = (cmd, args, opts = {}) => spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 1 << 28, ...opts })
const real = (p) => { try { return realpathSync(p) } catch { return resolve(p) } }

/** `git worktree list --porcelain` -> [{ path, branch (short, null when detached), locked, prunable }] (+ lockReason when git printed one); the first entry is the primary worktree. */
export function parseWorktrees(text) {
  return text.split(/\n\s*\n/).filter((b) => b.trim()).map((b) => {
    const lines = b.split('\n')
    const val = (k) => lines.find((l) => l === k || l.startsWith(`${k} `))
    const br = val('branch')
    const lk = val('locked')
    return { path: val('worktree').slice(9), branch: br ? br.slice(7).replace(/^refs\/heads\//, '') : null, locked: !!lk, prunable: !!val('prunable'), ...(lk && lk.length > 7 ? { lockReason: lk.slice(7) } : {}) }
  })
}

/** First matching keep reason, else 'removable'. `facts` may be lazy getters, read in this order. */
export function classify(wt, facts) {
  if (wt.primary) return 'primary'
  if (facts.current) return 'current'
  if (wt.prunable || facts.missing) return 'missing'
  if (wt.locked) return 'locked'
  if (!wt.branch) return 'detached'
  if (['main', 'master', 'build'].includes(wt.branch)) return 'protected-branch'
  if (!facts.merged) return 'not-merged'
  if (!facts.ownCommits) return 'no-commits'
  if (facts.dirty) return 'dirty'
  if (facts.cwds === null) return 'lsof-unavailable' // fail closed
  if (facts.cwds.some((c) => c === wt.path || c.startsWith(`${wt.path}/`))) return 'in-use'
  if (facts.idleMs < IDLE_MS) return 'recent'
  return 'removable'
}

const COMMITLIKE = /^(commit|cherry-pick|revert|am|rebase)\b/
/** True only when the branch's reflog shows a commit made on it. No reflog (expired, or never kept) fails closed: we cannot tell a finished branch from a fresh session's. */
const hasOwnCommits = (branch) => {
  const r = run('git', ['reflog', 'show', '--format=%gs', `refs/heads/${branch}`])
  return r.status === 0 && r.stdout.split('\n').some((l) => COMMITLIKE.test(l))
}

const isDirty = (path) => { const r = run('git', ['-C', path, '--no-optional-locks', 'status', '--porcelain']); return r.status !== 0 || r.stdout.trim() !== '' } // no-optional-locks: the dry run must not touch the index mtime

function idleMs(path) {
  const r = run('git', ['-C', path, 'rev-parse', '--git-path', 'index'])
  try { return Date.now() - statSync(resolve(path, r.stdout.trim())).mtimeMs } catch { return 0 } // no index: treat as recent
}

function cwds() {
  const r = run('lsof', ['-d', 'cwd', '-Fn']) // exits non-zero even with output
  const out = (r.stdout ?? '').split('\n').filter((l) => l.startsWith('n/')).map((l) => real(l.slice(1)))
  return out.length ? out : null
}

function main(argv) {
  const flags = argv.filter((a) => a !== '--delete' && a !== '--help')
  if (flags.length) { console.error(`wt-prune: unknown argument ${flags[0]}\n${HELP}`); return 2 }
  if (argv.includes('--help')) { console.log(HELP); return 0 }
  const del = argv.includes('--delete')
  const list = run('git', ['worktree', 'list', '--porcelain'])
  if (list.status !== 0) { console.error('wt-prune: not in a git repository'); return 1 }
  const bases = BASES.filter((b) => run('git', ['rev-parse', '--verify', '--quiet', b]).status === 0)
  if (!bases.length) { console.error(`wt-prune: none of ${BASES.join(', ')} exist`); return 1 }
  console.log('note: does not fetch; run `git fetch origin` first for fresh results.')
  const cwd = real(process.cwd())
  let lsof
  const wts = parseWorktrees(list.stdout).map((w, i) => ({ ...w, path: real(w.path), primary: i === 0 }))
  const rows = wts.map((wt) => {
    const memo = {}
    const lazy = (k, f) => (memo[k] ??= f())
    const facts = {
      get current() { return cwd === wt.path || cwd.startsWith(`${wt.path}/`) },
      get missing() { return !existsSync(wt.path) },
      get merged() { return lazy('m', () => bases.some((b) => run('git', ['merge-base', '--is-ancestor', `refs/heads/${wt.branch}`, b]).status === 0)) },
      get ownCommits() { return lazy('c', () => hasOwnCommits(wt.branch)) },
      get dirty() { return lazy('d', () => isDirty(wt.path)) },
      get cwds() { return (lsof ??= { v: cwds() }).v },
      get idleMs() { return idleMs(wt.path) },
    }
    return { wt, reason: classify(wt, facts), facts }
  })
  const rem = rows.filter((r) => r.reason === 'removable')
  for (const { wt, reason } of rows) if (reason !== 'removable' && reason !== 'primary') console.log(`skip ${wt.path}  ${wt.branch ?? '(detached)'}  ${WHY[reason] ?? reason}${wt.lockReason ? ` [${wt.lockReason}]` : ''}`)
  for (const { wt, facts } of rem) console.log(`${wt.path}  ${wt.branch}  idle ${(facts.idleMs / 86400_000).toFixed(1)}d`)
  const kept = {}
  for (const r of rows) if (r.reason !== 'removable') kept[r.reason] = (kept[r.reason] ?? 0) + 1
  let kb = 0
  if (rem.length) kb = run('du', ['-sk', ...rem.map((r) => r.wt.path)]).stdout.split('\n').reduce((n, l) => n + (parseInt(l) || 0), 0) // one du: pnpm hardlinks dedupe only within a run
  console.log(`worktrees=${rows.length} removable=${rem.length} kept: ${Object.entries(kept).map(([k, n]) => `${k}=${n}`).join(' ') || 'none'}`)
  console.log(`approx disk for removable: ${(kb / 1024).toFixed(0)} MB`)
  if (!del) { console.log('dry run: nothing deleted. Re-run with --delete to remove these.'); return 0 }
  let ok = 0, failed = 0
  for (const { wt } of rem) {
    const r = isDirty(wt.path) ? { status: 1, stderr: 'became dirty' } : run('git', ['worktree', 'remove', wt.path]) // never --force
    if (r.status === 0) { ok++; console.log(`removed ${wt.path}`) } else { failed++; console.error(`failed ${wt.path}: ${String(r.stderr).trim()}`) }
  }
  console.log(`removed=${ok} failed=${failed}`)
  return failed ? 1 : 0
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) process.exitCode = main(process.argv.slice(2))
