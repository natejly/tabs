import crypto from 'node:crypto'
import { HIDDEN } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { openV, sealV } from '../vault/secure.js'

/**
 * Passwords the owner copied to a Bot (Settings > Browser > Logins for Bots), kept for ONE use: the server's own sign-in fill in that Bot's browser (autofill.ts).
 * Each row is sealed with the server's existing secret store (vault/secure.ts: the Keychain key on a Mac, the data root's secret key elsewhere). Nothing here is ever
 * returned by a route, put in a tool result, a prompt, a log or the audit: the only readers are `secretsFor` (the fill, then it drops the plaintext) and `scrubPasswords`
 * (which removes them from text on its way to the model). Rows are per (Bot, site) and go with a sign-out, a Bot's deletion or an expiry.
 */
interface Row { id: string; agentId: string; site: string; origin: string; username: string; sealed: string; at: number }
const rows = (ctx: Ctx) => ctx.store<Row>('boathouse_browser_vault')
const idOf = (agentId: string, origin: string, username: string) => `${agentId}:${crypto.createHash('sha256').update(`${origin}\0${username}`).digest('hex').slice(0, 24)}`
const MAX_PER_SITE = 20
/** Shorter than this and a scrub would hide ordinary words. Real passwords are longer; a shorter one is still filled, just not scrubbed from page text. */
const MIN_SCRUB = 4

export interface Secret { origin: string; username: string; password: string }

/** Replaces this Bot's saved passwords for the site with these. Returns how many were kept. Callers zero their copy. */
export function putPasswords(ctx: Ctx, agentId: string, site: string, list: Secret[]): number {
  dropPasswords(ctx, agentId, [site])
  let n = 0
  for (const s of list.slice(0, MAX_PER_SITE)) {
    if (!s.password) continue
    rows(ctx).put({ id: idOf(agentId, s.origin, s.username), agentId, site, origin: s.origin, username: s.username, sealed: sealV(ctx, JSON.stringify({ p: s.password })), at: Date.now() })
    n++
  }
  return n
}

export function dropPasswords(ctx: Ctx, agentId: string, sites?: string[]): void {
  for (const r of rows(ctx).list(agentId)) if (!sites || sites.includes(r.site)) rows(ctx).del(r.id)
}
export const dropAllPasswords = (ctx: Ctx, agentId: string): void => rows(ctx).delByAgent(agentId)
/** How many passwords this Bot holds, per site. Counts only. */
export function passwordCounts(ctx: Ctx, agentId: string): Map<string, number> {
  const m = new Map<string, number>()
  for (const r of rows(ctx).list(agentId)) m.set(r.site, (m.get(r.site) ?? 0) + 1)
  return m
}

/** The newest copy time per site for this Bot (no values). */
export function passwordSites(ctx: Ctx, agentId: string): Map<string, number> {
  const m = new Map<string, number>()
  for (const r of rows(ctx).list(agentId)) m.set(r.site, Math.max(m.get(r.site) ?? 0, r.at))
  return m
}

const pwOf = (ctx: Ctx, r: Row): string | undefined => { try { return (JSON.parse(openV(ctx, r.sealed)) as { p?: string }).p } catch { return undefined } }

/** The logins for exactly this origin (scheme, host and port), newest first. Only the sign-in fill calls this. */
export function secretsFor(ctx: Ctx, agentId: string, origin: string): { username: string; password: string }[] {
  return rows(ctx).list(agentId).filter((r) => r.origin === origin).sort((a, b) => b.at - a.at).flatMap((r) => { const p = pwOf(ctx, r); return p ? [{ username: r.username, password: p }] : [] })
}

/** `text` with this Bot's saved passwords replaced (as typed, URL-encoded and JSON-escaped). Free when the Bot has none. Registered as the plugin's scrubToolResult, so every tool result goes through it. */
export function scrubPasswords(ctx: Ctx, agentId: string, text: string): string {
  const list = rows(ctx).list(agentId)
  if (!list.length || !text) return text
  let out = text
  for (const r of list) {
    const p = pwOf(ctx, r)
    if (!p || p.length < MIN_SCRUB) continue
    for (const v of new Set([p, encodeURIComponent(p), JSON.stringify(p).slice(1, -1), Buffer.from(p).toString('base64')])) if (v.length >= MIN_SCRUB && out.includes(v)) out = out.split(v).join(HIDDEN)
  }
  return out
}
