import { parseSecretRef, SETTINGS_PATHS } from '@boathouse/protocol'
import type { Hono } from 'hono'
import type { Ctx } from '../../ctx.js'
import { open } from '../../secrets.js'
import { readRef } from '../secrets/providers.js'
import { denyNonOwner } from '../../auth.js'
import { HttpError } from '../../util.js'
import { type Account, accounts, choice, creds, forget, GONE, HOLD_CHOICES, type HoldSeconds, net, needsGrant, OFFERED, PALETTE, type Perms, permsOf, SERVICES, type Level, type Service, relogin, removeClient, REVOKE_URL, storeClient } from './client.js'
import { calendars, calPrefs, dropCalendars } from './calendar.js'
import { cursors } from './gmail-trigger.js'
import { clearOutbox } from './outbox.js'
import { drafts } from './widgets.js'

/** Per-Bot choice, one row per Bot: `allowed` null = every account; `default` is used when a call names none. */
export interface BotPrefs { id: string; agentId: string; allowed: string[] | null; default: string | null }
export const prefs = (ctx: Ctx) => ctx.store<BotPrefs>('google_bot_prefs')
export const prefsOf = (ctx: Ctx, agentId: string): { allowed: string[] | null; default: string | null } => {
  const p = prefs(ctx).get(agentId)
  return { allowed: p?.allowed ?? null, default: p?.default ?? null }
}

/** The connected accounts this Bot may use, sorted by email (stable for the prompt cache). */
export const allowedFor = (ctx: Ctx, agentId: string): Account[] => {
  const { allowed } = prefsOf(ctx, agentId)
  return accounts(ctx).list().filter((a) => !allowed || allowed.includes(a.id)).sort((x, y) => x.email.localeCompare(y.email))
}
const list = (rows: Account[]) => rows.map(choice).join(', ')

function usable(ctx: Ctx, agentId: string): { rows: Account[]; ok: Account[] } {
  const rows = allowedFor(ctx, agentId)
  const ok = rows.filter((a) => !a.invalid)
  if (!ok.length) throw new Error(rows.length ? rows.map(relogin).join(' ') : accounts(ctx).list().length ? `The owner has not allowed this Bot to use any Google account (${SETTINGS_PATHS.google}).` : 'Google is not connected.')
  return { rows, ok }
}

/** `account: 'all'`: every allowed account that is signed in. */
export const pickAll = (ctx: Ctx, agentId: string): Account[] => usable(ctx, agentId).ok
/** Background collectors: `pickAll` minus accounts whose level for `service` is Off, so a service the owner turned off is skipped silently, not logged as a failure. */
export const pickReadable = (ctx: Ctx, agentId: string, service: Service): Account[] => pickAll(ctx, agentId).filter((a) => permsOf(a)[service] !== 'off')

/**
 * The account a call runs as. `trusted` (an owner click on a card) names an account directly and skips the Bot's list.
 * Otherwise: the named one (email, label or id), else the default, else the only one; with several and no default a read uses the
 * first (by email) and a write throws asking for an explicit account.
 */
export function pick(ctx: Ctx, agentId: string, want: unknown, write: boolean, trusted?: Record<string, unknown>): Account {
  if (typeof trusted?.account === 'string') {
    const a = accounts(ctx).get(trusted.account)
    if (!a) throw new Error(GONE)
    if (a.invalid) throw new Error(relogin(a))
    return a
  }
  const { rows, ok } = usable(ctx, agentId)
  const w = typeof want === 'string' ? want.trim().toLowerCase() : ''
  if (w) {
    const a = rows.find((x) => x.email.toLowerCase() === w || x.label?.toLowerCase() === w || x.id.toLowerCase() === w)
    if (!a) throw new Error(`Unknown account "${String(want).slice(0, 80)}". Choose one of: ${list(ok)}`)
    if (a.invalid) throw new Error(`${relogin(a)}${ok.length ? ` Choose one of: ${list(ok)}` : ''}`)
    return a
  }
  const d = prefsOf(ctx, agentId).default
  const def = ok.find((a) => a.id === d)
  if (def) return def
  if (ok.length === 1 || !write) return ok[0]!
  throw new Error(`Several Google accounts are available and none is the default: pass "account" as one of: ${list(ok)}`)
}

/** The OWNER's choice of any connected, signed-in account (email, label or id), not limited by a Bot's allowed list. */
export function pickConnected(ctx: Ctx, want: unknown): Account {
  const w = typeof want === 'string' ? want.trim().toLowerCase() : ''
  const a = w ? accounts(ctx).list().find((x) => x.email.toLowerCase() === w || x.label?.toLowerCase() === w || x.id.toLowerCase() === w) : undefined
  if (!a) throw new Error(`Unknown account "${String(want).slice(0, 80)}": choose one of the connected Google accounts`)
  if (a.invalid) throw new Error(relogin(a))
  return a
}

const dto = (a: Account) => ({ id: a.id, email: a.email, ...(a.label ? { label: a.label } : {}), color: a.color, invalid: !!a.invalid, connectedAt: a.connectedAt, holdSeconds: a.holdSeconds ?? 90, perms: permsOf(a), needsGrant: needsGrant(a) })

