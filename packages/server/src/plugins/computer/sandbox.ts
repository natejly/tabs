/**
 * The ONE place the computer plugin reaches the Bot's sandbox: the `sandbox` capability slot (docs/superpowers/specs/2026-10-22-capability-slots-design.md).
 * The Docker provider (index.ts) gives its sandbox a `display` and a `pipe`; a provider without them simply has no screen.
 */
import type { Agent } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import type { Sandbox } from '../../slots.js'
import { CtxWeakMap } from '../../rawctx.js'

export type { DisplayAction, DisplayStream, DisplayView, ExecOpts, ExecResult, Sandbox, SandboxDisplay } from '../../slots.js'

const overrides = new CtxWeakMap<Sandbox>()
/** Tests: run the plugin against a fake sandbox (with or without a screen). */
export const useSandbox = (ctx: Ctx, s: Sandbox): void => void overrides.set(ctx, s)
export const overridden = (ctx: Ctx): boolean => overrides.has(ctx)

/** The Bot's sandbox. `agent` is the Bot (or its id) so a per-Bot provider choice applies; the control and viewer paths pass an id. */
export function sandboxFor(ctx: Ctx, agent?: Agent | string): Sandbox {
  const o = overrides.get(ctx)
  if (o) return o
  const a = typeof agent === 'string' ? ctx.agents.get(agent) : agent
  return ctx.slots.get('sandbox', a ? { agent: a } : {})
}
