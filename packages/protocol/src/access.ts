// Which computer is which, and whether the owner ended the access of the computer a server is on. One rule for the app (what the servers in its list may run here) and the daemon (the same with no app). Pure.

/** What Tailscale calls a computer (address, DNS name, node id). As the id a computer gives itself it would stand for that other one wherever names are compared, so it is none. */
export const isTailnetName = (id: string): boolean => /^(\d{1,3}(\.\d{1,3}){3}|[0-9a-f]*:[0-9a-f]*:[0-9a-f:.]*|.*(\.ts\.net\.?|CNTRL))$/i.test(id)

/** Whom this computer's own server let in and whose access was ended (server plugins/devices/alone.ts): each the device id, then what Tailscale calls it. `revokedAt`: when, by place in `revoked`; a server from before it says none. */
export interface Access { revoked: readonly string[][]; revokedAt?: readonly number[]; inside: readonly string[][] }
/** `hosts`: of that server's addresses. `shared`: another server in the list has the same machine id (a copied data folder), so only addresses tell the two apart. */
export interface Whose { machineId?: string; hosts: readonly string[]; shared?: boolean }

/**
 * When it was last ended. Undefined: it has access, or never had any. Its own sign-in counts, by its machine id, or one it got by itself (Tailscale's node id is among the names then).
 * A link for coding sessions ends and starts again without the owner, so that says nothing.
 */
export function endedAt(c: Whose, here: Access): number | undefined {
  const id = c.machineId, its = (g: readonly string[]) => (g[0] === id && (!c.shared || g.length === 1)) || ((!id || c.shared || g.length > 2) && g.slice(1).some((n) => c.hosts.includes(n)))
  if (here.inside.some(its)) return undefined
  const at = here.revoked.flatMap((g, i) => (its(g) ? [here.revokedAt?.[i] ?? 0] : []))
  return at.length ? Math.max(...at) : undefined
}
