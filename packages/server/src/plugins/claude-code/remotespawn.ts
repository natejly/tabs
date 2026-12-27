import path from 'node:path'
import type { SpawnedProcess, SpawnOptions } from '@anthropic-ai/claude-agent-sdk'
import type { AuthorizedBy } from '@tabs/protocol'
import { spawnRemote, type RemoteProcess, type RemoteSpawnOpts } from '../../bridge-spawn.js'
import type { Ctx } from '../../ctx.js'

/** Test seam: the stream that carries the process. */
export const remote = { spawn: spawnRemote }

/** Env that names the server's own machine, login or secrets: never sent to another computer, whose `claude` has its own. */
const SERVER_ONLY = /^(PATH|HOME|USER|LOGNAME|SHELL|TMPDIR|PWD|OLDPWD|XDG_.*|CLAUDE_CONFIG_DIR|CLAUDE_CODE_OAUTH_TOKEN|ANTHROPIC_(API_KEY|AUTH_TOKEN)|TABS_.*|BOATHOUSE_.*|BH_.*|CLAUDE_CODE_DISABLE_BACKGROUND_TASKS)$/ // the last: a server started inside a Claude Code session may carry it, and background tasks stay on

export interface RemoteHooks { machineId: string; authorizedBy: AuthorizedBy; onStderr?: (t: string) => void; onCursor?: (off: number) => void; onLink?: (up: boolean) => void }

/**
 * What the SDK wants to run (the server's bundled binary, or `node cli.js`) becomes "run the target computer's own `claude`".
 * The daemon looks the name up there (~/.local/bin, Homebrew, login-shell PATH), so no path of the server's is ever sent.
 */
export function remoteSpawnOptions(o: SpawnOptions, x: RemoteHooks): RemoteSpawnOpts {
  const base = path.basename(o.command).replace(/\.exe$/, '')
  const viaRuntime = /^(node|bun|deno)$/.test(base) && /\.(c|m)?js$/.test(o.args[0] ?? '') // runtime + entry script: the script is the server's copy of the CLI
  const env = Object.fromEntries(Object.entries(o.env).filter((e): e is [string, string] => e[1] !== undefined && !SERVER_ONLY.test(e[0])))
  return { machineId: x.machineId, command: 'claude', lookup: true, args: viaRuntime ? o.args.slice(1) : o.args, cwd: o.cwd ?? '', env, authorizedBy: x.authorizedBy, ...(o.signal ? { signal: o.signal } : {}), ...(x.onStderr ? { onStderr: x.onStderr } : {}), ...(x.onCursor ? { onCursor: x.onCursor } : {}), ...(x.onLink ? { onLink: x.onLink } : {}) }
}

/** The SDK's `spawnClaudeCodeProcess` for a session on another computer. `onSpawn` sees the process (its `rid` is what a restarted server adopts). `taken`: a process already attached by `adoptRemote`, handed to the SDK as is (the args it asks for are not used: that `claude` is already running). */
export const remoteSpawner = (ctx: Ctx, x: RemoteHooks & { onSpawn?: (p: RemoteProcess) => void; taken?: RemoteProcess }) =>
  (o: SpawnOptions): SpawnedProcess => {
    if (x.taken) { x.onSpawn?.(x.taken); return x.taken }
    const p = remote.spawn(ctx.bridge, remoteSpawnOptions(o, x))
    x.onSpawn?.(p)
    return p
  }

/** Take over a `claude` this server started before it restarted (or lost its computer): resolves once the daemon has attached and is replaying the output from `from`. Rejects when the process is gone. */
export function adoptRemote(ctx: Ctx, x: RemoteHooks & { rid: string; from: number }): RemoteProcess {
  return remote.spawn(ctx.bridge, { machineId: x.machineId, command: 'claude', args: [], cwd: '', env: {}, authorizedBy: x.authorizedBy, adopt: { rid: x.rid, from: x.from }, ...(x.onStderr ? { onStderr: x.onStderr } : {}), ...(x.onCursor ? { onCursor: x.onCursor } : {}), ...(x.onLink ? { onLink: x.onLink } : {}) })
}
