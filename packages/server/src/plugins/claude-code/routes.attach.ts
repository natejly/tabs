import { CODE_ATTACH_LIMITS as L, CODE_ENGINE_ATTACH, SCRATCH_REPO, type CodeAttachmentRef } from '@boathouse/protocol'
import type { Context, Hono } from 'hono'
import { z } from 'zod'
import { denyNonOwner } from '../../auth.js'
import { ownerOrPhone } from './ownerphone.js'
import type { Ctx } from '../../ctx.js'
import { HttpError } from '../../util.js'
import { assemble, type Extra } from './attachmap.js'
import { listFiles, load, sniff, markSent, readCapped, readFileRef, remove, resolve, STAGE, store } from './attach.js'
import { randomUUID } from 'node:crypto'
import { claimGoal, cleanGoal, endGoal, goalDelivered, goalLine } from './goal.js'
import { fitImage } from './imagefit.js'
import { engineOptions, sessionContext, snapshotContext } from './handoff.js'
import { mentionTail, recentPrs } from './mentionctx.js'
import { machineLabels, machineRows, projectRows } from './mentionlists.js'
import { peerEvents, peerOwning, peerSessions } from './peers.js'
import { compactOnReturn } from './idlecompact.js'
import { idleSinceOf, liveRec, note, ownerSend, save, steer } from './runner.js'
import { sessions, type Rec } from './store.js'
import { onOtherComputer, remoteFileRef, remoteRepoFiles } from './remotefiles.js'

const SEEN = 'See what I attached.'

/** Same repo; scratch sessions all share one repo id, so they must also be the same Bot's or the same folder. */
export const mentionable = (s: Rec, o: Rec): boolean => o.repoId === s.repoId && (s.repoId !== SCRATCH_REPO || o.agentId === s.agentId || o.cwd === s.cwd)

export interface SendBody { text: string; steer?: boolean; hold?: boolean; attachments?: string[]; files?: string[]; /** `@session` mentions: other sessions of this repo whose record rides this message as context. */ sessions?: string[]; models?: string[]; prs?: number[]; machines?: string[] }
/** The owner's message with its files: ids resolved, @file paths read (each checked), shaped for the session's engine, then sent. The files are marked sent only once the message is on its way. */
export async function ownerSendWith(ctx: Ctx, s: Rec, b: SendBody): Promise<{ queued: boolean }> {
  const items = await resolve(ctx, s.id, b.attachments ?? [])
  const files: Awaited<ReturnType<typeof readFileRef>>[] = []
  const far = onOtherComputer(ctx, s) // the folder is on a paired computer: @files are read there, never from this disk
  for (const f of (b.files ?? []).slice(0, L.fileRefs)) files.push(far ? await remoteFileRef(ctx, s, f) : await readFileRef(s.cwd, f))
  if (far && items.some((i) => i.meta.kind === 'file')) throw new HttpError(400, 'Only pictures, PDFs and text files can go to a session on another computer.')
  let extra: Extra | undefined = assemble(s.engine, items, files)
  for (const id of new Set(b.sessions ?? [])) { // the owner's own other sessions of the same repo, never this one
    const peer = sessions(ctx).get(id) ? undefined : await peerOwning(ctx, id)
    if (peer) { // another server's session: a snapshot of its stored record rides the message, and the record is untrusted there as much as here
      const evs = await peerEvents(ctx, peer, id)
      const row = (await peerSessions(ctx)).find((x) => x.id === id)
      if (!evs || !row) throw new HttpError(404, `${peer.name} could not be reached, so that session cannot be attached.`)
      const r = liveRec(ctx, s.id) ?? s
      r.tainted = true
      r.taintSources = [...new Set([...(r.taintSources ?? []), 'session-mention'])]
      save(ctx, r)
      extra = { blocks: [], refs: [], ...extra, tail: `${extra?.tail ?? ''}\n\n${snapshotContext(row.title, row.prompt ?? '', evs)}` }
      continue
    }
    const o = sessions(ctx).get(id)
    if (!o || o.id === s.id || !mentionable(s, o)) throw new HttpError(404, 'That session is not one of this repo\'s sessions.')
    if (o.tainted) { // the record carries what that session read: this one is as untrusted as it is (mirrors handoff's fresh())
      const r = liveRec(ctx, s.id) ?? s
      r.tainted = true
      r.taintSources = [...new Set([...(r.taintSources ?? []), ...(o.taintSources ?? []), 'session-mention'])]
      save(ctx, r)
    }
    extra = { blocks: [], refs: [], ...extra, tail: `${extra?.tail ?? ''}\n\n${await sessionContext(ctx, o)}` }
  }
  const named = mentionTail(b.models, b.prs, machineLabels(ctx, b.machines))
  if (named) extra = { blocks: [], refs: [], ...extra, tail: `${extra?.tail ?? ''}\n\n${named}` }
  const say = b.text.trim() || SEEN
  const cur = liveRec(ctx, s.id) ?? s
  if (compactOnReturn({ mode: ctx.settings.get().codeIdleCompaction, engine: cur.engine, tokens: cur.context?.tokens, idleSince: cur.state === 'idle' ? idleSinceOf(ctx, s.id) : undefined, now: Date.now(), ttl: cur.cacheTtlMs })) { const since = idleSinceOf(ctx, s.id); note(ctx, s, `Compacting the context after ${since ? `${Math.max(1, Math.round((Date.now() - since) / 60_000))} min` : 'a while'} idle`); await steer(ctx, s.id, '/compact', 'next').catch(() => undefined) }
  const r = await ownerSend(ctx, s.id, (liveRec(ctx, s.id) ?? s).ultrathink && say !== SEEN && !say.startsWith('/') ? `Ultrathink: ${say}` : say, b.steer === true, extra, b.hold === true) // the Ultrathink option: Claude Code reads the word as a request to think harder
  markSent(ctx, items)
  return r
}

