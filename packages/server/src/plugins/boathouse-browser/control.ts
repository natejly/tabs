import type { Ctx } from '../../ctx.js'
import { CtxWeakMap } from '../../rawctx.js'
import { OWNER_HOLD_MS } from '@boathouse/protocol'
import { Control } from '../computer/control.js'

/**
 * Who holds the Bot's browser pages. A separate instance from the box screen's, so the two never block each other. Owner holds a page: Bot actions on it are refused, not queued.
 * Holds are per tab: the Control's key is `tabKey(agentId, tabId)`, so holding one Scout tab leaves Scout's other tabs alone. The bare agent id is the fallback for a hold with no tab
 * (it blocks every tab of that Bot, the safe direction).
 */
const per = new CtxWeakMap<Control>()
export const controlFor = (ctx: Ctx): Control => per.get(ctx) ?? per.set(ctx, new Control()).get(ctx)!

export const tabKey = (id: string, tab?: string): string => (tab ? `${id}#${tab}` : id)

/** The tabs of each Bot that have had a hold or a handoff, so "which tabs are held" can be listed (Control only answers for a key). */
const seen = new CtxWeakMap<Map<string, Set<string>>>()
const seenOf = (ctx: Ctx): Map<string, Set<string>> => seen.get(ctx) ?? seen.set(ctx, new Map()).get(ctx)!
const note = (ctx: Ctx, id: string, tab?: string): void => { if (tab) (seenOf(ctx).get(id) ?? seenOf(ctx).set(id, new Set()).get(id)!).add(tab) }
const tabsOf = (ctx: Ctx, id: string): string[] => [...(seenOf(ctx).get(id) ?? [])]

/** The owner holds this tab (or, with no tab, the Bot's whole browser). */
export const holds = (ctx: Ctx, id: string, tab?: string): boolean => { const c = controlFor(ctx); return c.active(id) || (!!tab && c.active(tabKey(id, tab))) }
/** The Bot must not act on this tab: held, a handoff waiting on it, or inside the hand-back grace. */
export const blocks = (ctx: Ctx, id: string, tab?: string): boolean => { const c = controlFor(ctx); return c.blocksBot(id) || (!!tab && c.blocksBot(tabKey(id, tab))) }
/** The tabs of this Bot the owner holds right now. */
export const heldTabs = (ctx: Ctx, id: string): string[] => tabsOf(ctx, id).filter((t) => controlFor(ctx).active(tabKey(id, t)))
/** Any tab of this Bot held or waiting on a handoff: the idle sweep must not close its browser. */
export const busyHeld = (ctx: Ctx, id: string): boolean => { const c = controlFor(ctx); return c.active(id) || c.handoffPending(id) || tabsOf(ctx, id).some((t) => c.active(tabKey(id, t)) || c.handoffPending(tabKey(id, t))) }
export const handoffPending = (ctx: Ctx, id: string, tab?: string): boolean => { const c = controlFor(ctx); return c.handoffPending(tabKey(id, tab)) }
/**
 * Soft hold: the owner clicked, typed or scrolled in this tab (desktop main reports real input only, relay `owner-input`). While it is on the Bot may read the tab but not act on it;
 * it drops OWNER_HOLD_MS after the last input, and only that: nothing a Bot calls reaches it. Taking and dropping it bump the tab's epoch so refs from before die.
 * Lazy expiry: every question about it settles it first. Not persisted (a restart forgets it).
 */
const soft = new CtxWeakMap<{ at: Map<string, number>; epoch: Map<string, number> }>()
const softOf = (ctx: Ctx) => soft.get(ctx) ?? soft.set(ctx, { at: new Map(), epoch: new Map() }).get(ctx)!
export function softHeld(ctx: Ctx, id: string, tab?: string): boolean {
  if (!tab) return false
  const s = softOf(ctx), k = tabKey(id, tab), at = s.at.get(k)
  if (at === undefined) return false
  if (controlFor(ctx).now() - at < OWNER_HOLD_MS) return true
  s.at.delete(k); s.epoch.set(k, (s.epoch.get(k) ?? 0) + 1)
  return false
}
export function ownerInput(ctx: Ctx, id: string, tab: string): void {
  const s = softOf(ctx), k = tabKey(id, tab)
  if (!softHeld(ctx, id, tab)) s.epoch.set(k, (s.epoch.get(k) ?? 0) + 1)
  s.at.set(k, controlFor(ctx).now())
}
/** Snapshot refs go stale when the owner takes or hands back the tab (or the whole Bot), or starts or stops using it. */
export const epochOf = (ctx: Ctx, id: string, tab?: string): number => { const c = controlFor(ctx); softHeld(ctx, id, tab); return c.epoch(id) + (tab ? c.epoch(tabKey(id, tab)) + (softOf(ctx).epoch.get(tabKey(id, tab)) ?? 0) : 0) }
export const botActed = (ctx: Ctx, id: string, tab?: string): void => controlFor(ctx).botActed(tabKey(id, tab))

export function take(ctx: Ctx, id: string, tab?: string): void { note(ctx, id, tab); controlFor(ctx).start(tabKey(id, tab)) }

/**
 * Exclusive per-tab claim: the first Bot that acts on a tab owns it, and another Bot's actions on it are refused. Tab ids are the relay's `t<webContentsId>`, which are unique
 * across Bots, so this only bites if two Bots ever share a tab (a crew sharing a Preview tab, later).
 * ponytail: in memory, released on tab close or Bot delete; no TTL.
 */
const claims = new CtxWeakMap<Map<string, string>>()
const claimsOf = (ctx: Ctx): Map<string, string> => claims.get(ctx) ?? claims.set(ctx, new Map()).get(ctx)!
export function claim(ctx: Ctx, id: string, tab?: string): boolean {
  if (!tab) return true
  const m = claimsOf(ctx), who = m.get(tab)
  if (who && who !== id) return false
  m.set(tab, id)
  return true
}
export const release = (ctx: Ctx, tab: string): void => void claimsOf(ctx).delete(tab)
export const claimedTabs = (ctx: Ctx, id: string): string[] => [...claimsOf(ctx)].filter(([, who]) => who === id).map(([t]) => t)
export function releaseAll(ctx: Ctx, id: string): void { const m = claimsOf(ctx); for (const [t, who] of m) if (who === id) m.delete(t); seenOf(ctx).delete(id) }

/**
 * Owner pressed "Done, hand back": settle a waiting handoff (or just end an owner take-over) for this tab. With no tab it settles the Bot-wide hold and every tab that has one
 * (the inbox's "I'm done" does not know the tab). True if anything was released.
 */
export function handBack(ctx: Ctx, id: string, note?: string, tab?: string): boolean {
  const c = controlFor(ctx)
  const keys = tab ? [tabKey(id, tab)] : [id, ...tabsOf(ctx, id).map((t) => tabKey(id, t))]
  let any = false
  for (const k of keys) {
    if (!c.active(k)) { if (!c.awaitingHandback(k)) continue; c.start(k) }
    any = c.stop(k, note) || any
  }
  return any
}

/** The owner declined the handoff card: cancel the wait on this tab, or on every tab with no tab given. */
export function cancelHandoff(ctx: Ctx, id: string, tab?: string): boolean {
  const c = controlFor(ctx)
  const keys = tab ? [tabKey(id, tab)] : [id, ...tabsOf(ctx, id).map((t) => tabKey(id, t))]
  return keys.map((k) => c.cancelHandoff(k)).some(Boolean)
}

/** A handoff is about to wait on this tab. */
export function noteHandoffTab(ctx: Ctx, id: string, tab: string): void { note(ctx, id, tab) }
