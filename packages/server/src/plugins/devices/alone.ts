import type { Hono } from 'hono'
import { z } from 'zod'
import type { Principal } from '@tabs/protocol'
import { currentVia } from '../../actor.js'
import { appOwner } from '../../auth.js'
import { readExtraBind } from '../../bind.js'
import { cleanLabel } from '../../bridge.js'
import type { Ctx } from '../../ctx.js'
import { HttpError, uid } from '../../util.js'
import { cut, dropCode, expiryOf, revokeTree, rows, type DeviceRow } from './index.js'
import { idOut } from './rules.js'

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

/** On until the owner turns it off. It matters only while this server listens on a Tailscale address. `wait`: it was opened by something that did not say what else that does (a version from before this, a script), so the owner does not know yet that their computers now come in: none does until they were told. */
export function autoPair(ctx: Ctx): 'on' | 'off' | 'wait' {
  const on = store(ctx).get('tailnet-pair')?.on
  return on === false ? 'off' : on || !readExtraBind(ctx) ? 'on' : 'wait'
}
/** The owner was told what it does: where they opened this server, in a note, or on the command line. */
export const autoPairTold = (ctx: Ctx): void => { if (store(ctx).get('tailnet-pair')?.on === undefined) store(ctx).put({ id: 'tailnet-pair', on: true }) }

const lists = (ctx: Ctx): Lists => { const r = store(ctx).get('tailnet-away'); return { removed: r?.removed ?? [], refused: r?.refused ?? [], unsure: r?.unsure === true } }
const namesOf = (d: DeviceRow): string[] => [d.id, ...(d.names ?? [])]
const computers = (ctx: Ctx): DeviceRow[] => rows(ctx).list().filter((d) => d.platform !== 'ios')
const out = (ctx: Ctx): DeviceRow[] => computers(ctx).filter((d) => d.revokedAt && !d.left)
const revoked = (ctx: Ctx): string[][] => out(ctx).map((d) => [...namesOf(d), ...(d.shut ? [d.meshOrigin!.deviceId] : [])]) // the id it has at the server that vouched for it is its machine id
/** Made by the app or a server for one job (coding sessions, a server link): it says nothing about what the owner lets that computer do. */
export const isLink = (d: Pick<DeviceRow, 'scope'>): boolean => d.scope === 'code' || d.scope === 'mesh'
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
/** The app just told the owner that the computer with these names and this one can use each other. That counts for one sign-in: the one it made already, else its next. By Tailscale's names alone, as a computer picks its own id. */
function saidPaired(ctx: Ctx, names: string[]): void {
  const { came, ahead } = notices(ctx), rest = came.filter((x) => !meet(x.names, names)), here = inside(ctx).some((d) => !d.unused && meet(d.names ?? [d.id], names))
  keep(ctx, { came: rest, ahead: here || rest.length < came.length ? ahead : [...ahead, { names, until: Date.now() + AHEAD_MS }] })
}

/** Why the computer with these names may not come in by itself, if so. */
export function keptOut(ctx: Ctx, names: readonly string[]): 'removed' | 'refused' | 'runner' | 'limited' | 'unsure' | undefined {
  const its = computers(ctx).filter((d) => meet(namesOf(d), names)), newest = (l: DeviceRow[]) => Math.max(0, ...l.map((d) => d.createdAt))
  // An account there was let in to run coding sessions and nothing else. Tailscale names the computer, not the account, so that one could ask in the name of Tabs: also after its access ended or ran out.
  const runner = its.some((d) => d.scope === 'runner')
  // The owner last let it in for less than full control: by itself it would get more. A browser or a chat app on it is not the computer.
  const chosen = its.filter((d) => !isLink(d) && ['darwin', 'win32', 'linux'].includes(d.platform)), full = (d: DeviceRow) => d.grant === 'owner' && !d.scope, limited = newest(chosen.filter((d) => !full(d))) > newest(chosen.filter(full))
  const l = lists(ctx), hit = (g: readonly string[][]) => g.some((x) => meet(x, names))
  return hit(revoked(ctx)) || hit(l.removed) ? 'removed' : hit(l.refused) ? 'refused' : runner ? 'runner' : limited ? 'limited' : l.unsure ? 'unsure' : undefined
}
/** Did the owner end the access of the computer with these names? Then a code the app makes by itself (a link for coding sessions or between servers) does not bring it back. Not while it is in with full control: only that link was ended. */
export function shutOut(ctx: Ctx, names: readonly string[]): boolean {
  return revoked(ctx).some((g) => meet(g, names)) && !inside(ctx).some((d) => d.grant === 'owner' && !d.scope && meet(namesOf(d), names))
}
/** The other sign-ins that computer got without a code: it can ask under any machine id. */
export const alsoAlone = (ctx: Ctx, d: DeviceRow): string[] => (d.alone ? rows(ctx).list().filter((x) => x.id !== d.id && x.alone && !x.revokedAt && meet(x.names ?? [], d.names ?? [])).map((x) => x.id) : [])
/** Nobody here said yes to it: it came in by itself, or one that did added it. */
export function unasked(ctx: Ctx, d: DeviceRow): boolean {
  const seen = new Set<string>()
  for (let x: DeviceRow | undefined = d; x && !seen.has(x.id); x = x.parentDeviceId ? rows(ctx).get(x.parentDeviceId) : undefined) { if (x.alone) return true; seen.add(x.id) }
  return false
}
/** Short: with what a caller puts before it, the app shows an error of up to 160 characters. */
export const UNASKED = 'This device got in here without a code, so it cannot use the servers linked here. Pair it again with a code.'
/** This server's word opens the others, and their owners said yes to this server, not to whatever comes in here with no code. `id`: the device that asks, else the one the running request or turn is for. */
export function needAsked(ctx: Ctx, id: string | undefined = currentVia()): void {
  const d = id ? rows(ctx).get(id) : undefined
  if (d && unasked(ctx, d)) throw new HttpError(409, UNASKED)
}
/** For a server with no app to show a notice: who came in by itself, by Tailscale's name. `gone`: it left, or its access ended, and no app told of it yet. */
export function cameAlone(ctx: Ctx): { name: string; gone?: true }[] {
  const now = inside(ctx).filter((d) => d.alone && !d.unused), names = new Set(now.map((d) => d.label))
  const gone = new Set(notices(ctx).came.filter((x) => !now.some((d) => meet(namesOf(d), x.names))).map((x) => x.name).filter((n) => !names.has(n)))
  return [...[...names].map((n) => ({ name: cleanLabel(n) })), ...[...gone].map((n) => ({ name: cleanLabel(n), gone: true as const }))]
}
/** The owner paired this computer with a code: one revoked earlier under another machine id no longer keeps its address out, nor what it got through a linked server its id. */
export function letBack(ctx: Ctx, id: string, names: readonly string[]): void {
  for (const d of computers(ctx)) if (d.id !== id && d.revokedAt && (meet(d.names ?? [], names) || (d.shut && d.meshOrigin!.deviceId === id))) rows(ctx).put({ ...d, names: undefined, shut: undefined })
}

