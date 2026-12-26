import { registrableDomain } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { CtxWeakMap } from '../../rawctx.js'

/**
 * Good manners per site, shared by every Bot: page loads on one site are spaced out, and a site that showed a bot check is left alone for a while.
 * Opening it again right away is what turns one check into a block. In memory: a restart starts clean.
 */
interface Site { loaded: number; checks: number; until: number; turn?: WeakRef<object> }
const GAP_MS = 1500
const REST_MS = 15 * 60_000
const REST_MAX_MS = 4 * 3_600_000
const KEEP = 300

const byCtx = new CtxWeakMap<Map<string, Site>>()
const keyOf = (url: string): string | undefined => { try { return registrableDomain(new URL(url).hostname) || undefined } catch { return undefined } }
function siteFor(ctx: Ctx, url: string, make = false): Site | undefined {
  const k = keyOf(url)
  if (!k) return undefined
  let m = byCtx.get(ctx)
  if (!m) byCtx.set(ctx, (m = new Map()))
  const s = m.get(k)
  if (s || !make) return s
  if (m.size >= KEEP) m.delete(m.keys().next().value!) // oldest first: a Map keeps insertion order
  const n: Site = { loaded: 0, checks: 0, until: 0 }
  m.set(k, n)
  return n
}

/** This page is a bot check: the site rests 15 minutes, doubling each time in a row, at most 4 hours. */
export function noteCheck(ctx: Ctx, url: string, turn?: object, now = Date.now()): void {
  const s = siteFor(ctx, url, true)
  if (!s) return
  if (s.until > now && s.turn?.deref() === turn) return // the same page read again
  s.checks++
  s.until = now + Math.min(REST_MAX_MS, REST_MS * 2 ** (s.checks - 1))
  s.turn = turn && new WeakRef(turn)
}
/** The owner passed the check, or the site loaded normally. */
export function noteClear(ctx: Ctx, url: string): void { const s = siteFor(ctx, url); if (s) { s.checks = 0; s.until = 0; s.turn = undefined } }

/** Why this site should not be opened now, else undefined. A new message from the owner is a reason to try again once; the same turn, or a turn nobody is sitting at, is not. */
export function resting(ctx: Ctx, url: string, turn: { source?: string }, now = Date.now()): string | undefined {
  const s = siteFor(ctx, url)
  if (!s || s.until <= now) return undefined
  if (turn.source === 'user' && s.turn?.deref() !== turn) return undefined
  return `${keyOf(url)} showed a bot check, so it is left alone for another ${Math.max(1, Math.ceil((s.until - now) / 60_000))} min: opening it again now makes it stricter. Use web_search, web_fetch or another source. If only this site will do, tell the owner; if its check is still open in a tab, call handoff (reason captcha) there.`
}

/** Waits until this site may be loaded again (at most the gap), then books the load. */
export async function pace(ctx: Ctx, url: string, signal?: AbortSignal): Promise<void> {
  const s = siteFor(ctx, url, true)
  if (!s) return
  const wait = s.loaded + GAP_MS - Date.now()
  s.loaded = Date.now() + Math.max(0, wait) // booked before waiting, so two Bots do not land together
  if (wait > 0 && !signal?.aborted) await new Promise<void>((r) => { const t = setTimeout(r, wait); signal?.addEventListener('abort', () => { clearTimeout(t); r() }, { once: true }) })
}
