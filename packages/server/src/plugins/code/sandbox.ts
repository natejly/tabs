import type { Agent } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { hostTarget } from './host.js'
import { boxTarget, type RunTarget } from './run.js'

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

/** The Bot's computer needs the Bot computers plugin; without it say so instead of failing inside the sandbox slot. */
export const NO_COMPUTER = "Code mode is set to run in this Bot's computer, but this Bot has no computer. In the Bot's settings, set Code mode to \"This Mac\", or turn on Bot computers for it."

/** Where this Bot's scripts run: This Mac (default) or its own box. */
export function targetOf(ctx: Ctx, agent: Agent): RunTarget {
  if ((agent.codeRunsOn ?? 'mac') === 'mac') return hostTarget(ctx.cfg.dataRoot)
  if (!ctx.plugins.idsFor(agent).includes('computer')) throw new Error(NO_COMPUTER)
  return boxTarget(sandboxOf(ctx, agent), agent.id)
}
