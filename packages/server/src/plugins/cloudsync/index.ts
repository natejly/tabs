import { SETTINGS_PATHS, type CloudState } from '@boathouse/protocol'
import type { Hono } from 'hono'
import { z } from 'zod'
import { denyNonOwner } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { log } from '../../log.js'
import { redact, rememberSecret } from '../../redact.js'
import { errMsg, HttpError } from '../../util.js'
import { checkOf, deriveKey, newKdf, type Kdf } from '../backup/crypto.js'
import { codeBus, sessions } from '../claude-code/store.js'
import { HALTED } from '../claude-code/runner.js'
import { accounts, creds, idToken } from '../google/client.js'
import type { PluginManifest } from '../types.js'
import { client, cloudUrl } from './client.js'
import * as mirrors from './mirror.js'
import * as synced from './sessions.js'
import { COLL, conn, device, getRow, live, note, putRow, queue, rows, saveConn, setNote, signedOut, stopWork } from './state.js'

/**
 * Tabs Cloud (docs/cloud-sync.md): coding sessions synced between the owner's computers and a copy of their backups, sealed before they leave,
 * on the owner's own Cloudflare Worker. Off until connected. No Bot tools; every change and every read of a session or backup is the owner's alone.
 */
const settings = (ctx: Ctx): { sessions: boolean; backup: boolean } => ({ sessions: true, backup: false, ...getRow<{ sessions?: boolean; backup?: boolean }>(ctx, 'settings') })

const SHELL_EMAIL = /^[\w.+-]+@[\w.-]+$/
function setupCommand(ctx: Ctx): string {
  const all = accounts(ctx).list()
  const email = all.length === 1 && SHELL_EMAIL.test(all[0]!.email) ? all[0]!.email : 'YOUR_GOOGLE_EMAIL'
  const id = creds(ctx)?.id
  return `pnpm --filter @boathouse/cloud run setup --email=${email} --client=${id && /^[\w.-]+$/.test(id) ? id : 'YOUR_GOOGLE_CLIENT_ID'}`
}

async function view(ctx: Ctx): Promise<CloudState> {
  const me = device(ctx)
  let cloud: Pick<CloudState, 'usage' | 'devices'> = {}
  let unreachable: string | undefined
  const l = live(ctx)
  if (l) {
    try {
      const a = await l.cloud.me()
      cloud = { usage: { bytes: a.bytes, max: a.max }, devices: a.devices.map((d) => ({ id: d.id, name: d.name, created: d.created, seen: d.seen, current: d.id === me.id })) }
    } catch (e) { unreachable = redact(errMsg(e)); signedOut(ctx, l, e) }
  }
  const c = conn(ctx), s = settings(ctx), sn = note(ctx, 'sessions'), bn = note(ctx, 'backup')
  const bad = synced.badHeads(ctx)
  const sessionError = unreachable ?? sn.error ?? (bad ? `${bad} synced session(s) were changed or damaged, so they are not shown.` : undefined)
  const why = mirrors.notReady(ctx)
  const backupError = s.backup && c ? why ?? bn.error : undefined
  return {
    connected: !!c, ...(c ? { url: c.url, email: c.email } : {}), device: me,
    accounts: accounts(ctx).list().map((a) => ({ id: a.id, email: a.email, invalid: !!a.invalid })),
    setupCommand: setupCommand(ctx),
    sessions: { on: s.sessions, ...(sn.lastAt ? { lastAt: sn.lastAt } : {}), ...(sessionError ? { error: sessionError } : {}), count: synced.uploaded(ctx) },
    backup: { on: s.backup, ready: !why, ...(bn.lastAt ? { lastAt: bn.lastAt } : {}), ...(backupError ? { error: backupError } : {}) },
    ...cloud,
    running: synced.uploading(ctx) || mirrors.mirroring(ctx),
  }
}

/** One full pass. `force` = the owner asked. Each half records its own trouble. */
export async function sync(ctx: Ctx, force = false): Promise<void> {
  if (!conn(ctx) || ctx.settings.get().halted || ctx.plugins.isOff('cloudsync')) return
  await synced.upload(ctx, force)
  if (!settings(ctx).sessions) await synced.pull(ctx).catch((e) => setNote(ctx, 'sessions', { ...note(ctx, 'sessions'), error: redact(errMsg(e)) }))
  await mirrors.mirror(ctx, force)
}
const inBackground = (ctx: Ctx): void => void sync(ctx).catch((e) => log.error('cloudsync', `[tabs cloud] ${errMsg(e)}`))

