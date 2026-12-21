import type { Ctx } from '../../ctx.js'
import { readPower, type PowerState } from '../retrieval/power.js'

/** What each power profile does to the polling intervals (automation-29): Performance polls twice as often, Battery saver a third as often. */
export const PROFILE_SCALE = { performance: 0.5, balanced: 1, battery: 3 } as const

let cached: { at: number; p: PowerState } | undefined
/** Mains, Low Power Mode and screen lock. readPower() spawns three short commands, so it is read at most every 30 s. Test seam: `power.read`. */
export const power = { read: readPower }
export function hostPower(now = Date.now()): PowerState {
  if (!cached || now - cached.at > 30_000) cached = { at: now, p: power.read() }
  return cached.p
}
export const resetPowerCache = (): void => { cached = undefined }

const scale = (ctx: Ctx): number => PROFILE_SCALE[ctx.settings.get().powerProfile] ?? 1
/** `ms` stretched or shrunk by the power profile. */
export const scaledMs = (ctx: Ctx, ms: number): number => ms * scale(ctx)

/** Why opportunistic background work (fetches, PR polls, CLI probes) should wait now, or undefined when it may run. Pure over its inputs. */
export function pausedFor(s: { powerProfile: string; pauseWhenLocked: boolean; pauseWhenLowPower: boolean }, p: PowerState): string | undefined {
  if (s.pauseWhenLocked && p.locked) return 'the screen is locked'
  if (s.pauseWhenLowPower && p.lowPower) return 'Low Power Mode is on'
  if (s.powerProfile === 'battery' && !p.ac) return 'Battery saver is on and the Mac is on battery'
  return undefined
}
export const backgroundPaused = (ctx: Ctx): string | undefined => (ctx.settings.get().halted ? undefined : pausedFor(ctx.settings.get(), hostPower()))

/** Visibility leases: a client that is showing a scope renews it; Battery saver only does opportunistic work for scopes that hold one (45 s default, as T3). */
export const LEASE_TTL_MS = 45_000
const leases = new Map<string, number>()
let anyLease = false
const MAX_LEASES = 500
export function touchLease(scope: string, now = Date.now(), ttl = LEASE_TTL_MS): void {
  for (const [k, v] of leases) if (v < now) leases.delete(k)
  if (leases.size >= MAX_LEASES && !leases.has(scope)) return // a flood of scope names cannot grow the map; real scopes are a few sessions
  anyLease = true; leases.set(scope, now + ttl)
}
export function leased(scope: string, now = Date.now()): boolean { return (leases.get(scope) ?? 0) > now }
/** Work for `scope` may run: always on Balanced and Performance; on Battery saver only while a client looks at it. A server nobody ever reported to (no app attached since boot) is not starved. */
export function lookedAt(ctx: Ctx, scope: string, now = Date.now()): boolean {
  return ctx.settings.get().powerProfile !== 'battery' || !anyLease || leased(scope, now)
}
export const resetLeases = (): void => { leases.clear(); anyLease = false }
