import type { Ctx } from '../../ctx.js'
import { engineFor } from './engines.js'
import type { Rec } from './store.js'

/** Why a Bot's message to an attended-only session is refused. */
export const ATTENDED_MESSAGE = 'This session runs on an agent whose own sign-in may be a subscription, so only you can send it work. Ask the owner to message it, or start a session on another coding engine.'

/**
 * Attended-only applies to every turn, not just the first: a Bot (or a routine) must not feed work to a session on a subscription sign-in. `source` is who is sending now.
 * An engine says so with `attendedOnly`: true for all its sessions (ACP), or a function that reads its current sign-in (Codex: a ChatGPT sign-in, recomputed every time).
 */
export async function assertAttended(ctx: Ctx, source: string, s: Rec): Promise<void> {
  if (source === 'user') return
  const flag = engineFor(s)?.attendedOnly
  if (typeof flag === 'function' ? await flag(ctx) : flag) throw new Error(ATTENDED_MESSAGE)
}