const validKdf = (k: Kdf | undefined): k is Kdf => !!k && Number.isInteger(k.n) && k.n >= 2 ** 15 && k.n <= 2 ** 20 && (k.n & (k.n - 1)) === 0 && k.r >= 8 && k.r <= 16 && k.p >= 1 && k.p <= 4 && /^[0-9a-f]{32}$/.test(k.salt)

const connecting = queue()
function connect(ctx: Ctx, o: { url: string; accountId: string; passphrase: string }): Promise<void> {
  return connecting(ctx, async () => {
    rememberSecret(o.passphrase)
    if (conn(ctx)) throw new HttpError(409, 'Tabs Cloud is already connected. Disconnect first.')
    const url = cloudUrl(o.url)
    const account = accounts(ctx).get(o.accountId)
    if (!account) throw new HttpError(400, 'Choose one of the connected Google accounts')
    await client(url).hello() // before the Google proof goes anywhere
    let proof: string
    try { proof = await idToken(ctx, account.id) } catch (e) { throw new HttpError(400, redact(errMsg(e))) }
    const me = device(ctx)
    const signed = await client(url).signin(proof, me)
    rememberSecret(signed.token)
    const cloud = client(url, signed.token)
    let key: Buffer
    try {
      let stored = signed.key
      if (!stored) {
        if (o.passphrase.length < 8) throw new HttpError(400, 'Use a passphrase of at least 8 characters')
        const kdf = newKdf()
        key = deriveKey(o.passphrase, kdf)
        stored = (await cloud.putKey(kdf, checkOf(key))).key
        if (stored.kdf.salt === kdf.salt && stored.check === checkOf(key)) stored = undefined
      }
      if (stored) {
        if (!validKdf(stored.kdf)) throw new HttpError(409, 'Your Tabs Cloud has a passphrase record Tabs will not use')
        key = deriveKey(o.passphrase, stored.kdf)
        if (checkOf(key) !== stored.check) throw new HttpError(400, 'Wrong passphrase: use the one your first computer used')
      }
    } catch (e) {
      await cloud.removeDevice(me.id).catch(() => {})
      throw e
    }
    // What was sent to another cloud means nothing here; sent to this one, it is sent again but still remembered so a delete reaches it.
    const same = getRow<{ url: string }>(ctx, 'last')?.url === url
    for (const r of rows(ctx).list()) {
      if (/^(head:|cursor$|mirror$|status:)/.test(r.id) || (!same && /^(up:|from:)/.test(r.id))) rows(ctx).del(r.id)
      else if (r.id.startsWith('up:')) putRow(ctx, r.id, { seq: -1, hash: '', at: 0 })
    }
    putRow(ctx, 'last', { url })
    saveConn(ctx, url, account.email, signed.token, key!)
    ctx.audit.log('cloudsync_connect', undefined, { url, account: account.email })
    inBackground(ctx)
  })
}

function forget(ctx: Ctx): void {
  stopWork(ctx)
  rows(ctx).del('conn')
  for (const r of rows(ctx).list()) if (/^(head:|cursor$|mirror$|status:)/.test(r.id)) rows(ctx).del(r.id)
}

const json = (c: { req: { json(): Promise<unknown> } }) => c.req.json().catch(() => ({}))
const need = (ctx: Ctx) => { const l = live(ctx); if (!l) throw new HttpError(409, 'Connect Tabs Cloud first'); return l }

