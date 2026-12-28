import type { Hono } from 'hono'
import { z } from 'zod'
import type { Principal } from '@tabs/protocol'
import { appOwner } from '../../auth.js'
import { readExtraBind } from '../../bind.js'
import type { Ctx } from '../../ctx.js'
import { uid } from '../../util.js'
import { expiryOf, revokeTree, rows, type DeviceRow } from './index.js'

// Pairing by itself, the owner's side of it: whether it is on, and which computers stay out. A computer is known by names (machine id, Tailscale address, DNS name and node id), as any one of them can change.

/** What the app here last said: computers taken off its list, and those the owner said may run nothing here. `unsure`: one of those never said which computer it is. */
export interface Lists { removed: string[][]; refused: string[][]; unsure: boolean }
/** A computer that came in by itself and the owner was not told of yet, by what Tailscale calls it. Kept apart from its sign-in, which it can end or replace. `times`: how often since the owner was last told. */
interface Came { id: string; name: string; names: string[]; times: number }
/** The owner was told that this one can come in, before it did: "Paired with ..." says so of both directions. */
interface Ahead { names: string[]; until: number }
interface Row extends Partial<Lists> { id: string; on?: boolean; came?: Came[]; ahead?: Ahead[] }
const store = (ctx: Ctx) => ctx.store<Row>('device_settings')
const meet = (a: readonly string[], b: readonly string[]): boolean => a.some((x) => b.includes(x))

/** On until the owner turns it off. It matters only while this server listens on a Tailscale address. `wait`: a version from before this opened it, so the owner does not know yet that their computers now come in: none does until they were told. */
export function autoPair(ctx: Ctx): 'on' | 'off' | 'wait' {
  const on = store(ctx).get('tailnet-pair')?.on
  return on === false ? 'off' : on || !readExtraBind(ctx) ? 'on' : 'wait'
}
/** The owner was told what it does: where they opened this server, in a note, or on the command line. */
export const autoPairTold = (ctx: Ctx): void => { if (store(ctx).get('tailnet-pair')?.on === undefined) store(ctx).put({ id: 'tailnet-pair', on: true }) }

const lists = (ctx: Ctx): Lists => { const r = store(ctx).get('tailnet-away'); return { removed: r?.removed ?? [], refused: r?.refused ?? [], unsure: r?.unsure === true } }
const namesOf = (d: DeviceRow): string[] => [d.id, ...(d.names ?? [])]
const computers = (ctx: Ctx): DeviceRow[] => rows(ctx).list().filter((d) => d.platform !== 'ios')
const revoked = (ctx: Ctx): string[][] => computers(ctx).filter((d) => d.revokedAt && !d.left).map(namesOf)
const inside = (ctx: Ctx): DeviceRow[] => computers(ctx).filter((d) => !d.revokedAt && d.scope !== 'runner' && Date.now() <= expiryOf(d)) // a runner cannot use this server

const NEWS = 'tailnet-came', AHEAD_MS = 5 * 60_000
/** Own computers are few, and each is in the list once: this is for a Tailscale account where machines come and go all day. */
const MOST = 100
const notices = (ctx: Ctx) => { const r = store(ctx).get(NEWS); return { came: r?.came ?? [], ahead: (r?.ahead ?? []).filter((a) => a.until > Date.now()) } }
const keep = (ctx: Ctx, n: { came: Came[]; ahead: Ahead[] }): void => { store(ctx).put({ id: NEWS, came: n.came.slice(-MOST), ahead: n.ahead.slice(-MOST) }) }

