import crypto from 'node:crypto'
import type { Context, Hono } from 'hono'
import { z } from 'zod'
import { ownerOnly } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { discardStaged } from '../../uploads/blobs.js'
import { readUpload } from '../../uploads/multipart.js'
import { HttpError } from '../../util.js'
import { prepareStaged, serial } from '../files/attach.js'
import { createFile, freePath, uploadFile } from '../files/tools.js'
import type { PluginManifest } from '../types.js'

interface Row { id: 'capture'; tokenHash?: string; createdAt?: number; targetAgentId?: string; extTokenHash?: string; extPairedAt?: number; extTokens?: Record<string, string> }

const sha = (s: string) => crypto.createHash('sha256').update(s).digest()
const row = (ctx: Ctx): Row => ctx.store<Row>('capture').get('capture') ?? { id: 'capture' }
const save = (ctx: Ctx, r: Row) => ctx.store<Row>('capture').put(r)
const FOLDER = 'Captures'
const BODY_MAX = 2 * 1024 * 1024
const TEXT_MAX = 1024 * 1024
const KINDS = ['page', 'selection', 'link', 'text', 'file'] as const

/** Does `token` match the paired capture token or the browser extension's own token? (The Chrome-control socket reuses them.) */
export function verifyCaptureToken(ctx: Ctx, token: unknown): boolean {
  if (typeof token !== 'string') return false
  const given = sha(token)
  const r = row(ctx)
  return [r.tokenHash, r.extTokenHash, ...Object.values(r.extTokens ?? {})].reduce((ok, want) => (!!want && crypto.timingSafeEqual(given, Buffer.from(want, 'hex'))) || ok, false)
}

/** Mint the extension's token. Separate from the Mac capture token so pairing never breaks Quick Actions; re-pairing replaces only this one. */
export function pairExtensionToken(ctx: Ctx, deviceId?: string): string {
  const token = crypto.randomBytes(32).toString('hex')
  const hash = sha(token).toString('hex')
  const r = row(ctx)
  // Per Chrome profile (deviceId) so two profiles keep separate tokens; no id = the legacy single slot.
  save(ctx, deviceId ? { ...r, extTokens: { ...r.extTokens, [deviceId]: hash }, extPairedAt: Date.now() } : { ...r, extTokenHash: hash, extPairedAt: Date.now() })
  return token
}
export const extensionPaired = (ctx: Ctx): boolean => !!row(ctx).extTokenHash || Object.keys(row(ctx).extTokens ?? {}).length > 0

/** Shared per-IP limiter for the token-gated public routes. */
export { allow as rateAllow }

/** The saved Bot if it still exists, else the main Bot. */
const target = (ctx: Ctx) => ctx.agents.get(row(ctx).targetAgentId ?? '') ?? ctx.agents.list().find((a) => a.isMain) ?? ctx.agents.list()[0]

// ponytail: in-memory per-IP window, resets on restart; fine for a single-owner server.
const hits = new Map<string, number[]>()
const allow = (ip: string, now = Date.now()) => {
  const h = (hits.get(ip) ?? []).filter((t) => now - t < 60_000)
  h.push(now)
  hits.set(ip, h)
  return h.length <= 60
}

