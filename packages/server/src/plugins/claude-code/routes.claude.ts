import { execFile } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { CODE_CC_MODES, type CodeControl } from '@boathouse/protocol'
import type { Hono } from 'hono'
import { z } from 'zod'
import { denyNonOwner } from '../../auth.js'
import { ownerOrPhone } from './ownerphone.js'
import type { Ctx } from '../../ctx.js'
import { HttpError, errMsg } from '../../util.js'
import { capsFor, folderCaps, probeError } from './caps.js'
import { cliRoutes } from './climgmt.js'
import { answerElicit } from './elicit.js'
import { outputTail } from './outputtail.js'
import { liveRec } from './runner.js'
import { save } from './save.js'
import { control } from './sessionctl.js'
import { readMemory, setupOf, writeMemory } from './setup.js'
import { addEvent, repoOf, sessions, type Rec } from './store.js'
import { childEnv } from './term.js'
import { readImage } from './toolimages.js'
import { readMedia } from './sendmedia.js'
import { fileStream, opener } from '../../uploads/filestream.js'
import { workflowScript } from './workflowscript.js'

/**
 * Claude Code's own session surfaces (codeClaude.ts): mid-session controls, discovery, MCP elicitation answers, the setup view (memory, hooks, rules, agents),
 * bash mode, tool-result pictures, the debug log, and the CLI management routes. Owner only: none of these is for a Bot (it has code_control) or a paired phone.
 */
const S1 = z.string().min(1).max(200)
export const ControlSchema: z.ZodType<CodeControl> = z.discriminatedUnion('op', [
  z.object({ op: z.literal('mode'), value: z.enum(CODE_CC_MODES) }),
  z.object({ op: z.literal('thinking'), value: z.number().int().min(0).max(128_000).nullable() }),
  z.object({ op: z.literal('outputStyle'), value: z.string().min(1).max(60) }),
  z.object({ op: z.literal('fast'), value: z.boolean() }),
  z.object({ op: z.literal('autocompact'), value: z.boolean() }),
  z.object({ op: z.literal('compact') }),
  z.object({ op: z.literal('background'), value: S1.optional() }),
  z.object({ op: z.literal('stopTask'), value: S1 }),
  z.object({ op: z.literal('mcpToggle'), name: S1, enabled: z.boolean() }),
  z.object({ op: z.literal('mcpReconnect'), name: S1 }),
  z.object({ op: z.literal('reloadPlugins') }),
  z.object({ op: z.literal('addDir'), value: z.string().min(1).max(1000) }),
  z.object({ op: z.literal('refreshCaps') }),
]) as z.ZodType<CodeControl>