const group = z.array(z.string().min(1).max(300)).max(20), names = z.array(group).max(500)
const body = z.object({ on: z.boolean().optional(), told: z.boolean().optional(), lists: z.object({ removed: names, refused: names, unsure: z.boolean() }).optional(), seen: z.array(z.string().max(200)).max(200).optional(), paired: group.optional() })

/** Only the app on the home device may change it, as with approving a code. */
export function aloneRoutes(app: Hono, ctx: Ctx, ended: (d: DeviceRow[]) => void): void {
  const view = () => {
    const now = autoPair(ctx), here = inside(ctx)
    // `gone`: nothing it got by itself works any more.
    const news = notices(ctx).came.map((x) => ({ id: x.id, name: x.name, times: x.times, ...(here.some((d) => d.alone && meet(namesOf(d), x.names)) ? {} : { gone: true }) }))
    return { on: now !== 'off', ...(now === 'wait' ? { wait: true } : {}), lists: lists(ctx), revoked: revoked(ctx), revokedAt: out(ctx).map((d) => d.revokedAt!), inside: here.map((d) => [...new Set([idOut(d.id), ...namesOf(d)])]), news }
  }
  app.get('/api/devices/pair/tailnet', (c) => c.json(view()))
  app.put('/api/devices/pair/tailnet', async (c) => {
    const p = c.get('principal' as never) as Principal | undefined
    if (!appOwner(p) || p?.kind !== 'owner' || p.via) return c.json({ error: 'Only the home device, in the app, can change this' }, 403)
    const b = body.parse(await c.req.json())
    if (b.lists) {
      const had = lists(ctx), old = new Set([...had.removed, ...had.refused].map((g) => JSON.stringify(g)))
      store(ctx).put({ id: 'tailnet-away', ...b.lists })
      dropCode(ctx, [...b.lists.removed, ...b.lists.refused].filter((g) => !old.has(JSON.stringify(g))).flat())
      // One the owner says no to may have come in by itself before the no.
      for (const d of inside(ctx)) if (d.alone && b.lists.refused.some((g) => meet(g, namesOf(d)))) ended(revokeTree(ctx, d.id, 'owner').revoked)
    }
    if (b.seen) { const n = notices(ctx); keep(ctx, { ...n, came: n.came.filter((x) => !b.seen!.includes(x.id)) }) }
    if (b.paired) saidPaired(ctx, b.paired)
    if (b.told) autoPairTold(ctx)
    if (b.on !== undefined) { store(ctx).put({ id: 'tailnet-pair', on: b.on }); ctx.audit.log('tailnet_pair_set', undefined, { on: b.on }) }
    // One that was let in and never came was not named to the owner, who just said no more of these. It did nothing wrong, so it may ask again once this is on.
    if (b.on === false) for (const d of rows(ctx).list()) if (d.alone && d.unused && !d.revokedAt) { cut(ctx, d.id, { left: true }); ctx.audit.log('device_revoked', undefined, { deviceId: d.id, by: 'owner', unused: true }) }
    return c.json(view())
  })
}
