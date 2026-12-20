import fs from 'node:fs'
import { ptyEnv } from './term.js'
import { absolutePath } from './worktreefiles.js'

// Env helpers split from shell.ts so a module that only needs them (project actions) does not touch the owner shell registry.
/** Where the owner's login shell lives: $SHELL when it is an executable absolute path, else zsh, bash or sh. */
export function loginShell(env: Record<string, string | undefined> = process.env): string {
  for (const c of [env.SHELL, '/bin/zsh', '/bin/bash', '/bin/sh']) {
    if (c && c.startsWith('/')) { try { fs.accessSync(c, fs.constants.X_OK); return c } catch { /* next */ } }
  }
  return '/bin/sh'
}

/**
 * The env of an owner terminal: the scrubbed server env, with only absolute PATH entries (a relative one such as a literal `~/.dotnet/tools` would resolve inside the worktree,
 * which the agent controls). A script run also loses the ssh agent socket: project code must not sign in as the owner.
 */
export function ownerEnv(script: boolean, base: Record<string, string> = ptyEnv()): Record<string, string> {
  const e: Record<string, string> = { ...base, PATH: absolutePath(base.PATH).join(':') }
  if (script) delete e.SSH_AUTH_SOCK
  return e
}
