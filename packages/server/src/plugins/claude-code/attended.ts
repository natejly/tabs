import { engineFor } from './engines.js'
import type { Rec } from './store.js'

/** Why a Bot's message to an attended-only session is refused. */
export const ATTENDED_MESSAGE = 'This session runs on an agent whose own sign-in may be a subscription, so only you can send it work. Ask the owner to message it, or start a session on another coding engine.'

/**
 * Attended-only applies to every turn, not just the first: a Bot (or a routine) must not feed work to a session on a subscription sign-in. `source` is who is sending now.
 * An engine says so for all its sessions (`attendedOnly`); Codex marks a session itself once it sees a ChatGPT sign-in (`rec.attendedOnly`).
 */
export function assertAttended(source: string, s: Rec): void {
  if (source !== 'user' && (s.attendedOnly || engineFor(s)?.attendedOnly)) throw new Error(ATTENDED_MESSAGE)
}
