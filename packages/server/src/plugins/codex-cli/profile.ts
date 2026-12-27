import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { chosenRoots } from '@boathouse/protocol/dataroot'
import { envPaths } from '../../config.js'
import { real } from '../claude-code/realpath.js'
import { HOME_SECRET_DIRS, under } from '../claude-code/secretpaths.js'

/**
 * The thread's file rules, a named Codex permission profile (`permissions: PROFILE` on thread/start, resume and fork). The old `sandbox: workspace-write` is NOT used:
 * Codex runs a command it asked about and Boathouse approved with no sandbox at all (verified live on 0.164: `$CODEX_SANDBOX` empty, writes anywhere), so everything the
 * gate approves without the owner (allow lists, Skip, the quick check, rules) had full disk access. A profile stays in force for an approved command.
 *  - read: the whole disk, except the deny list (`none`: not even readable). Write: the session folder and its private $TMPDIR; not /tmp, not anywhere else.
 *  - network: no `network` table, so off, as `workspace-write` was (an approved command that needs the network is still asked as a WebFetch card).
 * The profile does NOT cover, and each of these is its own floor card (perm.ts): a file patch Codex applies once accepted (verified live: it wrote outside the repo and into .git/hooks, because Codex applies patches itself, not inside the profile), so a patch outside the session folder or $TMPDIR, or under .git, .codex or .agents, is marked; and a command the model asked to run with `require_escalated` still runs outside it once accepted (verified live). That is its own floor card (perm.ts).
 */
export const PROFILE = 'boathouse'

/** Absolute and realpath'd, once each: the owner's secrets (the shared HOME_SECRET_DIRS), the data root and every .env Boathouse loads (a file, not its folder: the repo can live in that folder). */
export function denyPaths(dataRoot: string, home = os.homedir(), remote = false): string[] {
  if (remote) return [...new Set(HOME_SECRET_DIRS.map((d) => path.posix.join(home, d)))] // another computer: only its own home's secret folders (nothing of this server's, no local realpath)
  const all = [dataRoot, path.join(dataRoot, 'code-scratch-git'), path.join(dataRoot, 'engine-profiles'), ...HOME_SECRET_DIRS.map((d) => path.join(home, d)), ...chosenRoots(home), ...envPaths()].map((p) => path.resolve(p))
  return [...new Set(all.flatMap((p) => [p, real(p)]))]
}

/**
 * Codex's own install, when it sits inside a denied folder: the standalone installer puts the CLI in `~/.codex/packages/standalone` (`current` -> `releases/<version>`), with only a link in `~/.local/bin`.
 * Codex re-runs its own binary as the sandbox helper under the thread's profile, so with `~/.codex` denied every thread failed to start (`sandbox-exec: execvp() ... Operation not permitted`, codex 0.177).
 * Returns the smallest folder that holds every step of the binary's link chain inside a denied folder (verified live: the release folder alone, or it plus the `current` link, is not enough). Read only, like any carve-out.
 * A binary directly in a denied folder opens just the file, never the folder.
 */
export function installPaths(bin: string, denied: string[]): string[] {
  const hops: string[] = []
  let p = path.resolve(bin)
  for (let n = 0; n < 40; n++) {
    hops.push(p)
    let to: string
    try { to = fs.readlinkSync(p) } catch { break }
    p = path.resolve(path.dirname(p), to)
  }
  hops.push(real(p)) // links in the folders above the file (`current`)
  const inside = [...new Set(hops)].filter((h) => denied.some((d) => under(h, d)))
  if (!inside.length) return []
  let dir = path.dirname(inside[0]!)
  for (const h of inside) while (!under(h, dir) && dir !== path.dirname(dir)) dir = path.dirname(dir)
  return dir === path.dirname(dir) || denied.some((d) => under(d, dir)) ? inside : [dir]
}

/** The standalone installer's folder on another computer, where the link chain cannot be read from here. Binaries only. */
const REMOTE_INSTALL = ['.codex', 'packages', 'standalone']

/**
 * The thread `config` that defines and selects the profile. `readable`: paths inside a denied folder that stay readable (never writable), the scratch session's own git dir: its `.git` is a gitfile
 * into <dataRoot>/code-scratch-git, and Codex's `git status` needs to read it. A more specific path wins over its denied parent (verified live). The scratch root itself is not denied: a scratch session's folder is its project root.
 * `~/.codex/tmp` is an exception inside the denied `~/.codex`: it must be `write` (not `read`, verified live on 0.172) because Codex execs its sandbox helper from there.
 * `bin`: the Codex binary this server runs; its install folder stays readable when it is inside a denied one (installPaths).
 */
export function profileConfig(dataRoot: string, home?: string, readable: string[] = [], remote = false, bin?: string): Record<string, unknown> {
  const codexTmp = remote ? path.posix.join(home ?? '', '.codex', 'tmp') : path.join(home ?? os.homedir(), '.codex', 'tmp')
  const denied = denyPaths(dataRoot, home, remote)
  const install = remote ? [path.posix.join(home ?? '', ...REMOTE_INSTALL)] : bin ? installPaths(bin, denied) : []
  return {
    default_permissions: PROFILE,
    permissions: { [PROFILE]: { filesystem: { ':root': 'read', ':project_roots': { '.': 'write' }, ':tmpdir': 'write', ...Object.fromEntries(denied.map((p) => [p, 'none'])), [codexTmp]: 'write', ...Object.fromEntries([...install, ...readable.flatMap((p) => [p, real(p)])].map((p) => [p, 'read'])) } } },
  }
}
