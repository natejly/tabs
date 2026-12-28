import crypto from 'node:crypto'
import type { Context, Hono } from 'hono'
import { z } from 'zod'
import { COMMANDS_SETTINGS, isTailnetBindHost, isTailnetIpv4, PLATFORMS } from '@tabs/protocol'
import { isAddress, oneComputer } from '@tabs/protocol/access'
import type { PairScope, CommandsSetting, Device, DeviceCommands, Machine, DeviceRefreshResponse, Entry, PairCompleteResponse, PairGrant, PairStartResponse, Platform, Principal } from '@tabs/protocol'
import { bindView, listenExtra, writeExtraBind } from '../../bind.js'
import { appOwner, fromSshRelay, clientKey, isCli, closeSessions, isLoopback, isTailnet, isThisComputer, ownerOnly, tailscaleLogin } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { open, seal } from '../../secrets.js'
import { HttpError, uid } from '../../util.js'
import { instanceInfo } from '../../instance.js'
import { DEFAULT_SERVER, post } from '../notify/push.js'
import type { PluginManifest } from '../types.js'
import { aloneRoutes, alsoAlone, autoPair, autoPairTold, cameAlone, cameIn, isComputer, isIn, isLink, isOver, keptOut, letBack, linksBack, linksOf, markLeft, shutOut, unasked, wasEnded } from './alone.js'
import { dropOffer, pairBackRoutes } from './pairback.js'
import { Pairing } from './pairing.js'
import { closeForwards, tunnelRoutes, tunnelUpgrades } from './ports.js'
import { dropLinkedPeers, meshRoutes, notifyRevoked, selfAddresses, startMesh, phoneAddress } from './mesh.js'
import { idIn, idOut, machineIdIn, phoneClick, pingReason } from './rules.js'
import { callerAt, type Caller } from './tailnetid.js'
import { callerIp, isJson, localIp, nonceRoute, plainTailnet, vouched, vouchRoute } from './vouch.js'
import { CtxWeakMap, rawCtx } from '../../rawctx.js'

export interface DeviceRow { id: string; label: string; platform: Platform; tokenHash: string; createdAt: number; lastSeenAt: number; pairedVia?: string; revokedAt?: number
  /** Set at pairing from what the code was minted with, never by the device. `owner` makes the token resolve to the owner principal; absent is limited. */
  grant?: 'owner'
  /** Set at pairing from the code, never by the device: the token reaches only the paths this scope allows (auth.ts scopeAllows). */
  scope?: PairScope
  /** The owner-grant device whose token minted the code this one redeemed; null/absent when the real owner token minted it. Revoking the parent revokes this device too. */
  parentDeviceId?: string
  /** Idle expiry (ms epoch), slid forward on use. Rows from before expiry existed fall back to lastSeenAt + TTL. */
  expiresAt?: number
  /** The token before the last refresh keeps working until `prevValidUntil`, so in-flight requests and open streams survive the swap. */
  prevTokenHash?: string; prevValidUntil?: number
  /** The successor minted by the last refresh, sealed at rest, until a request authenticates with it (the client holds it). A refresh replayed with the previous token returns it again, so a lost response is retryable. */
  pendingTokenSealed?: string; pendingExpiresAt?: number
  /** Issued for another linked server's client: that server and the client's device id there. Revoking either side revokes both (mesh.ts). */
  meshOrigin?: { server: string; deviceId: string }
  /** Origin rows only: the linked servers this device joined, so revoking it tells them. */
  meshIssued?: string[]
  /** One with a `meshOrigin` that the owner revoked here: that server's word does not bring it back. */
  shut?: true
  /** Paired without a code and its token not used yet: that computer may never have got it (it quit, or the answer was lost), so it may ask again. */
  unused?: true
  /** Paired by itself, with no code. */
  alone?: true
  /** Ended, but not by a no of the owner here (its own app or server left, a link was undone, it was never used): it may come back. */
  left?: true
  /** Ended, but not by a word of the owner here about that computer: it left itself (`tabs-daemon remove`), the link it came through was undone, or the server that vouched for it ended it. It does not come back by itself, but its own server may go on running things here. */
  notHere?: true
  /** A link for coding sessions that ended with the access of its computer, whose sign-in had this id. Absent on one that the owner ended on its own: that one does not come back. */
  along?: string
  /** What Tailscale calls the computer it is on (address, DNS name, node id), as far as known: revoked, it stays out under another machine id too. The machine id is among them where the row had to give it up (enroll). */
  names?: string[]
  /** The address among them whose computer Tailscale has not named yet: asked again when it is used, and before a Revoke. */
  unnamed?: string }

export const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex')
const TOUCH_MS = 60_000
export const TOKEN_TTL_MS = 30 * 86_400_000
export const REFRESH_GRACE_MS = 24 * 3_600_000 // the rotated-out token stays valid while its successor is unacknowledged
export const expiryOf = (d: DeviceRow) => d.expiresAt ?? d.lastSeenAt + TOKEN_TTL_MS
/** An owner-grant device acting as the owner. */
const isViaDevice = (p: Principal | undefined) => p?.kind === 'owner' && !!p.via
export const grantOf = (d: DeviceRow): PairGrant => d.grant ?? 'device'
/** The paired device behind a request: its own token, or an owner-grant token that acts as the owner. */
export const deviceIdOf = (p: Principal | undefined) => (p?.kind === 'device' ? p.deviceId : p?.via)
const expiredLogged = new CtxWeakMap<Set<string>>() // one device_expired audit per device per process, not one per rejected request
export const rows = (ctx: Ctx) => ctx.store<DeviceRow>('devices')
/** Live devices added (directly or through a chain of owner-grant devices) by `id`. The chain goes on through one that left: what it added may have stayed. */
export function descendants(ctx: Ctx, id: string): string[] {
  const out: string[] = [], seen = new Set([id])
  for (let queue = [id]; queue.length;) {
    const cur = queue.shift()!
    for (const r of rows(ctx).list()) if (r.parentDeviceId === cur && !seen.has(r.id)) { seen.add(r.id); if (!r.revokedAt) out.push(r.id); queue.push(r.id) }
  }
  return out
}
/** Its sign-in was ended. Asked again after a request waited for something: what it adds then would outlive it. */
export const ended = (ctx: Ctx, id: string | undefined): boolean => !!id && !!rows(ctx).get(id)?.revokedAt
// One pairing state per server; keyed by ctx so tests with several contexts stay apart.
const pairings = new CtxWeakMap<Pairing>()
const pairing = (ctx: Ctx) => pairings.get(ctx) ?? (pairings.set(ctx, new Pairing()), pairings.get(ctx)!)