/** Goal changes being applied right now, by session and key (or words): the same change arriving twice at once (a double Enter, a retried request) is one change. */
const applying = new Map<string, Promise<Rec['goal']>>()
const SAME_GOAL_MS = 5000

/**
 * Pin or clear the goal. Native engines (Claude Code, Codex) get `/goal …` as a message and own it from there; the others keep it on the record and it rides every turn (goal.ts).
 * Every change has an id (the caller's `key`, else a fresh one) that travels with the message and is claimed when the engine gets it, so it is delivered exactly once whatever replays the queue.
 * The goal shows once in the transcript, as the note below: the `/goal` message itself gets no bubble.
 */
export function setGoal(ctx: Ctx, s: Rec, text: string | null, by: 'owner' | 'phone' = 'owner', key?: string): Promise<Rec['goal']> {
  const cur = liveRec(ctx, s.id) ?? s
  if (key && (goalDelivered(cur, key) || cur.held?.some((m) => m.goal?.id === key))) return Promise.resolve(cur.goal) // this change was already made
  if (text !== null && cur.goal?.text === text && Date.now() - cur.goal.setAt < SAME_GOAL_MS) return Promise.resolve(cur.goal) // an old client's double send: the same words again within moments change nothing
  const slot = `${s.id}\0${key ?? text ?? ''}`
  const open = applying.get(slot)
  if (open) return open
  const run = applyGoal(ctx, s, text, by, key ?? randomUUID()).finally(() => applying.delete(slot))
  applying.set(slot, run)
  return run
}

