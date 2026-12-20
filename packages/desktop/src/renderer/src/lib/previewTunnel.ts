// T3's preview tunnel menu: a page on `localhost` can be shown from this computer or from a linked server (its `localhost`, reached through the port forward of devices/ports.ts).
// Pure: which moves a tab's address allows, given the linked servers and the forwards open now.
export interface PeerPorts { id: string; name: string; ports: { port: number }[]; any?: boolean }
export interface OpenForward { peer: string; peerName: string; remotePort: number; localPort: number }
export interface TunnelMove { label: string; /** The address on the other side. */ url: string; /** Set when the move needs a forward first: the page then loads at the forward's local port. */ forward?: { peer: string; port: number } }

const withPort = (u: URL, port: number): string => { const n = new URL(u.href); n.port = String(port); return n.href }
export function tunnelMoves(url: string, peers: PeerPorts[], forwards: OpenForward[]): TunnelMove[] {
  let u: URL
  try { u = new URL(url) } catch { return [] }
  if (!/^https?:$/.test(u.protocol) || !['localhost', '127.0.0.1', '[::1]'].includes(u.hostname) || !u.port) return []
  const port = Number(u.port)
  const fw = forwards.find((f) => f.localPort === port)
  if (fw) return [{ label: 'Move to this computer', url: withPort(u, fw.remotePort) }] // it shows another computer's page now: the same port here is this computer's own
  return peers.filter((p) => p.any || p.ports.some((x) => x.port === port)).map((p) => ({ label: `Move to ${p.name}`, url: url, forward: { peer: p.id, port } }))
}