export const NET_TIMEOUT_MS = 15_000
const revoke = async (ctx: Ctx, a: Account): Promise<void> => {
  try {
    await net.fetch(REVOKE_URL, { method: 'POST', signal: AbortSignal.timeout(NET_TIMEOUT_MS), headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: open(ctx.cfg.dataRoot, a.refresh) }).toString() })
  } catch { /* offline or already revoked: the token is forgotten either way */ }
}

/** Revoke just this account's token and drop everything that belongs to it. */
export async function removeAccount(ctx: Ctx, a: Account): Promise<void> {
  await revoke(ctx, a)
  accounts(ctx).del(a.id)
  forget(ctx, a.id)
  clearOutbox(ctx, a.id)
  drafts(ctx).list().filter((d) => (d.accountId ?? 'main') === a.id).forEach((d) => drafts(ctx).del(d.id))
  cursors(ctx).del(a.id)
  calPrefs(ctx).list().filter((p) => p.id.startsWith(`${a.id}:`)).forEach((p) => calPrefs(ctx).del(p.id))
  dropCalendars(ctx, a.id)
  for (const p of prefs(ctx).list()) {
    if (p.allowed?.includes(a.id) || p.default === a.id) prefs(ctx).put({ ...p, allowed: p.allowed && p.allowed.filter((x) => x !== a.id), default: p.default === a.id ? null : p.default })
  }
  ctx.audit.log('google_account_removed', undefined, { email: a.email })
}

/** Disconnect: every account. */
export async function removeAll(ctx: Ctx): Promise<void> {
  for (const a of accounts(ctx).list()) await removeAccount(ctx, a)
  prefs(ctx).list().forEach((p) => prefs(ctx).del(p.id))
}

const obj = (v: unknown): Record<string, unknown> => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new HttpError(400, 'Expected a JSON object')
  return v as Record<string, unknown>
}

