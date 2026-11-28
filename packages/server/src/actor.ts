import { AsyncLocalStorage } from 'node:async_hooks'
import type { Principal } from '@boathouse/protocol'

// The device behind the current request when it holds the owner grant; `Audit.log` stamps it on every entry written under the request.
// Its own file so audit.ts does not import auth.ts. ponytail: background work a request starts (a turn) inherits it, which is the intent; a timer set up once does not.
const actor = new AsyncLocalStorage<string>()
export const currentVia = (): string | undefined => actor.getStore()
/** Run the rest of a request as `p`, so audit rows say which device acted. A plain owner or device principal adds nothing. */
export const actAs = <T>(p: Principal, next: () => T): T => (p.kind === 'owner' && p.via ? actor.run(p.via, next) : next())
