import { defaultCodeRunsOn, type Agent, type CodeRunsOn } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { instanceName } from '../../instance.js'
import { hostProblem, hostTarget } from './host.js'
import { boxTarget, type RunTarget } from './run.js'
import { ComputerOff } from '../computer/off.js'

/**
 * The ONLY file in the code plugin that touches the box. The shape matches the sandbox slot (docs/superpowers/specs/2026-10-22-capability-slots-design.md):
 * `exec`/`writeFile` are the slot's own members; `spawn` is the streaming exec (stdin kept open, stdout as it arrives) the slot needs for this.
 * The Bot's sandbox is resolved per call from the sandbox slot.
 */
export interface SandboxProc {
  write(s: string): void
  end(): void
  kill(): void
  exited: Promise<number | null>
}
export interface CodeSandbox {
  exec(agentId: string, command: string, o?: { timeoutSec?: number; signal?: AbortSignal }): Promise<{ output: string; exitCode: number | null }>
  writeFile(agentId: string, path: string, content: string): Promise<void>
  spawn(agentId: string, argv: string[], o: { onStdout(s: string): void; onStderr(s: string): void }): Promise<SandboxProc>
}

export function sandboxOf(ctx: Ctx, agent: Agent): CodeSandbox {
  const box = ctx.slots.get('sandbox', { agent })
  return {
    exec: (a, command, o) => box.exec(a, command, o),
    writeFile: (a, p, c) => box.writeFile(a, p, c),
    spawn(a, argv, o) {
      if (!box.spawn) throw new Error('This sandbox cannot stream a process, so Code mode is unavailable')
      return box.spawn(a, argv, o)
    },
  }
}

/** The one wording for the two places Code mode can run, shared by the Bot editor, the status line and these errors. */
export const SERVER_SANDBOX = (server: string): string => `Server sandbox (${server})`

/** Explicit "Bot's computer" with no computer: say how to fix it, and name the server sandbox only when it could really take over. */
export const noComputer = (server: string, sandboxOk = true): string =>
  `Code mode is set to run in this Bot's computer, but this Bot has no computer. In the Bot's settings, ${sandboxOk ? `set Code mode to "${SERVER_SANDBOX(server)}", or ` : ''}turn on Bot computers for it.`

export type CodeRoute = 'host' | 'box'
/**
 * Where a run goes. Unset follows the server's default (its own sandbox on a Mac, the Bot's computer elsewhere) and falls through to the other when the first
 * is not there; an explicit "server sandbox" falls through to the Bot's computer; an explicit "Bot's computer" never silently moves. Throws a plain error naming the server.
 */
export function routeCode(o: { pref?: CodeRunsOn; platform: string; problem?: string; hasComputer: boolean; server: string }): CodeRoute {
  const hostOk = !o.problem
  if (o.pref === 'box') {
    if (o.hasComputer) return 'box'
    throw new Error(noComputer(o.server, hostOk))
  }
  const order: CodeRoute[] = (o.pref ?? defaultCodeRunsOn(o.platform)) === 'box' ? ['box', 'host'] : ['host', 'box']
  for (const k of order) if (k === 'box' ? o.hasComputer : hostOk) return k
  throw new Error(`Code mode has nowhere to run on ${o.server}: its own sandbox is unavailable (${o.problem}) and this Bot has no computer. Turn on Bot computers for this Bot, or fix the sandbox on ${o.server}.`)
}

/** Is the Bot's computer there to use right now? Only looks. */
export async function computerOff(ctx: Ctx, agent: Agent): Promise<boolean> {
  if (!ctx.plugins.idsFor(agent).includes('computer')) return false
  try { return (await ctx.slots.get('sandbox', { agent }).state(agent.id)) !== 'running' } catch { return false } // not set up: the run says so itself
}

/** Where this Bot's scripts run: the server's own sandbox or the Bot's own computer (box). */
export function targetOf(ctx: Ctx, agent: Agent, o: { platform?: string; problem?: string | null; /** The computer is not running: an unpinned Bot uses the server sandbox instead. */ off?: boolean } = {}): RunTarget {
  const platform = o.platform ?? process.platform
  const server = instanceName(ctx.settings.get().instanceName)
  const problem = o.problem === undefined ? hostProblem(platform) : (o.problem ?? undefined)
  const hasComputer = ctx.plugins.idsFor(agent).includes('computer') && !(o.off && !problem && agent.codeRunsOn !== 'box')
  const route = routeCode({ pref: agent.codeRunsOn, platform, problem, hasComputer, server })
  if (route === 'box' && o.off) throw new ComputerOff() // a run never starts a computer
  return route === 'host' ? hostTarget(ctx.cfg.dataRoot, { platform, serverName: server }) : boxTarget(sandboxOf(ctx, agent), agent.id)
}