/** A sign-in that was given without a code is used for the first time: the owner hears of it, whatever becomes of it later. Not before, as that computer may never have got it. */
export function cameIn(ctx: Ctx, d: DeviceRow): void {
  const { came, ahead } = notices(ctx), names = d.names ?? [d.id], said = ahead.find((a) => meet(a.names, names))
  if (said) return keep(ctx, { came, ahead: ahead.filter((a) => a !== said) })
  const was = came.find((x) => x.names[0] === names[0]) // Tailscale's id for the computer: however many machine ids it gives, it cannot push another one out of the list
  keep(ctx, { came: [...came.filter((x) => x !== was), { id: uid(), name: d.label, names, times: (was?.times ?? 0) + 1 }], ahead }) // a new id: what was shown just before does not answer for this one
}
/** The app just told the owner that the computer with these names and this one can use each other. That counts for one sign-in: the one it made already, else its next. */
function saidPaired(ctx: Ctx, names: string[]): void {
  const { came, ahead } = notices(ctx), rest = came.filter((x) => !meet(x.names, names)), here = inside(ctx).some((d) => !d.unused && meet(namesOf(d), names))
  keep(ctx, { came: rest, ahead: here || rest.length < came.length ? ahead : [...ahead, { names, until: Date.now() + AHEAD_MS }] })
}

/** Why the computer with these names may not come in by itself, if so. */
export function keptOut(ctx: Ctx, names: readonly string[]): 'removed' | 'refused' | 'runner' | 'unsure' | undefined {
  // An account there was let in to run coding sessions and nothing else. Tailscale names the computer, not the account, so that one could ask in the name of Tabs: also after its access ended or ran out.
  const runner = computers(ctx).some((d) => d.scope === 'runner' && meet(namesOf(d), names))
  const l = lists(ctx), hit = (g: readonly string[][]) => g.some((x) => meet(x, names))
  return hit(revoked(ctx)) || hit(l.removed) ? 'removed' : hit(l.refused) ? 'refused' : runner ? 'runner' : l.unsure ? 'unsure' : undefined
}
/** The owner paired this computer with a code: one revoked earlier under another machine id no longer keeps its address out. */
export function letBack(ctx: Ctx, id: string, names: readonly string[]): void {
  for (const d of computers(ctx)) if (d.id !== id && d.revokedAt && d.names && meet(d.names, names)) rows(ctx).put({ ...d, names: undefined })
}

const group = z.array(z.string().min(1).max(300)).max(20), names = z.array(group).max(500)
const body = z.object({ on: z.boolean().optional(), told: z.boolean().optional(), lists: z.object({ removed: names, refused: names, unsure: z.boolean() }).optional(), seen: z.array(z.string().max(200)).max(200).optional(), paired: group.optional() })

/** Only the app on the home device may change it, as with approving a code. */
export function aloneRoutes(app: Hono, ctx: Ctx, ended: (d: DeviceRow[]) => void): void {
  const view = () => {
    const now = autoPair(ctx), here = inside(ctx)
    // `gone`: nothing it got by itself works any more.
    const news = notices(ctx).came.map((x) => ({ id: x.id, name: x.name, times: x.times, ...(here.some((d) => d.alone && meet(namesOf(d), x.names)) ? {} : { gone: true }) }))
    return { on: now !== 'off', ...(now === 'wait' ? { wait: true } : {}), lists: lists(ctx), revoked: revoked(ctx), inside: here.map(namesOf), news }
  }
  app.get('/api/devices/pair/tailnet', (c) => c.json(view()))
  app.put('/api/devices/pair/tailnet', async (c) => {
    const p = c.get('principal' as never) as Principal | undefined
    if (!appOwner(p) || p?.kind !== 'owner' || p.via) return c.json({ error: 'Only the home device, in the app, can change this' }, 403)
    const b = body.parse(await c.req.json())
    if (b.lists) {
      store(ctx).put({ id: 'tailnet-away', ...b.lists })
      // One the owner says no to may have come in by itself before the no.
      for (const d of inside(ctx)) if (d.alone && b.lists.refused.some((g) => meet(g, namesOf(d)))) ended(revokeTree(ctx, d.id, 'owner').revoked)
    }
    if (b.seen) { const n = notices(ctx); keep(ctx, { ...n, came: n.came.filter((x) => !b.seen!.includes(x.id)) }) }
    if (b.paired) saidPaired(ctx, b.paired)
    if (b.told) autoPairTold(ctx)
    if (b.on !== undefined) { store(ctx).put({ id: 'tailnet-pair', on: b.on }); ctx.audit.log('tailnet_pair_set', undefined, { on: b.on }) }
    return c.json(view())
  })
}
