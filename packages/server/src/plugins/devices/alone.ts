import type { Hono } from 'hono'
import { z } from 'zod'
import type { Principal } from '@boathouse/protocol'
import { appOwner } from '../../auth.js'
import { readExtraBind } from '../../bind.js'
import type { Ctx } from '../../ctx.js'
import { expiryOf, revokeTree, rows, type DeviceRow } from './index.js'

// Pairing by itself, the owner's side of it: whether it is on, and which computers stay out. A computer is known by names (machine id, Tailscale address, DNS name and node id), as any one of them can change.

/** What the app here last said: computers taken off its list, and those the owner said may run nothing here. `unsure`: one of those never said which computer it is. */
export interface Lists { removed: string[][]; refused: string[][]; unsure: boolean }
interface Row extends Partial<Lists> { id: string; on?: boolean }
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
const inside = (ctx: Ctx): DeviceRow[] => computers(ctx).filter((d) => !d.revokedAt && Date.now() <= expiryOf(d))

/** Why the computer with these names may not come in by itself, if so. */
export function keptOut(ctx: Ctx, names: readonly string[]): 'removed' | 'refused' | 'unsure' | undefined {
  const l = lists(ctx), hit = (g: readonly string[][]) => g.some((x) => meet(x, names))
  return hit(revoked(ctx)) || hit(l.removed) ? 'removed' : hit(l.refused) ? 'refused' : l.unsure ? 'unsure' : undefined
}
/** The owner paired this computer with a code: one revoked earlier under another machine id no longer keeps its address out. */
export function letBack(ctx: Ctx, id: string, names: readonly string[]): void {
  for (const d of computers(ctx)) if (d.id !== id && d.revokedAt && d.names && meet(d.names, names)) rows(ctx).put({ ...d, names: undefined })
}

const names = z.array(z.array(z.string().min(1).max(300)).max(20)).max(500)
const body = z.object({ on: z.boolean().optional(), told: z.boolean().optional(), lists: z.object({ removed: names, refused: names, unsure: z.boolean() }).optional(), seen: z.array(z.string().max(200)).max(200).optional() })

/** Only the app on the home device may change it, as with approving a code. */
export function aloneRoutes(app: Hono, ctx: Ctx, ended: (d: DeviceRow[]) => void): void {
  const view = () => {
    const now = autoPair(ctx), here = inside(ctx)
    return { on: now !== 'off', ...(now === 'wait' ? { wait: true } : {}), lists: lists(ctx), revoked: revoked(ctx), inside: here.map(namesOf), news: here.filter((d) => d.news && !d.unused).map((d) => ({ id: d.id, name: d.label })) }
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
    for (const d of inside(ctx)) if (d.news && b.seen?.includes(d.id)) rows(ctx).put({ ...d, news: undefined })
    if (b.told) autoPairTold(ctx)
    if (b.on !== undefined) { store(ctx).put({ id: 'tailnet-pair', on: b.on }); ctx.audit.log('tailnet_pair_set', undefined, { on: b.on }) }
    return c.json(view())
  })
}