async function applyGoal(ctx: Ctx, s: Rec, text: string | null, by: 'owner' | 'phone', id: string): Promise<Rec['goal']> {
  const eng = s.engine ?? 'claude-code'
  // Codex only takes a goal through its running app-server: a closed session pins it as context instead. Claude Code takes `/goal` as the first message of a resumed one.
  const native = CODE_ENGINE_ATTACH[eng].goal === 'native' && (eng === 'claude-code' || !!liveRec(ctx, s.id))
  if (native) await ownerSend(ctx, s.id, goalLine(text), false, { blocks: [], tail: '', refs: [], goal: { id, text } })
  const r = liveRec(ctx, s.id) ?? s
  if (!native) claimGoal(r, id)
  if (text === null) endGoal(r, 'cleared')
  else { r.goal = { text, native, setAt: Date.now(), by, status: native ? 'pending' : 'active' }; delete r.lastGoal } // a native goal says so until the engine reports it (active_goal)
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
    const raw = await readCapped(c.req.raw.body, Number(c.req.header('content-length') ?? NaN) || undefined, L.fileBytes)
    const kind = (() => { try { return sniff(raw).kind } catch { return undefined } })()
    const m = store(ctx, s.id, c.req.query('name') ?? 'file', kind === 'image' ? await fitImage(raw) : raw, who(c))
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
  app.get(`${B}/mentions`, async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const s = get(c.req.param('id'))
    const q = (c.req.query('q') ?? '').slice(0, 200)
    const agent = (c.req.query('agent') ?? '').slice(0, 80) // a pasted boathouse://chat/<id> link: that Bot's sessions, newest first
    const words = q.toLowerCase().split(/\s+/).filter(Boolean)
    const others = sessions(ctx).list().filter((o) => o.id !== s.id && mentionable(s, o) && (agent ? o.agentId === agent : words.every((w) => o.title.toLowerCase().includes(w)))).sort((a, b) => b.createdAt - a.createdAt).slice(0, 6)
    const models = (await engineOptions(ctx).catch(() => [])).flatMap((e) => e.models.map((m) => ({ id: m.id, label: m.label, engine: e.id }))).filter((m) => words.every((w) => `${m.id} ${m.label}`.toLowerCase().includes(w))).slice(0, 6)
    const projects = projectRows(ctx, q), machines = machineRows(ctx, q)
    const far = onOtherComputer(ctx, s) ? [] : words.length ? (await peerSessions(ctx).catch(() => [])).filter((o) => words.every((w) => o.title.toLowerCase().includes(w))).slice(0, 3) : []
    return c.json({ models, projects, machines, files: await (onOtherComputer(ctx, s) ? remoteRepoFiles(ctx, s.machineId!, s.cwd, q) : listFiles(s.cwd, q)).catch(() => []), sessions: [...others.map((o) => ({ id: o.id, title: o.title.slice(0, 120), engine: o.engine ?? 'claude-code' })), ...far.map((o) => ({ id: o.id, title: o.title.slice(0, 120), engine: o.engine ?? 'claude-code', snapshot: o.peer?.label ?? 'another server' }))] })
  })
  app.get(`${B}/open-prs`, async (c) => { // (not `/prs`, which routes.prs.ts owns for linked PRs) the `#` list: open PRs of this repo, GitHub only
    const no = denyNonOwner(c); if (no) return no
    const s = get(c.req.param('id'))
    return c.json({ prs: onOtherComputer(ctx, s) ? [] : await recentPrs(s.cwd, (c.req.query('q') ?? '').slice(0, 100)).catch(() => []) })
  })
  // The start page's + takes files before the session exists: uploaded under a stage id the start request then names (ownerstart.ts). Owner only.
  const stageOf = (c: Context): string => { const st = c.req.query('stage') ?? ''; if (!STAGE.test(st)) throw new HttpError(400, 'Bad stage'); return st }
  app.post('/api/claude-code/start-attachments', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const st = stageOf(c)
    const raw = await readCapped(c.req.raw.body, Number(c.req.header('content-length') ?? NaN) || undefined, L.fileBytes)
    const kind = (() => { try { return sniff(raw).kind } catch { return undefined } })()
    const m = store(ctx, st, c.req.query('name') ?? 'file', kind === 'image' ? await fitImage(raw) : raw, 'owner')
    return c.json({ id: m.id, name: m.name, kind: m.kind, mime: m.mime, size: m.size } satisfies CodeAttachmentRef)
  })
  app.delete('/api/claude-code/start-attachments/:aid', (c) => {
    const no = denyNonOwner(c); if (no) return no
    remove(ctx, stageOf(c), c.req.param('aid'))
    return c.json({ ok: true })
  })
  app.put(`${B}/goal`, async (c) => {
    const no = ownerOrPhone(ctx, c); if (no) return no
    const p = z.object({ text: z.string().max(4000).nullable(), key: z.string().min(1).max(64).optional() }).safeParse(await c.req.json().catch(() => null))
    const text = p.success && p.data.text !== null ? cleanGoal(p.data.text) : null
    if (!p.success || (p.data.text !== null && !text)) throw new HttpError(400, 'text: a goal of 1 to 1000 characters, or null to clear it')
    return c.json({ goal: (await setGoal(ctx, get(c.req.param('id')), text, who(c), p.data.key)) ?? null })
  })
}
