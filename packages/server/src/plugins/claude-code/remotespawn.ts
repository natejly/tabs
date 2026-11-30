import path from 'node:path'
import type { SpawnedProcess, SpawnOptions } from '@anthropic-ai/claude-agent-sdk'
import type { AuthorizedBy } from '@boathouse/protocol'
import { spawnRemote, type RemoteSpawnOpts } from '../../bridge-spawn.js'
import type { Ctx } from '../../ctx.js'

/** Test seam: the stream that carries the process. */
export const remote = { spawn: spawnRemote }

/** Env that names the server's own machine, login or secrets: never sent to another computer, whose `claude` has its own. */
const SERVER_ONLY = /^(PATH|HOME|USER|LOGNAME|SHELL|TMPDIR|PWD|OLDPWD|XDG_.*|CLAUDE_CONFIG_DIR|CLAUDE_CODE_OAUTH_TOKEN|ANTHROPIC_(API_KEY|AUTH_TOKEN)|BOATHOUSE_.*|BH_.*)$/

/**
 * What the SDK wants to run (the server's bundled binary, or `node cli.js`) becomes "run the target computer's own `claude`".
 * The daemon looks the name up there (~/.local/bin, Homebrew, login-shell PATH), so no path of the server's is ever sent.
 */
export function remoteSpawnOptions(o: SpawnOptions, x: { machineId: string; authorizedBy: AuthorizedBy; onStderr?: (t: string) => void }): RemoteSpawnOpts {
  const base = path.basename(o.command).replace(/\.exe$/, '')
  const viaRuntime = /^(node|bun|deno)$/.test(base) && /\.(c|m)?js$/.test(o.args[0] ?? '') // runtime + entry script: the script is the server's copy of the CLI
  const env = Object.fromEntries(Object.entries(o.env).filter((e): e is [string, string] => e[1] !== undefined && !SERVER_ONLY.test(e[0])))
  return { machineId: x.machineId, command: 'claude', lookup: true, args: viaRuntime ? o.args.slice(1) : o.args, cwd: o.cwd ?? '', env, authorizedBy: x.authorizedBy, ...(o.signal ? { signal: o.signal } : {}), ...(x.onStderr ? { onStderr: x.onStderr } : {}) }
}

/** The SDK's `spawnClaudeCodeProcess` for a session on another computer. */
export const remoteSpawner = (ctx: Ctx, x: { machineId: string; authorizedBy: AuthorizedBy; onStderr?: (t: string) => void }) =>
  (o: SpawnOptions): SpawnedProcess => remote.spawn(ctx.bridge, remoteSpawnOptions(o, x))