function routes(app: Hono, ctx: Ctx): void {
  const base = '/api/apps/cloudsync'
  app.get(base, async (c) => c.json(await view(ctx)))

  app.put(base, async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const b = z.object({ sessions: z.boolean().optional(), backup: z.boolean().optional() }).strict().parse(await json(c))
    putRow(ctx, 'settings', { ...settings(ctx), ...b })
    if (b.backup) rows(ctx).del('mirror')
    if (b.sessions || b.backup) inBackground(ctx)
    return c.json(await view(ctx))
  })

  app.post(`${base}/connect`, async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const b = z.object({ url: z.string().min(1).max(500), accountId: z.string().max(200), passphrase: z.string().min(1).max(500) }).safeParse(await json(c))
    if (!b.success) throw new HttpError(400, 'Fill in the address, the Google account and the passphrase') // never echoing what was sent
    await connect(ctx, b.data)
    return c.json(await view(ctx))
  })

  app.post(`${base}/disconnect`, async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const l = live(ctx)
    forget(ctx)
    if (l) await l.cloud.removeDevice(device(ctx).id).catch(() => {}) // best effort: the token is gone here either way
    ctx.audit.log('cloudsync_disconnect', undefined, {})
    return c.json(await view(ctx))
  })

  app.post(`${base}/sync`, async (c) => {
    const no = denyNonOwner(c); if (no) return no
    need(ctx)
    if (ctx.settings.get().halted) throw new HttpError(409, HALTED)
    await sync(ctx, true)
    return c.json(await view(ctx))
  })

  app.delete(`${base}/devices/:id`, async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const l = need(ctx)
    const id = c.req.param('id')
    if (!/^[\w-]{1,100}$/.test(id)) throw new HttpError(400, 'Bad computer id')
    await l.cloud.removeDevice(id).catch((e) => { signedOut(ctx, l, e); throw e })
    if (id === device(ctx).id) forget(ctx)
    ctx.audit.log('cloudsync_device_revoke', undefined, { device: id })
    return c.json(await view(ctx))
  })

  app.post(`${base}/erase`, async (c) => {
    const no = denyNonOwner(c); if (no) return no
    if (!z.object({ confirm: z.literal(true) }).safeParse(await json(c)).success) throw new HttpError(400, 'Confirm that the cloud copy should be deleted')
    need(ctx)
    stopWork(ctx)
    await Promise.all([synced.settle(ctx), mirrors.settle(ctx)])
    const l = need(ctx)
    await l.cloud.erase().catch((e) => { signedOut(ctx, l, e); throw e })
    forget(ctx)
    for (const r of rows(ctx).list()) if (/^(up:|last$)/.test(r.id)) rows(ctx).del(r.id)
    ctx.audit.log('cloudsync_erase', undefined, {})
    return c.json(await view(ctx))
  })

  app.get(`${base}/sessions`, async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const l = live(ctx)
    if (l) await synced.pull(ctx).catch((e) => signedOut(ctx, l, e)) // offline: show what was last read
    return c.json(conn(ctx) ? synced.others(ctx) : [])
  })

  app.get(`${base}/sessions/:id`, async (c) => {
    const no = denyNonOwner(c); if (no) return no
    return c.json(await synced.read(ctx, c.req.param('id')))
  })

  app.post(`${base}/sessions/:id/continue`, async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const b = z.object({ path: z.string().min(1).max(1000).optional() }).parse(await json(c))
    const r = await synced.continueHere(ctx, c.req.param('id'), b.path)
    return 'needsFolder' in r ? c.json(r, 409) : c.json(r)
  })

  app.get(`${base}/backups`, async (c) => {
    const no = denyNonOwner(c); if (no) return no
    return c.json(await mirrors.cloudRepos(ctx))
  })

  app.post(`${base}/backups/:repo/download`, async (c) => {
    const no = denyNonOwner(c); if (no) return no
    return c.json(await mirrors.download(ctx, c.req.param('repo')))
  })
}

const SOON = 5_000
/** A session that changes is sent a few seconds later; the minute job catches deletions and whatever failed. */
function watch(ctx: Ctx): () => void {
  let timer: NodeJS.Timeout | undefined
  const on = (id: string): void => {
    if (timer) return
    timer = setTimeout(() => {
      timer = undefined
      if (!ctx.settings.get().halted && !ctx.plugins.isOff('cloudsync')) void synced.upload(ctx).catch((e) => log.error('cloudsync', `[tabs cloud] ${errMsg(e)}`))
    }, SOON)
    timer.unref()
  }
  const heard = (id: string): void => { try { if (conn(ctx) && sessions(ctx).get(id)) on(id) } catch { /* the bus is shared: a closed server's listener must not break another's event */ } }
  codeBus.on('event', heard)
  return () => { codeBus.off('event', heard); clearTimeout(timer) }
}

const manifest: PluginManifest = {
  id: 'cloudsync', name: 'Tabs Cloud', icon: 'archive', version: '1.0.0',
  description: 'Sync coding sessions and keep a copy of your backups on your own Cloudflare account',
  tools: [], hot: [], outbound: [], defaultEnabled: false,
  collections: [COLL],
  capabilities: ['host_shell'], // ctx.bridge only, through claude-code's create (Continue here)
  status: (ctx) => (conn(ctx) ? { state: 'ready' } : { state: 'needs_connection', hint: `Connect it in ${SETTINGS_PATHS.cloud}.` }),
  routes,
  ownConnectRoutes: true,
  jobs: [{ id: 'cloudsync', every: 60_000, run: (ctx) => sync(ctx) }],
  halt: (ctx) => { stopWork(ctx); return 0 },
  start: watch,
}
export default manifest
