// Which computer is which, and whether the owner ended the access of the computer a server is on. One rule for the app (what the servers in its list may run here) and the daemon (the same with no app). Pure.

/** What Tailscale calls a computer (address, DNS name, node id). As the id a computer gives itself it would stand for that other one wherever names are compared, so it is none. */
export const isTailnetName = (id: string): boolean => isAddress(id) || isOwnName(id)
export const isAddress = (n: string): boolean => /^(\d{1,3}(\.\d{1,3}){3}|[0-9a-f]*:[0-9a-f]*:[0-9a-f:.]*)$/i.test(n)
/** Its DNS name or node id. */
const isOwnName = (n: string): boolean => /(\.ts\.net\.?|CNTRL)$/i.test(n)

/** Do these two groups of names mean one computer? Any name that both have says so. Not an address where both have a DNS name or node id: Tailscale gives the address of one computer to another later. */
export function oneComputer(a: readonly string[], b: readonly string[]): boolean {
  const byName = a.some(isOwnName) && b.some(isOwnName)
  return a.some((n) => b.includes(n) && !(byName && isAddress(n)))
}

/** A computer whose access the owner here ended, and when: its device id, the machine id it has at a linked server that vouched for it, then what Tailscale calls it. */
export interface Ended { names: readonly string[]; at: number }
/** Whom this computer's own server let in and whose access is over (server plugins/devices/alone.ts): each the device id, then what Tailscale calls it. */
export interface Access {
  /** Not in it: a link for coding sessions or between servers, and a computer that left by itself. A server from before it says only `revoked`, with all of them, and `revokedAt`: when, by its place there. */
  ended?: readonly Ended[]
  revoked: readonly string[][]; revokedAt?: readonly number[]; inside: readonly string[][]
  /** The device ids in `inside` with full control: only that takes an end back. */
  full?: readonly string[]
}
/** `hosts`: of that server's addresses. `shared`: another server in the list has the same machine id (a copied data folder), so only addresses tell the two apart. */
export interface Whose { machineId?: string; hosts: readonly string[]; shared?: boolean }

/** When its access was last ended. Undefined: it has full control, or it never had any access. A computer that never said which one it is counts by its addresses, whatever it says now. */
export function endedAt(c: Whose, here: Access): number | undefined {
  const id = c.machineId, at = (g: readonly string[]) => g.slice(1).some((n) => c.hosts.includes(n))
  if (!here.ended) return beforeEnded(c, here, at)
  const its = (g: readonly string[]) => !!id && g.includes(id) && (!c.shared || at(g) || !g.some(isTailnetName))
  if (here.inside.some((g) => here.full?.includes(g[0]!) && (its(g) || at(g)))) return undefined
  const when = here.ended.flatMap((e) => (its(e.names) || at(e.names) ? [e.at] : []))
  return when.length ? Math.max(...when) : undefined
}
/** For a server that says no `ended`. A link for coding sessions ends and starts again without the owner, so an address counts only for a sign-in it got by itself (Tailscale's node id is among the names then). */
function beforeEnded({ machineId: id, shared }: Whose, here: Access, at: (g: readonly string[]) => boolean): number | undefined {
  const its = (g: readonly string[]) => (g[0] === id && (!shared || g.length === 1)) || ((!id || shared || g.length > 2) && at(g))
  if (here.inside.some(its)) return undefined
  const when = here.revoked.flatMap((g, i) => (its(g) ? [here.revokedAt?.[i] ?? 0] : []))
  return when.length ? Math.max(...when) : undefined
}

/** The same with all that Tailscale calls each computer: a sign-in made with a code holds only the address it came from, and a server can be listed by its name. `computers`: the names of each. */
export function withNames<T extends Access>(here: T, computers: readonly (readonly string[])[]): T {
  if (!here.ended) return here
  const all = (g: readonly string[]) => [...new Set([...g, ...computers.filter((c) => oneComputer(g.slice(1), c)).flat()])]
  return { ...here, inside: here.inside.map(all), ended: here.ended.map((e) => ({ ...e, names: all(e.names) })) }
}