const B32 = 'abcdefghijklmnopqrstuvwxyz234567'
/** 32 random bytes as 52 base32 characters (5 bits each, the last one padded with zeros). */
function newPhoneTopic(): string {
  let bits = '', out = ''
  for (const b of crypto.randomBytes(32)) bits += b.toString(2).padStart(8, '0')
  for (let i = 0; i < bits.length; i += 5) out += B32[parseInt(bits.slice(i, i + 5).padEnd(5, '0'), 2)]
  return out
}
/** Everything a `runner` token may call: what its daemon needs to connect, to stay paired and to leave (daemon/src/servers.ts, cli.ts). A closed scope, so a new line here is the only way to widen it. */
const RUNNER_ROUTES = ['POST /api/uc/credential', 'GET /api/instance', 'GET /api/devices/me', 'POST /api/devices/me/refresh', 'DELETE /api/devices/me']
/** Under TABS_EXEC=strict, code that a Bot or a repository chose runs in other accounts of this computer, so no program here gets more than `runner`, whatever code it holds. */
const runnersOnly = (ctx: Ctx, c: Context): boolean => ctx.cfg.exec === 'strict' && isThisComputer(c)

const settings = (ctx: Ctx) => ctx.store<{ id: string; topicSealed?: string; origin?: string }>('device_settings')
export function serveOrigin(ctx: Ctx): string | undefined {
  return settings(ctx).get('serve')?.origin
}
function rememberServe(ctx: Ctx, url: string): void {
  try {
    const u = new URL(url)
    if (u.protocol === 'https:') settings(ctx).put({ id: 'serve', origin: u.origin })
  } catch { /* a bad pair URL just leaves the app-scheme click */ }
}
/** Made on first ask and kept; the phone subscribes to it in the ntfy app. */
/** Revoking a phone kills its ntfy subscription too: dropping the topic mints a fresh one on the next ask, and the remaining phones re-subscribe. */
function rotatePhoneTopic(ctx: Ctx, d: DeviceRow): boolean {
  if (d.platform !== 'ios') return false
  settings(ctx).del('phone')
  ctx.audit.log('phone_topic_rotated', undefined, { deviceId: d.id })
  return true
}
function phoneTopic(ctx: Ctx): string {
  const cur = settings(ctx).get('phone')
  if (cur?.topicSealed) return open(ctx.cfg.dataRoot, cur.topicSealed)
  const topic = newPhoneTopic()
  settings(ctx).put({ id: 'phone', topicSealed: seal(ctx.cfg.dataRoot, topic) })
  return topic
}

const ID = /^[A-Za-z0-9_-]{1,64}$/
const PINGS_PER_HOUR = 20
export const hasPhone = (ctx: Ctx) => rows(ctx).list().some((d) => d.platform === 'ios' && !d.revokedAt)

/**
 * Wake the phone for what needs the owner. The push carries no names or text: the app opens the chat and reads it over the tunnel.
 * Once per entry and reason (streaming re-publishes the same entry); non-approvals share 20 an hour (in memory, lost on restart).
 */
function watchPhone(ctx: Ctx): () => void {
  const done = new Set<string>()
  let recent: number[] = []
  return ctx.hub.subscribe((ch, p) => {
    if (ch !== 'entry') return
    const e = p as Entry
    const reason = pingReason(e)
    if (!reason || done.has(`${e.entryId}:${reason}`) || !hasPhone(ctx) || !ctx.settings.get().budget.ntfy) return
    if (reason !== 'approval') {
      const now = Date.now()
      recent = recent.filter((t) => now - t < 3_600_000)
      if (recent.length >= PINGS_PER_HOUR) return
      recent.push(now)
    }
    if (done.size > 2000) done.clear() // ponytail: forgets old keys wholesale; a re-sent old entry could ping twice, which is harmless
    done.add(`${e.entryId}:${reason}`)
    post(DEFAULT_SERVER, phoneTopic(ctx), { title: 'Tabs', message: 'Check Tabs', urgent: reason === 'approval', click: phoneClick(serveOrigin(ctx), e.agentId, e.entryId) })
      .catch((err) => ctx.audit.log('phone_ping_failed', undefined, { error: err instanceof Error ? err.name : 'error' })) // never the topic
  })
}

/** A device pairing code minted by another plugin (SSH environments), with the same audit line as the owner's `pair/start`. The code is never logged. */
export function mintPairCode(ctx: Ctx, url: string, label: string): string {
  const out = pairing(ctx).start(url, 'device', false, label, undefined, undefined, { relay: true })
  ctx.audit.log('pair_code_minted', undefined, { grant: 'device', canUseSaved: false, expiresAt: out.expiresAt, via: 'ssh_environment' })
  return out.code
}

const completeBody = z.object({ code: z.string().min(1).max(64), label: z.string().min(1).max(200), platform: z.enum(PLATFORMS as [Platform, ...Platform[]]), machineId: machineIdIn.optional() })

/** Test seam: who a tailnet caller is (tailnetid.ts asks tailscaled), and whether the Tabs there asked (vouch.ts asks it). */
export const tailnetSeam = { callerAt, vouched }
/** The Tailscale address in what clientKey (auth.ts) says of a request: its own, or the one `tailscale serve` here passed on. */
const placeOf = (from: string): string[] => { const ip = from.replace(/^::ffff:/i, ''); return isTailnetIpv4(ip) || TAILNET6.test(ip) ? [ip] : [] }
const TAILNET6 = /^fd7a:115c:a1e0:/i
/** Whose sign-in is kept with all that Tailscale calls its computer, as what goes with a computer, and what keeps one out, is found by that. A sign-in for another part of this server, or a browser's, has its address only. */
const byAllNames = (d: Pick<DeviceRow, 'platform' | 'scope'>): boolean => isComputer(d) && (!d.scope || d.scope === 'code' || d.scope === 'runner')
/** Keeps the address a sign-in is used from: it was made before names were kept, or its computer has a new one. A link that is seen only now to be of a computer whose access was ended goes too: undefined when that is this one. */
function located(ctx: Ctx, d: DeviceRow, from: string): DeviceRow | undefined {
  const [at] = placeOf(from)
  if (!at || d.platform === 'ios') return d
  let now = d
  if (!d.names?.includes(at)) {
    const names = [...(d.names ?? []).filter((n) => !(TAILNET6.test(at) ? TAILNET6.test(n) : isTailnetIpv4(n))), at]
    now = rows(ctx).put({ ...d, names, unnamed: byAllNames(d) ? at : undefined })
    const out = wasEnded(ctx, names)
    if (out && !isIn(ctx, d.names ?? [])) endLinks(ctx, { id: out.id, names }, 'owner') // not when that address was the ended one's, and its computer is in at the old one
  }
  if (now.unnamed) void learnNames(ctx, now.unnamed, now !== d)
  return ended(ctx, d.id) || doubtful(ctx, now) ? undefined : now
}
/** A link that comes from where an ended computer was, and is known by other names: it may be that one, new to Tailscale. It waits until Tailscale said whose it is. */
const doubtful = (ctx: Ctx, d: DeviceRow): boolean => d.scope === 'code' && !!d.unnamed && !isIn(ctx, d.names ?? []) && rows(ctx).list().some((x) => isOver(x) && !!x.names?.includes(d.unnamed!) && !oneComputer(x.names, d.names ?? []))
/** Asks Tailscale here whose the address is, for the sign-ins that wait for that. */
const learnNames = (ctx: Ctx, ip: string, anew: boolean): Promise<void> => whoIs(ctx, ip, anew).then((who) => named(ctx, ip, who)).catch(() => {}) // this server is stopping
/** A computer that was taken out of Tailscale and added again has another address, node id and DNS name. The new ones go beside the earlier ones, as other sign-ins of it may have only those. */
function named(ctx: Ctx, ip: string, who: Caller): void {
  if (who === 'unknown') return
  const its = who === 'other' ? [] : who.names, own = its.filter((n) => !isAddress(n))
  for (const { id } of rows(ctx).list().filter((d) => d.unnamed === ip)) {
    const d = rows(ctx).get(id)!
    rows(ctx).put({ ...d, unnamed: undefined, ...(its.length ? { names: [...new Set([...(d.names ?? []).filter((n) => n === ip || !isAddress(n)), ...its])] } : {}) })
    const out = wasEnded(ctx, own) // by these alone: another computer may have had the address
    if (!out) continue
    if (d.createdAt <= out.revokedAt! && alsoAlone(ctx, out).includes(id)) revoke(ctx, id, 'owner') // it would have ended with that one
    endLinks(ctx, { id: out.id, names: own }, 'owner')
  }
}
/** Before the owner's no is compared with the sign-ins here: the names of those that still wait for them. */
export const learnAll = async (ctx: Ctx): Promise<void> => { await Promise.all([...new Set(rows(ctx).list().flatMap((d) => d.unnamed ?? []))].map((ip) => learnNames(ctx, ip, true))) }
/** Its links for coding sessions end with a computer's access. */
const endLinks = (ctx: Ctx, d: Pick<DeviceRow, 'id' | 'names'>, by: string, more?: Partial<DeviceRow>): void => { for (const x of linksOf(ctx, d.names ?? [])) revokeTree(ctx, x, by, false, { ...more, along: d.id }) }
/** This server's own computer. */
export const homeId = (ctx: Ctx): string | undefined => ctx.bridge.listMachines().find((m) => m.home)?.machineId
const asked = new CtxWeakMap<Map<string, { who: Promise<Caller>; until: number }>>()
/** Who is at that address, by Tailscale here. Kept for half a minute: every own computer looks here every minute, and a linked one asks all the time. */
function whoIs(ctx: Ctx, ip: string, anew = false): Promise<Caller> {
  const m = asked.get(ctx) ?? (asked.set(ctx, new Map()), asked.get(ctx)!), now = Date.now()
  for (const [k, x] of m) if (x.until <= now || (anew && k === ip)) m.delete(k)
  const x = m.get(ip) ?? { who: tailnetSeam.callerAt(ip), until: now + 30_000 }
  m.set(ip, x)
  return x.who
}

