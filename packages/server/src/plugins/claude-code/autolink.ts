import type { CodeMachine, CodePeer } from '@tabs/protocol'
import type { Ctx } from '../../ctx.js'
import { CtxWeakMap } from '../../rawctx.js'
import { errMsg, uid } from '../../util.js'
import { needAsked } from '../devices/alone.js'
import { linkConfirmed } from './automove.js'
import { isPeerUrl, pairPeer, peerForMachine, peerView, setPeerMachine, type PeerRow } from './peers.js'

/**
 * A computer that runs a daemon for this server may also run a Tabs server of its own. Sessions run on a computer are owned by the server on that computer, so this
 * links to it without anyone typing an address or code: the daemon (which already serves that server over loopback) asks its own server for a one-time, code-scoped
 * pairing code, and this server redeems it at one of the addresses the daemon reports (https, loopback or a tailnet; never plain LAN http). Owner-driven: it is
 * only called from the owner's own start/move/picker, and the daemon refuses unless its local permission allows running commands.
 */
const AGAIN_MS = 5 * 60_000
const tried = new CtxWeakMap<Map<string, number>>()
const triedOf = (ctx: Ctx) => tried.get(ctx) ?? (tried.set(ctx, new Map()), tried.get(ctx)!)
const flights = new CtxWeakMap<Map<string, Promise<PeerRow | undefined>>>()
const flightsOf = (ctx: Ctx) => flights.get(ctx) ?? (flights.set(ctx, new Map()), flights.get(ctx)!)

/** Candidate addresses, tailnet or public ones first, loopback last (the computer's own loopback is only right when the daemon and this server share a computer). */
export function candidates(addrs: string[], port: number): string[] {
  const rank = (a: string) => (a.startsWith('127.') ? 2 : 0)
  return [...addrs].sort((a, b) => rank(a) - rank(b)).map((a) => `http://${a.includes(':') ? `[${a}]` : a}:${port}`).filter(isPeerUrl)
}

/** Link to the Tabs server on machine `machineId`'s computer. Resolves the existing link if there is one. Undefined: there is none to be made (no server there, daemon too old, not reachable). */
export function linkMachine(ctx: Ctx, machineId: string, by: string): Promise<PeerRow | undefined> {
  const have = peerForMachine(ctx, machineId)
  if (have) return Promise.resolve(have)
  try { needAsked(ctx) } catch { return Promise.resolve(undefined) } // it could not use the link
  const f = flightsOf(ctx)
  const cur = f.get(machineId)
  if (cur) return cur
  const p = (async (): Promise<PeerRow | undefined> => {
    const m = ctx.bridge.listMachines().find((x) => x.machineId === machineId)
    if (!m || m.online !== true || m.home === true) return undefined
    triedOf(ctx).set(machineId, Date.now())
    let r
    try { r = await ctx.bridge.request({ type: 'link_offer', requestId: uid(), authorizedBy: 'approval' }, { machineId, timeoutMs: 20_000 }) } catch { return undefined }
    if (r.type !== 'link') return undefined // refused (no server there, permission) or an older daemon
    for (const url of candidates(r.addrs, r.port)) {
      try {
        const row = await pairPeer(ctx, { url, code: r.code, name: m.label.replace(/\.local$/i, '') }, by)
        return bind(ctx, row, machineId, m.label, m.platform)
      } catch { /* not that server (or not reachable at that address): the next address */ }
    }
    return undefined
  })().finally(() => f.delete(machineId))
  f.set(machineId, p)
  return p
}

/** The new link stands for this daemon's computer, whatever id that computer's own server calls it. */
function bind(ctx: Ctx, row: PeerRow, machineId: string, label: string, platform: CodeMachine['platform']): PeerRow {
  return setPeerMachine(ctx, row.id, { id: machineId, label, platform })
}

/** A daemon machine here with a server of its own that is not linked yet: link it in the background (at most every 5 minutes per computer). Never throws. */
export function linkSoon(ctx: Ctx, machines: CodeMachine[], by = 'owner'): void {
  for (const m of machines) {
    if (m.server || !m.online || m.id.startsWith('peer:') || m.peerId || !linkConfirmed(ctx, m.id)) continue // the first link per computer needs the owner's yes
    if (Date.now() - (triedOf(ctx).get(m.id) ?? 0) < AGAIN_MS) continue
    void linkMachine(ctx, m.id, by).catch((e) => ctx.audit.log('peer_autolink_failed', undefined, { machineId: m.id, reason: errMsg(e).slice(0, 120) }))
  }
}

export const linkView = (ctx: Ctx, p: PeerRow): CodePeer => peerView(ctx, p)
