// Updating on Linux: install-local builds from the owner's checkout, so the check asks that checkout's remote and says which command gets the build. Nothing is downloaded or installed.
import { execFile } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'

/** Written beside the app by scripts/install-local.mjs: where it was built from, and at which commit. */
export interface InstallSource { root: string; commit: string }

export function readSource(appDir: string): InstallSource | undefined {
  try {
    const s = JSON.parse(readFileSync(path.join(appDir, 'source.json'), 'utf8')) as Partial<InstallSource>
    return typeof s.root === 'string' && path.isAbsolute(s.root) && existsSync(s.root) && typeof s.commit === 'string' && /^[0-9a-f]{40}$/.test(s.commit) ? { root: s.root, commit: s.commit } : undefined
  } catch { return undefined }
}

/** The shell line that installs the newest build. */
export const updateCommand = (root?: string): string => (root ? `cd '${root.replaceAll("'", "'\\''")}' && pnpm install-local` : 'pnpm install-local')

/** The build branch's head when it is not the installed commit, else undefined. Throws when the remote cannot be asked (never prompts for a password). */
export async function newerBuild(s: InstallSource): Promise<string | undefined> {
  const { stdout } = await promisify(execFile)('git', ['-C', s.root, 'ls-remote', 'origin', 'refs/heads/build'], { timeout: 20_000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND ?? 'ssh -oBatchMode=yes' } })
  const head = stdout.split(/\s/)[0] ?? ''
  if (!/^[0-9a-f]{40}$/.test(head)) throw new Error('the remote has no build branch')
  return head === s.commit ? undefined : head.slice(0, 7)
}