type Enrolling = Omit<z.infer<typeof completeBody>, 'code'>
/** Why this machine id cannot be paired now, if so. `yes`: this is that computer, with the owner's code for full control. */
function refusePaired(ctx: Ctx, b: Enrolling, yes = (_: DeviceRow): boolean => false): string | undefined {
  // A machine id the server already knows (hello or credential) is replaceable only when its own device row is revoked, expired, never used (that computer paired by itself and may not have got its token), or was made with no code and the owner now gives one; a credential-only machine is never claimable here.
  const existing = b.machineId ? rows(ctx).get(b.machineId) : undefined
  const replaceable = !!existing && (!!existing.revokedAt || Date.now() > expiryOf(existing) || !!existing.unused || (!!existing.alone && yes(existing)))
  if (b.machineId && (ctx.bridge.isHome(b.machineId) || (existing && !replaceable))) return 'That computer is already paired.'
  if (b.machineId && !existing && ctx.bridge.known(b.machineId)) return 'This server already knows that computer from a connection that was not paired. Remove it in Settings › Serving first, then pair again.'
  return undefined
}

/** Makes the device row and its token. The caller has checked the code (or the tailnet identity) and `refusePaired`. */
function enroll(ctx: Ctx, b: Enrolling, m: { grant: PairGrant; secrets: boolean; label?: string; by?: string; scope?: PairScope; unnamed?: string }, its: string[], login?: string, via?: 'tailnet'): PairCompleteResponse {
  const { grant, secrets, label: named, by, scope } = m
  const deviceToken = crypto.randomBytes(32).toString('hex')
  const deviceId = b.machineId ?? uid()
  const now = Date.now()
  const label = named ?? b.label // the minter may name the device (`pnpm pair --label`)
  const was = rows(ctx).get(deviceId), names = was?.names && oneComputer(was.names, its) ? [...new Set([...its, ...was.names.filter((n) => !isAddress(n))])] : its // what it was called before, as its links may have only that
  const issued = was?.meshIssued // what an earlier sign-in got on the linked servers still works there, so revoking this one has to reach them
  rows(ctx).put({ id: deviceId, label, platform: b.platform, tokenHash: sha(deviceToken), createdAt: now, lastSeenAt: now, expiresAt: now + TOKEN_TTL_MS, ...(login ? { pairedVia: login } : {}), ...(grant === 'owner' ? { grant } : {}), ...(scope ? { scope } : {}), ...(by ? { parentDeviceId: by } : {}), ...(names.length && b.platform !== 'ios' ? { names, ...(m.unnamed ? { unnamed: m.unnamed } : {}) } : {}), ...(via ? { unused: true as const, alone: true as const } : {}), ...(issued ? { meshIssued: issued } : {}) })
  // A re-pair starts from nothing: the old credential and secrets flag go first, then the flag is exactly what the code carried. Secrets need a machine id to name the machine; a code that cannot be tied to one grants none.
  if (b.machineId) ctx.bridge.revokeCredential(deviceId)
  if (grant === 'owner' && !scope && isComputer(b)) linksBack(ctx, deviceId, names)
  const secretsGranted = secrets && !!b.machineId && b.platform !== 'ios'
  if (secretsGranted) ctx.bridge.setSecrets(deviceId, true) // audits machine_secrets itself
  ctx.audit.log('device_paired', undefined, { deviceId, label, platform: b.platform, tailscaleLogin: login, ...(via ? { via } : {}), grant, canUseSaved: secretsGranted, ...(scope ? { scope } : {}), ...(by ? { parentDeviceId: by } : {}) }) // never the token or code
  if (grant === 'owner') ctx.audit.log('device_owner_granted', undefined, { deviceId, label })
  return { deviceId, deviceToken, expiresAt: now + TOKEN_TTL_MS, grant, secrets: secretsGranted, ...(scope ? { scope } : {}) } satisfies PairCompleteResponse
}