async function body<T>(c: { req: { json(): Promise<unknown> } }, schema: z.ZodType<T>): Promise<T> {
  const p = schema.safeParse(await c.req.json().catch(() => null))
  if (!p.success) throw new HttpError(400, p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '))
  return p.data
}

/** Bash mode (`!cmd` in Claude Code): the owner's command runs in the session's folder, its output shows as a command row, and both ride the owner's next message as Claude Code's own bash-input/bash-stdout block. */
export const bashEnv = { run: (cmd: string, cwd: string): Promise<{ out: string; err: string; code: number }> => new Promise((ok) => { execFile('/bin/sh', ['-c', cmd], { cwd, env: childEnv(), timeout: 120_000, maxBuffer: 2 * 1024 * 1024 }, (e, out, err) => ok({ out: String(out ?? ''), err: String(err ?? ''), code: e ? (typeof (e as { code?: unknown }).code === 'number' ? (e as { code: number }).code : 1) : 0 })) }) }
const tail = (t: string, n = 20_000): string => (t.length > n ? `…${t.slice(-n)}` : t)

export function claudeRoutes(app: Hono, ctx: Ctx): void {
  const get = (id: string): Rec => { const s = liveRec(ctx, id) ?? sessions(ctx).get(id); if (!s) throw new HttpError(404, 'No such session'); return s }
  app.post('/api/claude-code/sessions/:id/control', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const b = await body(c, ControlSchema)
    return c.json(await control(ctx, get(c.req.param('id')).id, b, 'owner'))
  })
  app.get('/api/claude-code/sessions/:id/caps', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const s = get(c.req.param('id'))
    try { return c.json(await capsFor(ctx, s.id)) } catch (e) { throw new HttpError(503, probeError(e)) }
  })
  app.get('/api/claude-code/caps', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const id = c.req.query('repoId')
    const r = id ? repoOf(ctx, id) : undefined
    if (id && !r) throw new HttpError(404, 'No such repo')
    try { return c.json(await folderCaps(ctx, r?.path)) } catch (e) { throw new HttpError(503, probeError(e)) }
  })
  app.post('/api/claude-code/sessions/:id/elicit', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const b = await body(c, z.object({ id: z.string().min(1).max(64), action: z.enum(['accept', 'decline', 'cancel']), content: z.record(z.union([z.string().max(10_000), z.number(), z.boolean()])).optional() }))
    answerElicit(ctx, get(c.req.param('id')), b)
    return c.json({ ok: true })
  })
  app.get('/api/claude-code/sessions/:id/setup', (c) => {
    const no = denyNonOwner(c); if (no) return no
    return c.json(setupOf(ctx, get(c.req.param('id'))))
  })
  app.get('/api/claude-code/sessions/:id/memory', (c) => {
    const no = denyNonOwner(c); if (no) return no
    return c.json({ text: readMemory(ctx, get(c.req.param('id')), String(c.req.query('path') ?? '')) })
  })
  app.put('/api/claude-code/sessions/:id/memory', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const b = await body(c, z.object({ path: z.string().min(1).max(2000), text: z.string().max(200_000) }))
    writeMemory(ctx, get(c.req.param('id')), b.path, b.text)
    return c.json({ ok: true })
  })
  app.get('/api/claude-code/sessions/:id/debug-log', (c) => {
    const no = denyNonOwner(c); if (no) return no
    const s = get(c.req.param('id'))
    const f = path.join(ctx.cfg.dataRoot, 'jobs', `claude-${s.id}.debug.log`)
    let text = ''
    try { const st = fs.statSync(f); const fd = fs.openSync(f, 'r'); try { const n = Math.min(st.size, 200_000); const b = Buffer.alloc(n); fs.readSync(fd, b, 0, n, st.size - n); text = b.toString() } finally { fs.closeSync(fd) } } catch { /* no log */ }
    return c.json({ text, on: !!s.cc?.debug })
  })
  // A workflow's script (the Workflow call's own, or the file Claude Code kept): the transcript block's "Script".
  app.get('/api/claude-code/sessions/:id/workflow-script', (c) => {
    const no = denyNonOwner(c); if (no) return no
    const r = workflowScript(ctx, get(c.req.param('id')), c.req.query('task') ?? '')
    if (!r) throw new HttpError(404, 'No script for this workflow')
    return c.json(r)
  })
  app.get('/api/claude-code/sessions/:id/tool-images/:name', (c) => {
    const no = ownerOrPhone(ctx, c); if (no) return no
    const img = readImage(ctx, get(c.req.param('id')).id, c.req.param('name'))
    if (!img) throw new HttpError(404, 'No such picture')
    return new Response(new Uint8Array(img.bytes), { headers: { 'content-type': img.mime, 'cache-control': 'private, max-age=3600', 'x-content-type-options': 'nosniff' } })
  })
  // What the agent sent the owner (sendmedia.ts). The type is fixed by the stored extension; only images, video, audio and PDF may be shown inline, everything else is always a download.
  // SVG gets a sandboxing CSP so it can never run script if opened on its own; nothing is ever served as HTML.
  app.get('/api/claude-code/sessions/:id/media/:name', (c) => {
    const no = ownerOrPhone(ctx, c); if (no) return no
    const m = readMedia(ctx, get(c.req.param('id')).id, c.req.param('name'))
    if (!m) throw new HttpError(404, 'No such file')
    const inline = c.req.query('download') !== '1' && ['image', 'video', 'audio', 'pdf'].includes(m.kind)
    const nm = (c.req.query('name') ?? 'file').replace(/[\u0000-\u001f\u007f"\\/]/g, '_').slice(0, 120) || 'file'
    const ext = c.req.param('name').split('.').pop()!
    const filename = ext === 'bin' || /\.[A-Za-z0-9]{1,6}$/.test(nm) ? nm : `${nm}.${ext}`
    const f = fileStream(opener(m.path)) // any size
    if (!f) throw new HttpError(404, 'No such file')
    return new Response(f.body, { headers: {
      'content-type': m.mime, 'content-length': String(f.size), 'x-content-type-options': 'nosniff', 'cache-control': 'private, max-age=3600',
      'content-disposition': `${inline ? 'inline' : 'attachment'}; filename="${filename.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:; media-src 'self'; sandbox", 'cross-origin-resource-policy': 'same-origin',
    } })
  })
  app.post('/api/claude-code/sessions/:id/bash', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const b = await body(c, z.object({ command: z.string().trim().min(1).max(4000) }))
    const s = get(c.req.param('id'))
    if (s.remote) throw new HttpError(409, 'This session runs on another computer; use its terminal there')
    if (!fs.existsSync(s.cwd)) throw new HttpError(409, 'The session folder is gone')
    const id = `bash-${crypto.randomBytes(6).toString('hex')}`
    addEvent(ctx, s.id, { kind: 'tool_use', id, name: 'Bash', input: { command: b.command, description: 'You ran this in bash mode' } })
    let r: { out: string; err: string; code: number }
    try { r = await bashEnv.run(b.command, s.cwd) } catch (e) { r = { out: '', err: errMsg(e), code: 1 } }
    const shown = [r.out, r.err].filter(Boolean).join('\n')
    addEvent(ctx, s.id, { kind: 'tool_result', toolUseId: id, ...outputTail(shown), isError: r.code !== 0 })
    const rec = liveRec(ctx, s.id) ?? s
    ;(rec.bashCtx ??= []).push(`<bash-input>${b.command}</bash-input>\n<bash-stdout>${tail(r.out)}</bash-stdout>${r.err ? `<bash-stderr>${tail(r.err, 4000)}</bash-stderr>` : ''}`)
    rec.bashCtx = rec.bashCtx.slice(-5)
    save(ctx, rec, true)
    return c.json({ ok: r.code === 0, code: r.code, output: tail(shown, 20_000) })
  })
  cliRoutes(app, ctx)
}
