import type { Ctx } from '../../ctx.js'
import type { Rec } from './store.js'

// A leaf (type imports only): delegate.ts and runner.ts register here at load time, which must work whichever module of their import cycle loads first.
/** The runner registers its live-record lookup here: this module stays free of the runner's import closure (codex-cli saves too, and must not reach the gate). */
export const saveWith: { liveRec?: (ctx: Ctx, id: string) => Rec | undefined; /** Every save of a session, after its phase is set and before it is stored (delegate.ts: a delegated child's end wakes its parent). */ onSave?: (ctx: Ctx, s: Rec) => void } = {}
/** delegate.ts registers here (it imports the runner, which imports this file): the helpers of a session the owner stopped stop with it. */
export const ownerStop: { helpers?: (ctx: Ctx, id: string) => Promise<void> } = {}