const fields = z.object({
  kind: z.enum(KINDS),
  url: z.string().max(2000).refine((u) => { try { return /^https?:$/.test(new URL(u).protocol) } catch { return false } }, 'url must be http(s)').optional(),
  title: z.string().max(300).optional(),
  text: z.string().max(TEXT_MAX).optional(),
  note: z.string().max(5000).optional(),
  source: z.string().regex(/^[a-z0-9._-]{1,40}$/i).default('other'),
  /** The side panel's selected Bot: used when it exists and is a Bot, else the default target (never an error). */
  agentId: z.string().max(200).optional(),
})
const parse = (raw: unknown) => {
  const r = fields.safeParse(raw)
  if (!r.success) throw new HttpError(400, r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '))
  return { ...r.data, text: r.data.text?.trim() || undefined }
}
const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim()

function publicRoutes(app: Hono, ctx: Ctx): void {
  app.post('/capture', async (c: Context) => {
    const ip = (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)?.incoming?.socket?.remoteAddress ?? 'unknown'
    if (!allow(ip)) return c.json({ error: 'Too many attempts' }, 429)
    const given = /^Bearer (.+)$/.exec(c.req.header('authorization') ?? '')?.[1]
    if (!verifyCaptureToken(ctx, given)) return c.json({ error: 'Unauthorized' }, 401)
    let agent = target(ctx)
    if (!agent) throw new HttpError(400, 'No Bot to receive captures')

    const type = c.req.header('content-type') ?? ''
    let b: ReturnType<typeof parse>
    let upload: Awaited<ReturnType<typeof readUpload>> | undefined
    if (/^multipart\/form-data/i.test(type)) {
      upload = await readUpload(c.req.raw.body as AsyncIterable<Uint8Array> | null, type, ctx.cfg.dataRoot)
      try { b = parse({ ...upload.fields, kind: upload.fields.kind || 'file' }) } catch (e) { if (upload.file) discardStaged(upload.file.staged); throw e }
      if (!upload.file) throw new HttpError(400, 'No file in the upload')
    } else {
      if (!/^application\/json/i.test(type)) throw new HttpError(400, 'Send JSON or multipart/form-data')
      if (Number(c.req.header('content-length')) > BODY_MAX) throw new HttpError(413, 'Body too large')
      const text = await c.req.text()
      if (text.length > BODY_MAX) throw new HttpError(413, 'Body too large')
      let raw: unknown
      try { raw = JSON.parse(text) } catch { throw new HttpError(400, 'Bad JSON') }
      b = parse(raw)
      if (b.kind === 'file') throw new HttpError(400, 'Files go in a multipart upload')
      if (!b.url && !b.text) throw new HttpError(400, 'Nothing to capture: send a url or text')
    }

    const picked = b.agentId ? ctx.agents.get(b.agentId) : undefined
    if (picked?.kind === 'bot') agent = picked
    const source = `capture:${b.source}`
    const title = oneLine(b.title ?? '') || b.url || 'Capture'
    let file
    try {
      if (upload?.file) {
        const staged = upload.file.staged
        try { file = await serial(async () => uploadFile(ctx, agent.id, await prepareStaged(ctx, agent.id, upload.file!.name, staged), undefined, { source, folder: FOLDER })) } finally { discardStaged(staged) }
      } else {
        const now = new Date()
        const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
        const slug = title.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'capture'
        const meta = [b.url, `kind: ${b.kind}`, `source: ${b.source}`, `captured: ${new Date().toISOString()}`].filter(Boolean).join(' · ')
        const md = [`# ${title}`, meta, b.note && `Note: ${b.note}`, b.text].filter(Boolean).join('\n\n') + '\n'
        file = createFile(ctx, agent.id, freePath(ctx, agent.id, `${FOLDER}/${slug}-${day}.md`), md, 'owner', source)
      }
    } catch (e) { throw e instanceof HttpError ? e : new HttpError(400, (e as Error).message) }
    ctx.inbox.publish({ id: `capture:${file.id}`, pluginId: 'capture', agentId: agent.id, kind: 'info', title: `Captured: ${title}`, summary: `Saved to ${file.path} (${b.source})`, actionable: false, quiet: true, href: `chat/${agent.id}` })
    return c.json({ ok: true, fileId: file.id, path: file.path }, 201)
  })
}

function routes(app: Hono, ctx: Ctx): void {
  app.use('/api/capture/*', ownerOnly)
  const status = () => ({ paired: !!row(ctx).tokenHash, createdAt: row(ctx).createdAt ?? null, targetAgentId: target(ctx)?.id ?? null })
  app.get('/api/capture/status', (c) => c.json(status()))
  app.post('/api/capture/token', (c) => {
    const token = crypto.randomBytes(32).toString('hex')
    save(ctx, { ...row(ctx), tokenHash: sha(token).toString('hex'), createdAt: Date.now() })
    ctx.audit.log('capture_token_created', undefined, {}) // never the token
    return c.json({ token })
  })
  app.delete('/api/capture/token', (c) => {
    // Revoke means every credential: the extension's token goes too (it re-pairs by itself).
    const { tokenHash: _h, createdAt: _c, extTokenHash: _e, extPairedAt: _p, extTokens: _t, ...rest } = row(ctx)
    save(ctx, rest)
    ctx.audit.log('capture_token_revoked', undefined, {})
    return c.json({ ok: true })
  })
  app.put('/api/capture/settings', async (c) => {
    const { targetAgentId } = z.object({ targetAgentId: z.string().min(1).max(200) }).parse(await c.req.json())
    if (!ctx.agents.get(targetAgentId)) throw new HttpError(404, 'No such Bot')
    save(ctx, { ...row(ctx), targetAgentId })
    return c.json(status())
  })
}

const capture: PluginManifest = {
  id: 'capture', name: 'Capture', icon: 'inbox', version: '1.0.0', description: 'Send pages, selections and files to a Bot from a browser or the Mac',
  hidden: true, suggestable: false, defaultEnabled: false, tools: [], hot: [], outbound: [], collections: ['capture'],
  publicRoutes, routes,
}
export default capture
