import { AsyncLocalStorage } from 'node:async_hooks'
import type { Principal } from '@boathouse/protocol'

// The device behind the current request when it holds the owner grant; `Audit.log` stamps it on every entry written under the request.
// Its own file so audit.ts does not import auth.ts. Background work a request starts (a turn) inherits it, which is the intent; long-lived jobs (a routine's timer) must be armed inside `outsideActor`, or every later firing would be stamped with a device that may since have been revoked.
const actor = new AsyncLocalStorage<string | undefined>()
export const currentVia = (): string | undefined => actor.getStore()
/** Run the rest of a request as `p`, so audit rows say which device acted. A plain owner or device principal adds nothing. */
export const actAs = <T>(p: Principal, next: () => T): T => (p.kind === 'owner' && p.via ? actor.run(p.via, next) : next())

/** Run `next` with no actor, whatever request is on the stack. */
export const outsideActor = <T>(next: () => T): T => actor.exit(next)

/** `fn` that runs as the actor current now. Event listeners (a socket's `message` and `close`) run in the emitter's context, not the one that registered them. */
export const bindActor = <A extends unknown[], R>(fn: (...a: A) => R): ((...a: A) => R) => {
  const id = currentVia()
  return (...a) => actor.run(id, () => fn(...a))
}
