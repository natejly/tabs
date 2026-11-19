import { CODE_ATTACH_LIMITS as L, CODE_ENGINE_ATTACH, type CodeAttachmentRef } from '@boathouse/protocol'
import type { Context, Hono } from 'hono'
import { z } from 'zod'
import { denyNonOwner } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { HttpError } from '../../util.js'
import { assemble, type Extra } from './attachmap.js'
import { listFiles, load, markSent, readCapped, readFileRef, remove, resolve, store } from './attach.js'
import { liveRec, note, ownerSend, save } from './runner.js'
import { sessions, type Rec } from './store.js'

/** The home device or a paired iPhone (the phone is the owner away from the Mac). Other device tokens, such as the side panel, are refused. */
const ownerOrPhone = (ctx: Ctx, c: Context): Response | undefined => {
  const p = c.get('principal') as { kind: string; deviceId?: string } | undefined
  if (p?.kind === 'owner') return undefined
  const row = p?.kind === 'device' && p.deviceId ? ctx.store<{ id: string; platform: string; revokedAt?: number }>('devices').get(p.deviceId) : undefined
  return row?.platform === 'ios' && !row.revokedAt ? undefined : c.json({ error: 'Only the home device or a paired phone can do that' }, 403)
}
const SEEN = 'See what I attached.'

export interface SendBody { text: string; steer?: boolean; attachments?: string[]; files?: string[] }
/** The owner's message with its files: ids resolved, @file paths read (each checked), shaped for the session's engine, then sent. The files are marked sent only once the message is on its way. */
export async function ownerSendWith(ctx: Ctx, s: Rec, b: SendBody): Promise<{ queued: boolean }> {
  const items = resolve(ctx, s.id, b.attachments ?? [])
  const files = (b.files ?? []).slice(0, L.fileRefs).map((f) => readFileRef(s.cwd, f))
  const extra: Extra | undefined = assemble(s.engine, items, files)
  const r = await ownerSend(ctx, s.id, b.text.trim() || SEEN, b.steer === true, extra)
  markSent(ctx, items)
  return r
}

/** Pin or clear the goal. Native engines (Claude Code, Codex) get `/goal …` as a message and own it from there; the others keep it on the record and it rides every turn (goal.ts). */
export async function setGoal(ctx: Ctx, s: Rec, text: string | null): Promise<Rec['goal']> {
  const native = CODE_ENGINE_ATTACH[s.engine ?? 'claude-code'].goal === 'native'
  if (native) await ownerSend(ctx, s.id, text === null ? '/goal clear' : `/goal ${text}`, false)
  const r = liveRec(ctx, s.id) ?? s
  if (text === null) delete r.goal
  else r.goal = { text, native, setAt: Date.now() }
  save(ctx, r, true)
  note(ctx, r, text === null ? 'Goal cleared.' : `Goal set: ${text}`, { from: 'system' })
  return r.goal
}

export function attachRoutes(app: Hono, ctx: Ctx): void {
  const get = (id: string): Rec => { const s = sessions(ctx).get(id); if (!s) throw new HttpError(404, 'No such session'); return s }
  const who = (c: Context): 'owner' | 'phone' => ((c.get('principal') as { kind: string } | undefined)?.kind === 'owner' ? 'owner' : 'phone')
  const B = '/api/claude-code/sessions/:id'

  app.post(`${B}/attachments`, async (c) => {
    const no = ownerOrPhone(ctx, c); if (no) return no
    const s = get(c.req.param('id'))
    const bytes = await readCapped(c.req.raw.body, Number(c.req.header('content-length') ?? NaN) || undefined, L.fileBytes)
    const m = store(ctx, s.id, c.req.query('name') ?? 'file', bytes, who(c))
    return c.json({ id: m.id, name: m.name, kind: m.kind, mime: m.mime, size: m.size } satisfies CodeAttachmentRef)
  })
  // Bytes for the thumbnail. The type is what the bytes are (never the client's); nothing here can run: nosniff, a sandboxing CSP, and only pictures are shown inline.
  app.get(`${B}/attachments/:aid`, (c) => {
    const no = ownerOrPhone(ctx, c); if (no) return no
    const { meta, bytes } = load(ctx, get(c.req.param('id')).id, c.req.param('aid'))
    return new Response(new Uint8Array(bytes), { headers: {
      'content-type': meta.kind === 'text' ? 'text/plain; charset=utf-8' : meta.mime, 'content-length': String(bytes.length), 'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; sandbox", 'content-disposition': `${meta.kind === 'image' ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(meta.name)}`, 'cache-control': 'private, max-age=31536000, immutable',
    } })
  })
  app.delete(`${B}/attachments/:aid`, (c) => {
    const no = ownerOrPhone(ctx, c); if (no) return no
    remove(ctx, get(c.req.param('id')).id, c.req.param('aid'))
    return c.json({ ok: true })
  })
  app.get(`${B}/files`, async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const s = get(c.req.param('id'))
    return c.json({ files: await listFiles(s.cwd, (c.req.query('q') ?? '').slice(0, 200)).catch(() => []) })
  })
  app.put(`${B}/goal`, async (c) => {
    const no = ownerOrPhone(ctx, c); if (no) return no
    const p = z.object({ text: z.string().trim().min(1).max(1000).nullable() }).safeParse(await c.req.json().catch(() => null))
    if (!p.success) throw new HttpError(400, 'text: a goal of 1 to 1000 characters, or null to clear it')
    return c.json({ goal: (await setGoal(ctx, get(c.req.param('id')), p.data.text)) ?? null })
  })
}