export function accountRoutes(app: Hono, ctx: Ctx): void {
  const one = (id: string): Account => {
    const a = accounts(ctx).get(id)
    if (!a) throw new HttpError(404, 'No such Google account')
    return a
  }
  const clientInfo = () => {
    const c = creds(ctx)
    return c ? { configured: true, source: c.source, clientId: c.id } : { configured: false, source: null }
  }
  app.get('/api/apps/google/client', (c) => c.json(clientInfo()))
  app.put('/api/apps/google/client', async (c) => {
    const no = denyNonOwner(c); if (no) return no // the OAuth client is the owner's
    const b = obj(await c.req.json().catch(() => null))
    const clientId = typeof b.clientId === 'string' ? b.clientId.trim() : ''
    const secret = typeof b.clientSecret === 'string' ? b.clientSecret.trim() : ''
    if (!/^[\w-]+\.apps\.googleusercontent\.com$/.test(clientId)) throw new HttpError(400, 'clientId must end with .apps.googleusercontent.com')
    if (secret.length < 8 || secret.length > 200) throw new HttpError(400, 'clientSecret must be 8 to 200 characters')
    const ref = parseSecretRef(secret)
    if (ref) { try { await readRef(ctx, ref.provider, ref.ref) } catch (e) { throw new HttpError(400, e instanceof Error ? e.message : 'Could not read that reference') } } // checked now, so a wrong one is caught here
    storeClient(ctx, clientId, secret)
    ctx.audit.log('google_client_set', undefined, { clientId })
    return c.json(clientInfo())
  })
  app.delete('/api/apps/google/client', (c) => denyNonOwner(c) ?? (removeClient(ctx), c.json(clientInfo())))
  app.get('/api/apps/google/accounts', (c) => c.json(accounts(ctx).list().map(dto)))
  app.patch('/api/apps/google/accounts/:id', async (c) => {
    one(c.req.param('id'))
    const b = obj(await c.req.json().catch(() => null))
    const a = one(c.req.param('id')) // re-read after the await: a sign-in or sweep may have changed the row (never put a stale one)
    let { label, color } = a
    if (b.label !== undefined) {
      if (b.label !== null && (typeof b.label !== 'string' || b.label.trim().length > 30)) throw new HttpError(400, 'label must be at most 30 characters')
      label = b.label?.toString().trim() || undefined
      if (label && accounts(ctx).list().some((x) => x.id !== a.id && x.label?.toLowerCase() === label!.toLowerCase())) throw new HttpError(409, 'Another account already has that label')
    }
    if (b.color !== undefined) {
      if (typeof b.color !== 'string' || !PALETTE.includes(b.color)) throw new HttpError(400, `color must be one of: ${PALETTE.join(', ')}`)
      color = b.color
    }
    if (b.holdSeconds !== undefined || b.perms !== undefined) { const no = denyNonOwner(c); if (no) return no } // E22: a device never raises autonomy
    let holdSeconds = a.holdSeconds
    if (b.holdSeconds !== undefined) {
      if (!HOLD_CHOICES.includes(b.holdSeconds as HoldSeconds)) throw new HttpError(400, `holdSeconds must be one of: ${HOLD_CHOICES.join(', ')}`)
      holdSeconds = b.holdSeconds as HoldSeconds
    }
    let perms = a.perms
    if (b.perms !== undefined) {
      const p = obj(b.perms)
      for (const [k, v] of Object.entries(p)) if (!SERVICES.includes(k as Service) || !OFFERED[k as Service].includes(v as Level)) throw new HttpError(400, `perms.${k} must be one of: ${SERVICES.includes(k as Service) ? OFFERED[k as Service].join(', ') : 'gmail, calendar, drive'}`)
      perms = { ...permsOf(a), ...p } as Perms
    }
    const { label: _l, ...rest } = a
    return c.json(dto(accounts(ctx).put({ ...rest, ...(label ? { label } : {}), color, ...(holdSeconds !== undefined ? { holdSeconds } : {}), ...(perms ? { perms } : {}) })))
  })
  /** Which Bots may use this account: rewrites every Bot's `allowed` list (null = all stays null when listed; unlisted null becomes "all but this one"). */
  app.put('/api/apps/google/accounts/:id/bots', async (c) => {
    const no = denyNonOwner(c); if (no) return no // widening which Bots use an account raises autonomy
    const a = one(c.req.param('id'))
    const b = obj(await c.req.json().catch(() => null))
    if (!Array.isArray(b.bots) || !b.bots.every((x) => typeof x === 'string' && ctx.agents.get(x))) throw new HttpError(400, 'bots must be a list of Bot ids')
    const listed = new Set(b.bots as string[])
    const others = accounts(ctx).list().map((x) => x.id).filter((x) => x !== a.id)
    for (const g of ctx.agents.list()) {
      const { allowed, default: def } = prefsOf(ctx, g.id)
      const next = listed.has(g.id) ? (allowed && !allowed.includes(a.id) ? [...allowed, a.id] : allowed) : (allowed ?? others).filter((x) => x !== a.id)
      const nextDef = !listed.has(g.id) && def === a.id ? null : def
      if (next !== allowed || nextDef !== def) prefs(ctx).put({ id: g.id, agentId: g.id, allowed: next, default: nextDef })
    }
    return c.json({ bots: ctx.agents.list().filter((g) => allowedFor(ctx, g.id).some((x) => x.id === a.id)).map((g) => g.id) })
  })
  app.delete('/api/apps/google/accounts/:id', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    await removeAccount(ctx, one(c.req.param('id')))
    return c.json({ ok: true })
  })

  /** The account's calendars and whether Boathouse reads each (`included`: the owner's override, else Google's own flag). */
  app.get('/api/apps/google/accounts/:id/calendars', async (c) => {
    const a = one(c.req.param('id'))
    return c.json((await calendars(ctx, a.id)).map((x) => ({ id: x.id, name: x.name, ...(x.color ? { color: x.color } : {}), googleSelected: !!x.googleSelected && !x.hidden, included: x.selected })))
  })
  app.put('/api/apps/google/accounts/:id/calendars', async (c) => {
    const a = one(c.req.param('id'))
    const b = obj(await c.req.json().catch(() => null))
    if (typeof b.calendarId !== 'string' || !b.calendarId || b.calendarId.length > 300) throw new HttpError(400, 'calendarId is required')
    if (b.included !== null && typeof b.included !== 'boolean') throw new HttpError(400, "included must be true, false or null (back to Google's setting)")
    const id = `${a.id}:${b.calendarId}`
    if (b.included === null) calPrefs(ctx).del(id)
    else calPrefs(ctx).put({ id, included: b.included })
    dropCalendars(ctx, a.id)
    return c.json({ ok: true })
  })

  const bot = (id: string) => {
    if (!ctx.agents.get(id)) throw new HttpError(404, 'No such Bot')
    return prefsOf(ctx, id)
  }
  app.get('/api/apps/google/bots/:agentId', (c) => c.json(bot(c.req.param('agentId'))))
  app.put('/api/apps/google/bots/:agentId', async (c) => {
    const no = denyNonOwner(c); if (no) return no // same: which accounts a Bot may use
    const agentId = c.req.param('agentId')
    bot(agentId)
    const b = obj(await c.req.json().catch(() => null))
    const ids = new Set(accounts(ctx).list().map((a) => a.id))
    const known = (x: unknown): x is string => typeof x === 'string' && ids.has(x)
    if (b.allowed !== null && !(Array.isArray(b.allowed) && b.allowed.every(known))) throw new HttpError(400, 'allowed must be null or a list of connected account ids')
    const allowed = b.allowed === null ? null : [...new Set(b.allowed as string[])]
    if (b.default !== null && !known(b.default)) throw new HttpError(400, 'default must be null or a connected account id')
    if (b.default !== null && allowed && !allowed.includes(b.default as string)) throw new HttpError(400, 'default must be one of the allowed accounts')
    prefs(ctx).put({ id: agentId, agentId, allowed, default: (b.default as string | null) ?? null })
    return c.json({ allowed, default: b.default ?? null })
  })
}