function publicRoutes(app: Hono, ctx: Ctx): void {
  // Link target for the phone ping: bounces to the app. No auth and nothing to read; ids are validated, and the charset has no HTML-special characters.
  app.get('/open', (c) => {
    const agent = c.req.query('agent') ?? '', entry = c.req.query('entry')
    if (!ID.test(agent) || (entry !== undefined && !ID.test(entry))) return c.text('Bad link', 400)
    const url = `boathouse://chat/${agent}${entry ? `?entry=${entry}` : ''}`
    return c.html(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta http-equiv="refresh" content="0;url=${url}"><title>Tabs</title><p style="font:20px system-ui;text-align:center;margin-top:30vh"><a href="${url}">Open Tabs</a></p><p style="font:14px system-ui;text-align:center;opacity:.7">Nothing happened? Install Tabs on this phone first.</p>`)
  })
  // Proof that this server issued a device token, for a client choosing between addresses before it sends the token anywhere (desktop connection.ts verifyDevice). Asked with 12 hex characters of sha256(token): too little to
  // answer with, and the HMAC key is the whole hash, which only a holder of the token (or this server's own row) has.
  app.get('/device-proof', (c) => {
    const k = c.req.query('k') ?? '', nonce = c.req.query('nonce') ?? ''
    if (!/^[0-9a-f]{12}$/.test(k) || !/^[0-9a-f]{16,64}$/.test(nonce)) return c.json({ error: 'Bad request' }, 400)
    const now = Date.now(), said = (key: string, text: string) => crypto.createHmac('sha256', key).update(text).digest('hex')
    for (const d of rows(ctx).list()) {
      if (d.revokedAt || now > expiryOf(d)) continue
      for (const h of [d.tokenHash, ...(d.prevTokenHash && (d.prevValidUntil ?? 0) > now ? [d.prevTokenHash] : [])]) if (h.startsWith(k)) return c.json({ proof: said(h, nonce), at: said(h, `at:${localIp(c)}:${nonce}`) }) // `at`: the address this was asked at, so another computer cannot pass the answer on as its own
    }
    // Its owner removed it here: said with the same kind of proof, so that computer ends what it runs for this server instead of waiting for it to come back. One that was away too long hears that too, so it can ask for a new token without giving up one that still works.
    const why = (word: string, l: DeviceRow[]) => { const h = l.flatMap((d) => [d.tokenHash, d.prevTokenHash ?? '']).find((x) => x.startsWith(k)); return h && { [word]: said(h, `${word}:${nonce}`) } }
    const all = rows(ctx).list()
    // One from before names were kept, whose access was ended while it was off: now its place is known, and with it the links it has. Not for one that works, as whoever is asked about it could ask here in its name.
    for (const d of all) if (d.revokedAt && !d.names?.length && [d.tokenHash, d.prevTokenHash].some((h) => h?.startsWith(k)) && !isIn(ctx, placeOf(clientKey(c)))) located(ctx, d, clientKey(c))
    return c.json({ error: 'Unknown', ...(why('revoked', all.filter((d) => d.revokedAt)) ?? why('expired', all.filter((d) => !d.revokedAt && now > expiryOf(d)))) }, 404)
  })
  app.post('/pair/complete', async (c) => {
    const login = tailscaleLogin(c)
    // Tailnet peers (socket address in 100.64.0.0/10) may try a code. The code is still required. LAN and public stay closed.
    const p = pairing(ctx)
    // The SSH relay (sshenv/tunnel.ts) marks what came through its tunnel with a per-process secret (and strips any Tailscale identity a client sent); that is accepted only while the live code was minted for it, and the code is still required.
    const viaRelay = fromSshRelay(c) && p.relayLive()
    if (!isLoopback(c) && !isTailnet(c) && !login && !viaRelay) return c.json({ error: 'Pair from the same computer or over Tailscale.' }, 403)
    const ip = clientKey(c)
    if (!p.allow(ip)) return c.json({ error: 'Too many attempts. Wait a minute and try again.' }, 429)
    if (!isJson(c)) return c.json({ error: 'Send JSON' }, 415) // text/plain is a no-preflight "simple" request any web page can fire
    const b = completeBody.parse(await c.req.json())
    const tooWide = (scope?: PairScope) => scope !== 'runner' && !viaRelay && runnersOnly(ctx, c) // the SSH relay's caller is on the SSH host, not here
    const HERE = { error: 'On this server, an account on the server itself can only be paired to run coding sessions (pair --runner). Pair your own computer or phone from that device, at this server\'s Tailscale address (http://100...).' }
    const replay = p.replayOf<PairCompleteResponse>(b.code, { label: b.label, platform: b.platform, machineId: b.machineId, ip })
    if (replay) {
      if (tooWide(replay.scope)) return c.json(HERE, 403)
      ctx.audit.log('device_pair_replayed', undefined, { deviceId: replay.deviceId }) // never the token or code
      return c.json(replay)
    }
    const names = placeOf(ip)
    // Asked before the code is checked: nothing may come between that and spending it.
    const who = names[0] ? await tailnetSeam.callerAt(names[0]) : undefined, its = [...new Set([...names, ...(typeof who === 'object' ? who.names : [])])]
    if (who) named(ctx, names[0]!, who) // the app there asked with the sign-in it has, a moment before
    // Code first (without spending it) so a caller with no valid code learns nothing about paired ids; then the paired check, so a refused re-pair keeps the code. An expired or revoked row is replaceable.
    const done = p.check(b.code, ip)
    if (done === 'expired') return c.json({ error: 'That code expired. Get a new code on the computer that runs the server.', reason: 'expired' }, 400)
    if (done !== 'ok') return c.json({ error: 'That code is wrong or was already used. Get a new code on the computer that runs the server.', reason: 'wrong' }, 400)
    const minted = p.minted()!, full = minted.grant === 'owner' && !minted.scope, by = minted.by ? rows(ctx).get(minted.by) : undefined // read before complete() burns the code; the redeemer never chooses it
    // A machine id the server already knows is refused before the code is spent. A code that a computer which came in by itself made is no yes of the owner, whoever sends it.
    const taken = refusePaired(ctx, b, (d) => full && !(by && unasked(ctx, by)) && oneComputer(its, d.names ?? []))
    if (taken) return c.json({ error: taken }, 409)
    // `ios` is what grants phone powers (ownerOrPhone), and the redeemer says what it is: only a code minted as a phone code (the Settings > Serving code, `pnpm pair --phone`) may make one.
    if (b.platform === 'ios' && !minted.phone) return c.json({ error: 'That code cannot pair a phone. Show a pairing code in Settings > Serving, on the computer that runs the server.' }, 403)
    if (tooWide(minted.scope)) return c.json(HERE, 403) // the code stays unspent
    // The computer here that runs things for that server makes such a code when it asks, so this is no yes of the owner.
    if (isLink(minted) && shutOut(ctx, [...(b.machineId ? [b.machineId] : []), ...its])) return c.json({ error: 'The owner of this server ended the access of this computer. To pair again, use a code with full control from there.', reason: 'removed' }, 403)
    p.complete(b.code, ip)
    // The owner's no to the sign-in that had this machine id stays: when it was for another computer (this one may be a copy of its data folder), and when this code gives less than full control.
    const old = b.machineId ? rows(ctx).get(b.machineId) : undefined, other = !!its.length && !!old?.names?.length && !oneComputer(old.names, its)
    if (old?.revokedAt && !old.left && (other || !full)) rows(ctx).put({ ...old, id: uid(), meshIssued: undefined, names: [...(other ? [] : [old.id]), ...(old.names ?? [])] })
    const all = byAllNames({ platform: b.platform, scope: minted.scope }), out = enroll(ctx, b, { ...minted, ...(all && who === 'unknown' ? { unnamed: names[0] } : {}) }, all ? its : names, login)
    if (b.platform !== 'ios' && full) letBack(ctx, out.deviceId, its) // a code for less does not open the way to full control
    p.remember(b.code, { label: b.label, platform: b.platform, machineId: b.machineId, ip }, out) // a lost response can be retried with the same request
    return c.json(out)
  })
  // The owner's other computers on the same Tailscale account pair without a code. Only a direct tailnet socket counts (no proxy, no header), tailscaled here says whose machine it is, and the Tabs there says that it asked.
  // `machineId`: so the app that looks here knows a computer it has already, or that its owner removed, at whatever address. Only for the owner's own computers.
  app.get('/pair/tailnet', async (c) => {
    if (!plainTailnet(c)) return c.json({ on: false }, 403)
    const on = autoPair(ctx) === 'on', id = on && typeof (await whoIs(ctx, callerIp(c))) === 'object' ? homeId(ctx) : undefined
    return c.json({ on, ...(id ? { machineId: id } : {}) })
  })
  vouchRoute(app, ctx, (ip) => pairing(ctx).allow(ip))
  app.post('/pair/tailnet', async (c) => {
    const no = { error: 'This server does not pair without a code. Get a code on the computer that runs it.' }
    if (!isTailnet(c) || autoPair(ctx) !== 'on' || runnersOnly(ctx, c)) return c.json(no, 403)
    const ip = callerIp(c)
    if (!pairing(ctx).allow(ip)) return c.json({ error: 'Too many attempts. Wait a minute and try again.' }, 429)
    if (!plainTailnet(c)) return c.json(no, 403)
    if (!isJson(c)) return c.json({ error: 'Send JSON' }, 415)
    const { nonce, ...b } = completeBody.omit({ code: true }).required({ machineId: true }).extend({ nonce: z.string().max(100).optional() }).parse(await c.req.json())
    if (b.platform === 'ios') return c.json(no, 403)
    const refuse = (why: string, error: string, status: 403 | 409 | 503, reason?: 'removed') => { ctx.audit.log('tailnet_pair_refused', undefined, { ip, why }); return c.json({ error, ...(reason ? { reason } : {}) }, status) }
    if (!nonce) return refuse('no vouch', 'Update Tabs on the computer you are pairing from, or use a code.', 403)
    const who = await tailnetSeam.callerAt(ip)
    if (who === 'unknown') return refuse('tailscale did not answer', 'That computer could not ask Tailscale who is calling. Open Tailscale there and try again, or use a code.', 503)
    if (who === 'other') return refuse('not an own computer', no.error, 403)
    const said = await tailnetSeam.vouched(ip, nonce, b.machineId)
    if (said === 'silent') return refuse('nothing there vouches', 'That computer could not reach Tabs on this one. Check that a firewall or Tailscale\'s "Allow incoming connections" here is not in the way, or use a code.', 403) // the app asks only while its server is open
    if (said !== 'yes') return refuse('not asked by Tabs there', 'That computer could not check that Tabs on this one asked. Try again, or use a code.', 403)
    if (autoPair(ctx) !== 'on') return c.json(no, 403) // turned off while the others were asked
    named(ctx, ip, who)
    const names = [...new Set([...who.names, ip])], out = keptOut(ctx, [b.machineId, ...names])
    if (out === 'removed') return refuse('removed', 'That computer removed this one. To pair again, use a code from there.', 409, 'removed')
    if (out === 'limited') return refuse(out, 'That computer gave this one limited access, so it does not pair by itself. For full control, use a code from there.', 409)
    if (out === 'runner') return refuse(out, 'That computer lets an account on this one only run coding sessions, so it pairs with nothing here by itself. To pair, use a code from there.', 409)
    if (out) return refuse(out, out === 'unsure' ? "That computer can't tell this one from one its owner said no to. To pair, use a code from there." : 'Its owner chose there that this computer may not run things on that one. To pair, use a code from there.', 409)
    const taken = refusePaired(ctx, b)
    if (taken) return refuse('already known', taken, 409)
    return c.json(enroll(ctx, b, { grant: 'owner', secrets: false, label: who.name }, names, undefined, 'tailnet')) // the same power as an Add a computer code; the name is Tailscale's, not the caller's claim
  })
}

/** The "Commands on <name>" view of one computer: the pick, what applies now, and which computer `match` follows. */
function commandsView(ctx: Ctx, m: Machine): DeviceCommands {
  const r = ctx.bridge.resolveCommands(m)
  return { setting: r.setting, level: r.level, ...(r.follows ? { follows: { id: r.follows.machineId, name: r.follows.label } } : {}), ...(r.capped ? { capped: true } : {}) }
}

/** Ends the open code if one of these made it, or the app handed it to one of them by itself: it would outlive the no. */
export const dropCode = (ctx: Ctx, names: readonly string[]): void => pairing(ctx).drop(names)
/** Ends one sign-in, with what it left waiting here: its open streams, a code nobody used yet, an offer. Returns its row as it was. */
export function cut(ctx: Ctx, id: string, more: Partial<DeviceRow> = {}): DeviceRow | undefined {
  const row = rows(ctx).get(id)
  if (row) rows(ctx).put({ ...row, revokedAt: Date.now(), left: undefined, notHere: undefined, ...more })
  ctx.bridge.revokeCredential(id)
  closeSessions(ctx, id)
  dropCode(ctx, [id])
  dropOffer(ctx, id)
  return row
}

/** Revokes `id` and everything it added (recursively). Returns the rows as they were, for the mesh to tell the other servers. */
export function revokeTree(ctx: Ctx, id: string, by: string, machineOnly = false, more: Partial<DeviceRow> = {}): { reset: boolean; revoked: DeviceRow[] } {
  let reset = false
  const revoked: DeviceRow[] = [], top = rows(ctx).get(id), below = top && isLink(top) ? { notHere: true as const } : more
  for (const x of [id, ...descendants(ctx, id)]) { // the device, then everything it added (recursively)
    const row = cut(ctx, x, x === id ? more : below)
    if (row) revoked.push(row)
    ctx.bridge.machines.del(x)
    if (ctx.settings.get().agentBox === x) rawCtx(ctx).settings.put({ agentBox: null }, 'owner') // owner/home revoke resets the safety key in the kernel, not through the plugin's scoped settings
    for (const a of ctx.agents.list()) if (a.agentBox === x) rawCtx(ctx).agents.update(a.id, { agentBox: null }) // same kernel reset for per-Bot agentBox
    ctx.audit.log('device_revoked', undefined, { deviceId: x, by, ...(x === id ? {} : { cascadeFrom: id }), ...(machineOnly ? { machineOnly: true } : {}) })
    if (row && rotatePhoneTopic(ctx, row)) reset = true
  }
  return { reset, revoked }
}

/** What goes with sign-ins the owner ended (the rows as they were): what they have on the linked servers, and the links for coding sessions of each computer among them. `told`: as in notifyRevoked. */
export function endRest(ctx: Ctx, gone: DeviceRow[], by: string, told?: { peer: string; row: string }): void {
  notifyRevoked(ctx, gone, told)
  for (const { id } of gone) { const d = rows(ctx).get(id); if (d && isOver(d)) endLinks(ctx, d, by) }
}
/** The owner's no to a sign-in here, with what goes with it. True: phones have to subscribe again. */
function revoke(ctx: Ctx, id: string, by: string, machineOnly = false): boolean {
  const d = rows(ctx).get(id), gone: DeviceRow[] = []
  let reset = false
  for (const x of [id, ...(d ? alsoAlone(ctx, d) : [])]) {
    const r = revokeTree(ctx, x, by, machineOnly), row = rows(ctx).get(x)
    if (row?.meshOrigin) rows(ctx).put({ ...row, shut: true })
    dropCode(ctx, row?.names ?? [])
    gone.push(...r.revoked)
    reset ||= r.reset
  }
  endRest(ctx, gone, by)
  return reset
}

function routes(app: Hono, ctx: Ctx): void {
  meshRoutes(app, ctx)
  tunnelRoutes(app, ctx) // linked servers' dev-server ports: list, tunnel and forward to localhost (off by default on the host: boathouse-browser > portForwarding)
  // What this server is (its name, platform and zone), so clients say "sliger-ubuntu" instead of "this Mac". Any signed-in client may ask.
  app.get('/api/instance', async (c) => c.json({ ...instanceInfo(ctx.settings.get().instanceName), ...((c.get('principal' as never) as Principal | undefined)?.kind === 'owner' ? { addresses: await selfAddresses(ctx) } : {}) }))
  app.use('/api/bind', ownerOnly)
  const bind = () => { const cameIn = cameAlone(ctx); return { ...bindView(ctx), autoPair: autoPair(ctx), ...(cameIn.length ? { cameIn } : {}) } }
  app.get('/api/bind', (c) => c.json(bind()))
  app.put('/api/bind', async (c) => {
    const b = z.object({ host: z.string().max(64).nullable(), told: z.boolean().optional() }).parse(await c.req.json())
    const host = b.host === null ? null : b.host.trim()
    if (host !== null && !isTailnetBindHost(host)) throw new HttpError(400, 'host must be an IPv4 address in 100.64.0.0/10')
    if (host !== null && b.told) autoPairTold(ctx) // only the caller knows whether it said what else that does
    writeExtraBind(ctx, host)
    await listenExtra(host)
    return c.json(bind())
  })
  // Before the owner gate on purpose: the app checks its own token here at launch.
  app.get('/api/devices/me', (c) => {
    const p = c.get('principal' as never) as Principal | undefined
    const id = deviceIdOf(p)
    if (!id) return c.json({ kind: 'owner' })
    const d = rows(ctx).get(id)
    // Computers only; a phone's shape is unchanged. `online`: whether its daemon is connected now, so `tabs-daemon join` can confirm the pairing from the server's side. `server`: which computer this is, so the app knows it at another address. `alone`: no code was used, so one from the owner still changes something.
    return c.json({ deviceId: id, label: d?.label ?? '', expiresAt: d ? expiryOf(d) : 0, ...(d && d.platform !== 'ios' ? { online: ctx.bridge.isOnline(id), server: homeId(ctx) } : {}), ...(p?.kind === 'owner' ? { grant: 'owner' } : {}), ...(d?.alone ? { alone: true } : {}) })
  })
  // Rotates the caller's token. Same pre-gate spot as /me: a device manages only itself.
  app.post('/api/devices/me/refresh', (c) => {
    const id = deviceIdOf(c.get('principal' as never) as Principal | undefined)
    if (!id) throw new HttpError(400, 'Only a paired device can refresh its token')
    const d = rows(ctx).get(id)
    if (!d || d.revokedAt) throw new HttpError(404, 'No such device')
    const presented = sha(c.req.header('authorization')?.replace(/^Bearer /, '') ?? '')
    const now = Date.now()
    if (presented !== d.tokenHash) {
      // The previous token may only re-fetch the pending successor (lost response), never mint a new one.
      if (presented === d.prevTokenHash && (d.prevValidUntil ?? 0) > now && d.pendingTokenSealed && d.pendingExpiresAt) {
        ctx.audit.log('device_token_refresh_replayed', undefined, { deviceId: d.id }) // never the token
        return c.json({ deviceId: d.id, deviceToken: open(ctx.cfg.dataRoot, d.pendingTokenSealed), expiresAt: d.pendingExpiresAt } satisfies DeviceRefreshResponse)
      }
      return c.json({ error: 'unauthorized' }, 401)
    }
    // The current token proves the client holds it, so any unacked successor is simply superseded.
    const deviceToken = crypto.randomBytes(32).toString('hex')
    rows(ctx).put({ ...d, tokenHash: sha(deviceToken), prevTokenHash: d.tokenHash, prevValidUntil: now + REFRESH_GRACE_MS, pendingTokenSealed: seal(ctx.cfg.dataRoot, deviceToken), pendingExpiresAt: now + TOKEN_TTL_MS, lastSeenAt: now, expiresAt: now + TOKEN_TTL_MS })
    ctx.audit.log('device_token_refreshed', undefined, { deviceId: d.id }) // never the token
    return c.json({ deviceId: d.id, deviceToken, expiresAt: now + TOKEN_TTL_MS } satisfies DeviceRefreshResponse)
  })
  // A device forgetting this server: revokes only its own token (revoking others is DELETE /api/devices/:id below).
  const forget = (c: Context, added: boolean) => {
    const id = deviceIdOf(c.get('principal' as never) as Principal | undefined)
    if (!id) throw new HttpError(400, 'Only a paired device can forget itself')
    const d = rows(ctx).get(id)
    if (d && !d.revokedAt) {
      let reset = false
      const tree = [id, ...(added || d.alone ? descendants(ctx, id) : [])], gone: DeviceRow[] = []
      for (const x of tree) {
        const row = cut(ctx, x, added && !isLink(rows(ctx).get(x)!) ? { notHere: true } : { left: true })!
        gone.push(row)
        if (!ctx.bridge.isHome(x)) ctx.bridge.machines.del(x) // a computer leaving (`tabs-daemon remove`) leaves no offline ghost in the list
        ctx.audit.log('device_revoked', undefined, { deviceId: x, by: id, ...(x === id ? { self: true } : { cascadeFrom: id }) })
        if (rotatePhoneTopic(ctx, row)) reset = true
      }
      if (d.alone) { notifyRevoked(ctx, gone); endLinks(ctx, d, id, { left: true }) } // nobody chose what it got on the linked servers either, nor its links
      else dropLinkedPeers(ctx, tree) // otherwise stays local: a phone forgetting one server does not tell the others
      if (reset) return c.json({ ok: true, phoneTopicReset: true })
    }
    return c.json({ ok: true })
  }
  app.delete('/api/devices/me', (c) => forget(c, true))
  // The app took this server off its list. What it added here stays: a phone paired from that computer uses this server on its own. Unless it came in by itself: then nobody here said yes to what it added.
  app.post('/api/devices/me/leave', (c) => forget(c, false))
  // Only the owner or a paired phone (iOS) may list/revoke devices; other device tokens (e.g. the Chrome side panel) stay out.
  const notPhone = (p: Principal | undefined) => p?.kind === 'device' && rows(ctx).get(p.deviceId)?.platform !== 'ios'
  const PHONE_ONLY = { error: 'Only the home device or a paired phone can do that' }
  app.get('/api/devices', (c) => {
    if (notPhone(c.get('principal' as never) as Principal | undefined)) return c.json(PHONE_ONLY, 403)
    const machines = new Map(ctx.bridge.listMachines().map((m) => [m.machineId, m]))
    const local = ctx.bridge.lastApp(), cloud = ctx.bridge.cloudMachine(local) // roles for the list: no one Bot's turn here, so "local" is where Tabs was seen open last
    const roles = (id: string) => ({ ...(id === cloud?.machineId ? { cloud: true as const } : {}), ...(id === local?.machineId ? { local: true as const } : {}) })
    const out: Device[] = rows(ctx).list().filter((d) => !d.revokedAt).map((d) => {
      const m = machines.get(d.id)
      return { id: idOut(d.id), label: ctx.bridge.nameOf(d.id) ?? d.label, platform: d.platform, kind: d.platform === 'ios' ? 'phone' : 'computer', online: !!m?.online, lastSeen: m?.lastSeen ?? d.lastSeenAt, canRunAgents: !!m, revocable: true, expiresAt: expiryOf(d), grant: grantOf(d), ...(d.scope ? { scope: d.scope } : {}), ...(d.parentDeviceId ? { parentDeviceId: idOut(d.parentDeviceId), addedBy: ctx.bridge.nameOf(d.parentDeviceId) ?? rows(ctx).get(d.parentDeviceId)?.label ?? 'a removed device' } : {}), ...(d.platform === 'ios' ? {} : { secrets: m ? ctx.bridge.canReceiveSecrets(m) : ctx.bridge.secretsOn(d.id), ...(m ? { commands: commandsView(ctx, m), ...roles(d.id) } : {}) }) }
    })
    const paired = new Set(out.map((d) => d.id))
    for (const m of machines.values()) {
      if (paired.has(idOut(m.machineId))) continue
      out.push({ id: idOut(m.machineId), label: m.label, platform: m.platform, kind: m.home ? 'home' : 'computer', online: !!m.online, lastSeen: m.lastSeen, canRunAgents: true, revocable: !m.home, secrets: ctx.bridge.canReceiveSecrets(m), commands: commandsView(ctx, m), ...roles(m.machineId) })
    }
    return c.json(out)
  })
  app.delete('/api/devices/:id', async (c) => {
    const id = idIn(c.req.param('id'))
    await learnAll(ctx)
    const p = c.get('principal' as never) as Principal | undefined
    if (notPhone(p)) return c.json(PHONE_ONLY, 403)
    if (p?.kind === 'device' && ctx.bridge.machines.get(id)?.home === true) return c.json({ error: 'Only the home device can do that' }, 403)
    const d = rows(ctx).get(id)
    // A machine the server knows only from a hello or a credential has no device row: removable here too (it cannot pair until it is), never the home one.
    const machineOnly = !d && !ctx.bridge.isHome(id) && ctx.bridge.known(id)
    if (!machineOnly && (!d || (d.revokedAt && !d.left && !d.notHere))) throw new HttpError(404, 'No such device') // one that left on its own just before is a no all the same: without it, it comes back by itself, or its server still runs things here
    return c.json(revoke(ctx, id, deviceIdOf(p) ?? 'owner', machineOnly) ? { ok: true, phoneTopicReset: true } : { ok: true })
  })
  app.use('/api/devices/*', ownerOnly) // phone + pair/start stay owner-only; list/revoke above are open to paired devices
  // The owner's per-computer switch for receiving saved secrets; a phone never runs agent tools, so it has none.
  app.put('/api/devices/:id/secrets', async (c) => {
    const id = idIn(c.req.param('id'))
    const { on } = z.object({ on: z.boolean() }).parse(await c.req.json())
    const d = rows(ctx).get(id)
    const m = ctx.bridge.machines.get(id)
    if ((!d || d.revokedAt) && !m) throw new HttpError(404, 'No such device')
    if (d?.platform === 'ios') throw new HttpError(400, 'A phone does not run tasks')
    if (on && d?.scope === 'runner') throw new HttpError(400, 'That computer only runs coding sessions, so it never gets saved secrets')
    ctx.bridge.setSecrets(id, on)
    const now = ctx.bridge.machines.get(id)
    return c.json({ id, label: d?.label ?? m!.label, secrets: now ? ctx.bridge.canReceiveSecrets(now) : on })
  })
  // Rename a computer or phone. The name is the owner's and survives hello and re-pairing; blank goes back to the computer's own name.
  app.put('/api/devices/:id/name', async (c) => {
    const id = idIn(c.req.param('id'))
    const { name } = z.object({ name: z.string().max(60).nullable() }).parse(await c.req.json())
    const d = rows(ctx).get(id)
    if ((!d || d.revokedAt) && !ctx.bridge.machines.get(id)) throw new HttpError(404, 'No such device')
    ctx.bridge.setName(id, name)
    const m = ctx.bridge.machines.get(id)
    return c.json({ id, label: ctx.bridge.nameOf(id) ?? d?.label ?? m?.hostLabel ?? m?.label ?? id })
  })
  // Forget a computer's stale machine row (a reinstall made a new id; this one is offline for good). Owner only; refused while it is online or the home computer.
  app.delete('/api/devices/:id/machine', (c) => {
    const id = idIn(c.req.param('id'))
    if (!ctx.bridge.machines.get(id)) throw new HttpError(404, 'No such computer')
    if (!ctx.bridge.removeMachine(id)) throw new HttpError(409, 'That computer is online or is the home computer')
    return c.json({ ok: true })
  })
  // "Commands on <computer>": Ask every time, Always allow, Never, match the other computer, or leave it to that computer's own setting. The daemon applies it; its own ceiling still caps it.
  app.put('/api/devices/:id/commands', async (c) => {
    const id = idIn(c.req.param('id'))
    const { setting } = z.object({ setting: z.enum(COMMANDS_SETTINGS as unknown as [CommandsSetting, ...CommandsSetting[]]).nullable() }).parse(await c.req.json())
    const d = rows(ctx).get(id)
    const m = ctx.bridge.machines.get(id)
    if ((!d || d.revokedAt) && !m) throw new HttpError(404, 'No such device')
    if (d?.platform === 'ios') throw new HttpError(400, 'A phone does not run commands')
    ctx.bridge.setCommands(id, setting)
    const now = ctx.bridge.machines.get(id)
    return c.json({ id, commands: now ? commandsView(ctx, { ...now, platform: now.platform ?? 'darwin' }) : null })
  })
  app.get('/api/devices/phone', (c) => {
    const topic = phoneTopic(ctx)
    return c.json({ topic, ntfyUrl: `ntfy://ntfy.sh/${topic}` })
  })
  app.post('/api/devices/pair/start', async (c) => {
    const { url, grant, secrets, label, scope, phone, to } = z.object({ to: z.array(z.string().max(300)).max(20).optional(), phone: z.boolean().optional(), url: z.string().url().max(500), grant: z.enum(['device', 'owner']).default('device'), secrets: z.boolean().default(false), scope: z.enum(['code', 'mesh', 'chat', 'files', 'settings', 'runner']).optional(), label: z.string().trim().min(1).max(200).optional() }).parse(await c.req.json())
    // A secrets code is the real owner's alone. An owner-grant device (`via`) may mint a device or owner code; the device that redeems it is its child and goes when it goes.
    const p = c.get('principal' as never) as Principal | undefined
    if (secrets && isViaDevice(p)) return c.json({ error: 'Only the home device can mint a secrets code' }, 403)
    if (scope && !['code', 'mesh'].includes(scope) && secrets) return c.json({ error: 'An area-limited code carries no secrets' }, 400)
    if (scope === 'mesh' && (grant !== 'owner' || secrets)) return c.json({ error: 'A server-link code is an owner code and carries no secrets' }, 400)
    if (scope === 'runner' && (grant === 'owner' || phone)) return c.json({ error: 'A code for running coding sessions carries nothing else: no full control, and no phone' }, 400)
    // The `tabs` command (a Bot's shell can run it) mints a code that stays inert until the owner approves it in the app: the command's token cannot approve.
    const needsApproval = isCli(p)
    const pr = pairing(ctx)
    const busy = needsApproval ? pr.refuseAsk() : undefined
    if (busy) return c.json({ error: busy }, 409)
    rememberServe(ctx, url)
    const at = phone ? await phoneAddress(ctx, url) : url, by = p?.kind === 'owner' ? p.via : undefined
    if (ended(ctx, by)) return c.json({ error: 'unauthorized' }, 401)
    const out = pr.start(at, grant, secrets, label, by, scope, { phone, to }, needsApproval)
    ctx.audit.log('pair_code_minted', undefined, { grant, ...(scope ? { scope } : {}), canUseSaved: secrets, expiresAt: out.expiresAt, ...(needsApproval ? { awaitingApproval: true } : {}) }) // never the code; not named `secrets`, which the audit scrubber redacts; an owner-grant minter is stamped as viaDevice
    const wait = pr.awaiting()
    if (wait) ctx.hub.publish('pairrequest', wait)
    return c.json({ ...out, ...(needsApproval ? { pendingApproval: true } : {}) } satisfies PairStartResponse)
  })
  aloneRoutes(app, ctx, (id) => void revoke(ctx, id, 'owner')) // pairing without a code for the owner's own Tailscale computers
  nonceRoute(app, ctx)
  pairBackRoutes(app, ctx, async (ip, machineId) => {
    const who = autoPair(ctx) === 'on' ? await tailnetSeam.callerAt(ip) : 'other'
    return typeof who === 'object' && !keptOut(ctx, [machineId, ip, ...who.names]) ? who.name : undefined
  })
  // The owner's answer to a code the `tabs` command asked for. Only the app's own owner token: the command's token, a Bot's shell and a paired device are refused.
  app.get('/api/devices/pair/requests', (c) => { const w = pairing(ctx).awaiting(); return c.json(w ? [w] : []) })
  app.post('/api/devices/pair/requests/:id', async (c) => {
    const p = c.get('principal' as never) as Principal | undefined
    if (!appOwner(p) || p?.kind !== 'owner' || p.via) return c.json({ error: 'Only the home device, in the app, can approve a pairing code' }, 403)
    const { approve } = z.object({ approve: z.boolean() }).parse(await c.req.json())
    if (!pairing(ctx).answer(c.req.param('id'), approve)) return c.json({ error: 'That request is gone. Ask for a new code.' }, 404)
    ctx.audit.log(approve ? 'pair_code_approved' : 'pair_code_denied', undefined, {})
    return c.json({ ok: true })
  })
}

const devices: PluginManifest = {
  capabilities: ['host_shell'], // ctx.bridge only; no host_* tool surface, so the gate is unchanged
  id: 'devices', name: 'Devices', icon: 'laptop', version: '1.0.0', description: 'Paired computers and phones',
  hidden: true, suggestable: false, defaultEnabled: false, tools: [], hot: [], outbound: [], collections: ['devices', 'device_settings', 'mesh_peers', 'mesh_outbox'],
  principalScopes: { mesh: ['/api/mesh/'], chat: ['/api/agents', '/api/attachments', '/api/send', '/api/approvals', '/api/memories', '/api/crews'], files: ['/api/files', '/api/library', '/api/documents', '/api/canvases'], settings: ['/api/settings', '/api/providers', '/api/plugins'] }, // per-area tokens (remote-devices-15); each reaches only its own prefixes // a link token reaches only the peer routes (plus SCOPE_BASE); each route also checks scope itself
  closedScopes: { runner: RUNNER_ROUTES },
  upgrades: (ctx) => tunnelUpgrades(ctx),
  migrate: markLeft,
  start: (ctx) => { const a = watchPhone(ctx), b = startMesh(ctx); return () => { a(); b(); closeForwards(ctx) } },
  halt: () => 0, // start() only subscribes phone pings, which are not agent work, and approval pings must keep reaching the phone after Stop all: nothing to stop
  publicRoutes, routes,
  // ponytail: linear scan of a handful of rows per request; index by hash if device counts ever grow past dozens.
  principal(ctx, token, opts) {
    const h = sha(token), now = Date.now()
    let d = rows(ctx).list().find((r) => !r.revokedAt && (r.tokenHash === h || (r.prevTokenHash === h && (r.prevValidUntil ?? 0) > now)))
    if (!d) return undefined
    if (now > expiryOf(d)) {
      const seen = expiredLogged.get(ctx) ?? expiredLogged.set(ctx, new Set()).get(ctx)!
      if (!seen.has(d.id)) { seen.add(d.id); ctx.audit.log('device_expired', undefined, { deviceId: d.id }) }
      return undefined
    }
    // The current token seen on a touching request is the client's ack of a refresh: drop the old token now. A stream's re-check (touch false) never writes, so it does not ack; the next real request will.
    const touching = opts?.touch !== false
    if (touching && opts?.from && !(d = located(ctx, d, opts.from))) return undefined
    if (touching && d.unused) cameIn(ctx, d)
    if (touching && h === d.tokenHash && d.prevTokenHash) {
      const { prevTokenHash: _a, prevValidUntil: _b, pendingTokenSealed: _c, pendingExpiresAt: _d, unused: _e, ...rest } = d
      rows(ctx).put({ ...rest, lastSeenAt: now, expiresAt: now + TOKEN_TTL_MS })
    } else if (touching && (d.unused || now - d.lastSeenAt > TOUCH_MS)) rows(ctx).put({ ...d, unused: undefined, lastSeenAt: now, expiresAt: now + TOKEN_TTL_MS }) // sliding idle expiry rides the existing touch; a stream's periodic re-check passes `touch: false`
    // The one place a token becomes a principal: an owner grant resolves to the owner, carrying the device so the audit trail can name it. Revoked or expired rows returned above.
    if (d.grant === 'owner') return { kind: 'owner', via: d.id, ...(d.scope ? { scope: d.scope } : {}) }
    return { kind: 'device', deviceId: d.id, platform: d.platform, ...(d.scope ? { scope: d.scope } : {}) }
  },
}
export default devices
