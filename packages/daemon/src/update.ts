import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

// `boathouse-daemon update`: bring this checkout up to date (fast-forward only), install what changed, restart the daemon, and go back if the daemon does not come up.
// T3's `t3 update` does the same for its server (snapshot, trial run, roll back). A bundled runtime on an SSH host is updated from the Tabs app instead (plugins/sshenv).

const pexec = promisify(execFile)
export type Git = (args: string[]) => Promise<string>
export interface UpdateIO { git: Git; install(): Promise<void>; restart(): Promise<boolean>; log(s: string): void }
export type UpdateOutcome = { kind: 'current'; head: string } | { kind: 'updated'; from: string; to: string } | { kind: 'rolled-back'; from: string; to: string } | { kind: 'refused'; reason: string }

export async function updateCheckout(io: UpdateIO, channel = 'build'): Promise<UpdateOutcome> {
  const git = async (...a: string[]) => (await io.git(a)).trim()
  if ((await git('status', '--porcelain', '--untracked-files=no'))) return { kind: 'refused', reason: 'This checkout has local changes; commit or stash them first.' }
  const from = await git('rev-parse', 'HEAD')
  io.log(`Fetching origin/${channel}…`)
  await git('fetch', 'origin', channel)
  const to = await git('rev-parse', 'FETCH_HEAD')
  if (to === from) return { kind: 'current', head: from }
  if ((await git('merge-base', '--is-ancestor', from, to).then(() => 'y', () => 'n')) === 'n') return { kind: 'refused', reason: `origin/${channel} is not ahead of this checkout (a downgrade or a diverged branch). Nothing was changed.` }
  const changed = await git('diff', '--name-only', from, to)
  io.log(`Updating ${from.slice(0, 9)} -> ${to.slice(0, 9)}…`)
  await git('merge', '--ff-only', to)
  try {
    if (/(^|\n)(pnpm-lock\.yaml|package\.json|packages\/[^/]+\/package\.json)(\n|$)/.test(changed)) { io.log('Installing dependencies…'); await io.install() }
    if (await io.restart()) return { kind: 'updated', from, to }
  } catch (e) { io.log(`Update failed: ${(e as Error).message}`) }
  io.log('The daemon did not come back; going back to the previous version.')
  await git('reset', '--keep', from) // --keep: never discards a local edit
  await io.install().catch(() => undefined)
  await io.restart().catch(() => undefined)
  return { kind: 'rolled-back', from, to }
}

/** The real thing: git in this checkout, pnpm via corepack-free `pnpm install --frozen-lockfile`, and the daemon's own restart. */
export function checkoutIO(restart: () => Promise<boolean>, log: (s: string) => void): UpdateIO | { error: string } {
  const repo = join(dirname(fileURLToPath(import.meta.url)), '../../..')
  if (!existsSync(join(repo, '.git'))) return { error: 'This daemon is not running from a git checkout, so it cannot update itself. Update it from the Tabs app (Settings > Connections > SSH environments) or reinstall it.' }
  return {
    git: async (args) => (await pexec('git', ['-C', repo, ...args], { maxBuffer: 8e6 })).stdout,
    install: async () => { await pexec('pnpm', ['install', '--frozen-lockfile'], { cwd: repo, maxBuffer: 8e6 }) },
    restart, log,
  }
}
