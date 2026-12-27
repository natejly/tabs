import fs from 'node:fs'
import { inspectTarget } from '../files/inspectroutes.js'
import os from 'node:os'
import type { IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import type { Context, Hono } from 'hono'
import type { Principal } from '@boathouse/protocol'
import { WebSocketServer } from 'ws'
import { z } from 'zod'
import { denyNonOwner, makeAuthenticate, trackSession } from '../../auth.js'
import { actAs, bindActor } from '../../actor.js'
import { ensureToken } from '../../config.js'
import { ALLOWED_ORIGINS } from '../../http.js'
import type { Ctx } from '../../ctx.js'
import { ownerOrPhone, ownerOrReviewPhone } from './ownerphone.js'
import { HttpError } from '../../util.js'
import { safeDir } from './routes.sessions.js'
import { machineLabel } from './machines.js'
import { onOtherComputer, remoteListDir, remoteReadFile, remoteReadRange } from './remotefiles.js'
import { repoOf, sessions } from './store.js'
import { actionsOf } from './projectfile.js'
import { liveActions, runProjectAction, stopAction } from './projectactions.js'
import { ensureFolder } from './wtsafe.js'
import { claudeUnder, foregroundCommand, procEnv, type Proc } from './procs.js'
import { join, leave, mayType, resized, shareRole, type Viewer } from './sharedterm.js'
import { handTerminal, takeBackTerminal } from './termhand.js'
import { shellGet, shellKill, shellRespawn, shellKillSession, shellList, shellLive, shellRead, shellSnapshot, shellStart, ShellRefused, type OwnerShell } from './shell.js'
import { allFiles } from './attach.js'
import { MAX_INDEX } from './searchindex.js'
import { rankMatches } from './filesearch.js'
import { hostFolderRoutes } from './hostfolders.js'
import { cancelGrep, moreGrep, startGrep } from './grepjob.js'
import { changedPmFiles, FileRefused, listDir, MAX_PREVIEW, projectScripts, readFile, readRange, readRaw, resolvePm, SCRIPT_NAME, streamRaw, writeFile } from './worktreefiles.js'

const Size = z.object({ cols: z.number().int().min(2).max(500), rows: z.number().int().min(2).max(200) })
/** A script run names the script AND the body the owner confirmed: if package.json changed since, the run is refused. */
const Start = z.object({ script: z.string().max(80).optional(), command: z.string().max(2000).optional() }).merge(Size.partial())
/** A save names the file, its whole new text and the version it was opened at. */
const Save = z.object({ path: z.string().min(1).max(1024), text: z.string().max(MAX_PREVIEW), version: z.string().length(64) })
const Msg = z.union([z.object({ t: z.literal('in'), d: z.string().min(1).max(65536) }), z.object({ t: z.literal('resize') }).merge(Size)])

/** Not a session id (those are uuids): the New tab's terminal, a shell in the owner's home folder that belongs to no session. Only the shells routes know it; files, scripts and the rest still 404. */
const HOME_SHELLS = 'home'
const pubShell = (s: OwnerShell, t?: Proc[], readOnly?: boolean) => ({ ...(readOnly ? { readOnly: true as const } : {}), ...(s.restored && !s.pty ? { restored: true as const } : {}), id: s.id, kind: s.kind, title: s.title, script: s.script, ...(s.machine ? { machineId: s.machine.id, machineLabel: s.machine.label } : {}), cwd: s.cwd, startedAt: s.startedAt, live: shellLive(s), exitCode: s.exitCode ?? null, ...(shellLive(s) && claudeUnder(s.pty?.pid, t) ? { claude: true as const } : {}), ...(shellLive(s) && foregroundCommand(s.pty?.pid, t) ? { running: foregroundCommand(s.pty?.pid, t) } : {}), ...(s.bots?.length ? { bots: s.bots } : {}) })

/**
 * The Terminal and Files views of the coding tab. every route here is owner-only (denyNonOwner: a paired phone gets 403) except the read-only GET files and GET file, which a paired iPhone may read (P05b).
 * They read and spawn in the session's worktree only; no tool, Bot or hook can reach them.
 */
export function viewRoutes(app: Hono, ctx: Ctx): void {
  hostFolderRoutes(app, ctx) // folders outside the workspace the owner approved: read only
  const exists = (id: string) => id === HOME_SHELLS || !!sessions(ctx).get(id)
  /** The session and its worktree, which must still exist and not be a place Boathouse refuses to work in. */
  const wt = (id: string, remoteOk = false) => {
    const s = sessions(ctx).get(id)
    if (!s) throw new HttpError(404, 'No such session')
    if (onOtherComputer(ctx, s)) { // that folder is on another computer: only the terminal (over its daemon) reaches it, never this server's files
      if (!remoteOk) throw new HttpError(409, `This session runs on ${machineLabel(ctx, s.machineId)}; its files are there, not on this server.`)
      return s
    }
    const bad = safeDir(s.cwd)
    if (bad) throw new HttpError(409, `The working folder is not available: ${bad}`)
    return s
  }
  const confine = (cwd: string) => ({ root: cwd, dataRoot: ctx.cfg.dataRoot })
  const refuse = <T>(fn: () => T): T => {
    try { return fn() } catch (e) {
      if (e instanceof FileRefused || e instanceof ShellRefused) throw new HttpError(e.status, e.message)
      throw e
    }
  }
  const base = '/api/claude-code/sessions/:id'
  // A deleted session's terminals go with it (viewRoutes is registered before sessionRoutes so this wraps the delete handler).
  app.use(base, async (c, next) => { await next(); if (c.req.method === 'DELETE' && c.res.status === 200) shellKillSession(ctx, c.req.param('id')) })
  /** Scripts for the confirm sheet: the exact command, bodies with pre/post hooks, the package manager's absolute path (or why there is none), and which package-manager files the agent changed since the session's base. */
  app.get(`${base}/scripts`, async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const s = wt(c.req.param('id'))
    const found = projectScripts(confine(s.cwd))
    let pmPath: string | null = null, pmError: string | undefined
    try { pmPath = resolvePm(found.pm, s.cwd) } catch (e) { pmError = e instanceof FileRefused ? e.message : 'Could not find the package manager' }
    const baseRef = s.result?.baseSha ?? s.ship?.baseSha ?? s.result?.base ?? s.ship?.base ?? repoOf(ctx, s.repoId)?.base
    const diff = await changedPmFiles(confine(s.cwd), baseRef)
    return c.json({ ...found, pmPath, ...(pmError ? { pmError } : {}), baseKnown: diff.known, changed: diff.changed })
  })
  /** Project actions from .tabs/project.json (read from the owner's checkout): the list for the session, and a run that names the exact command the owner saw. */
  app.get(`${base}/actions`, async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const s = wt(c.req.param('id'))
    const repo = repoOf(ctx, s.repoId)
    return c.json({ actions: repo ? actionsOf(repo) : [], auto: !!repo?.projectScripts, live: liveActions(s.id) })
  })
  app.post(`${base}/actions/:aid/run`, async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const p = z.object({ command: z.string().max(2000) }).safeParse(await c.req.json().catch(() => ({})))
    if (!p.success) throw new HttpError(400, 'Bad request')
    if (ctx.settings.get().halted) throw new HttpError(409, 'Tabs is stopped. Resume in Settings.')
    const s = wt(c.req.param('id'))
    if (s.remote) throw new HttpError(409, 'Project actions run on the server, not on another computer')
    const repo = repoOf(ctx, s.repoId)
    const hit = repo ? actionsOf(repo).find((x) => x.id === c.req.param('aid')) : undefined
    if (!hit) throw new HttpError(404, 'No such action in the project file')
    if (p.data.command !== hit.command) throw new HttpError(409, 'The action changed since you looked at it. Review it again.')
    ctx.audit.log('code_project_action', s.agentId, { session: s.id, action: hit.id, by: 'owner' })
    return c.json(await runProjectAction(ctx, s, hit, 'manual'))
  })
  app.delete(`${base}/actions/:aid/run`, (c) => {
    const no = denyNonOwner(c); if (no) return no
    const s = wt(c.req.param('id'))
    return c.json({ stopped: stopAction(s.id, c.req.param('aid')) })
  })
  app.get(`${base}/files`, async (c) => {
    const no = ownerOrReviewPhone(ctx, c); if (no) return no
    const s = wt(c.req.param('id'), true)
    try { return c.json(onOtherComputer(ctx, s) ? await remoteListDir(ctx, s, c.req.query('path') ?? '') : await listDir(confine(s.cwd), c.req.query('path') ?? '', c.req.query('ignored') === '1')) } catch (e) { return refuse(() => { throw e }) }
  })
  // Go to file (fuzzy path match) and content search, over the same file list as the @file picker.
  app.get(`${base}/find`, async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const s = wt(c.req.param('id'))
    const matches = await allFiles(s.cwd).then((a) => rankMatches(a.files.slice(0, MAX_INDEX), (c.req.query('q') ?? '').slice(0, 200), 200), () => [])
    return c.json({ files: matches.map((m) => m.path), ranges: matches.map((m) => m.ranges) })
  })
  // Content search answers within 250 ms with what it has and keeps filling: the reply carries `job` until `done`; GET grep/:job?since=N returns the hits after N, DELETE ends it.
  app.get(`${base}/grep`, async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const s = wt(c.req.param('id'))
    const f = (k: string) => c.req.query(k) === '1'
    return c.json(await startGrep(s.id, s.cwd, (c.req.query('q') ?? '').slice(0, 500), { matchCase: f('case'), word: f('word'), regex: f('regex') }))
  })
  app.get(`${base}/grep/:job`, async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const r = await moreGrep(c.req.param('id'), c.req.param('job'), Math.max(0, Number(c.req.query('since')) || 0))
    return r ? c.json(r) : c.json({ error: 'That search has ended' }, 404)
  })
  app.delete(`${base}/grep/:job`, (c) => { const no = denyNonOwner(c); if (no) return no; cancelGrep(c.req.param('id'), c.req.param('job')); return c.json({ ok: true }) })
  app.get(`${base}/file`, async (c) => {
    const no = ownerOrReviewPhone(ctx, c); if (no) return no
    const s = wt(c.req.param('id'), true)
    if (onOtherComputer(ctx, s)) { try { return c.json(await remoteReadFile(ctx, s, c.req.query('path') ?? '')) } catch (e) { return refuse(() => { throw e }) } }
    return c.json(refuse(() => readFile(confine(s.cwd), c.req.query('path') ?? '')))
  })
  // Large text in slices (Preview.truncated files) and image/audio/video bytes. Same containment and the same phone read access as GET file; not for sessions on another computer.
  app.get(`${base}/file/range`, async (c) => {
    const no = ownerOrReviewPhone(ctx, c); if (no) return no
    const s = wt(c.req.param('id'), true)
    if (onOtherComputer(ctx, s)) { try { return c.json(await remoteReadRange(ctx, s, c.req.query('path') ?? '', Number(c.req.query('offset') ?? 0))) } catch (e) { return refuse(() => { throw e }) } } // "Load anyway"
    return c.json(refuse(() => readRange(confine(s.cwd), c.req.query('path') ?? '', Number(c.req.query('offset') ?? 0))))
  })
  app.get(`${base}/file/raw`, async (c) => {
    const no = ownerOrReviewPhone(ctx, c); if (no) return no
    const s = wt(c.req.param('id'), true)
    if (onOtherComputer(ctx, s)) throw new HttpError(409, 'Media opens only on the computer the session runs on')
    const r = refuse(() => streamRaw(confine(s.cwd), c.req.query('path') ?? ''))
    return c.body(r.body, 200, { 'content-type': r.mime, 'content-length': String(r.size), 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox" })
  })
  // The tree's Download: any file the tree may read (same containment), always as an attachment and never rendered.
  app.get(`${base}/file/download`, async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const s = wt(c.req.param('id'), true)
    if (onOtherComputer(ctx, s)) throw new HttpError(409, 'Downloads work only on the computer the session runs on')
    const r = refuse(() => streamRaw(confine(s.cwd), c.req.query('path') ?? '', true))
    return c.body(r.body, 200, { 'content-type': 'application/octet-stream', 'content-length': String(r.size), 'content-disposition': 'attachment', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox" })
  })
  // A ZIP in the worktree, listed and read an entry at a time by the Library's archive reader (size, entry count and entry size capped there). Owner only. POST only carries a password.
  const zip = async (c: Context, body: Record<string, unknown>) => {
    const no = denyNonOwner(c); if (no) return no
    const s = wt(c.req.param('id')!, true)
    if (onOtherComputer(ctx, s)) throw new HttpError(409, 'A ZIP opens only on the computer the session runs on')
    const file = c.req.param('file')!
    if (!/\.zip$/i.test(file)) throw new HttpError(400, 'Not a ZIP file')
    const r = refuse(() => readRaw(confine(s.cwd), file, true))
    const q = (k: string) => (body[k] === undefined ? (k === 'password' ? undefined : c.req.query(k)) : String(body[k])) // a password in a URL lands in logs: only the body carries one
    return c.json(await inspectTarget({ name: file, bytes: r.bytes }, q, `code/${s.id}/${file}`))
  }
  app.get(`${base}/zip/:file/inspect`, (c) => zip(c, {}))
  app.post(`${base}/zip/:file/inspect`, async (c) => zip(c, ((await c.req.json().catch(() => ({}))) ?? {}) as Record<string, unknown>))
  app.put(`${base}/file`, async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const p = Save.safeParse(await c.req.json().catch(() => ({})))
    if (!p.success) throw new HttpError(400, 'Bad request')
    if (ctx.settings.get().halted) throw new HttpError(409, 'Tabs is stopped. Resume in Settings.')
    const s = wt(c.req.param('id'))
    const r = refuse(() => writeFile(confine(s.cwd), p.data.path, p.data.text, p.data.version))
    ctx.audit.log('code_file_edit', s.agentId, { session: s.id, path: r.path, bytes: r.size, by: 'owner' })
    return c.json(r)
  })

  /** The owner, or (only with "Share terminals with a paired phone" on) a paired phone that watches. */
  const sharedRole = (c: { get(k: string): unknown }) => shareRole(ctx, c.get('principal') as Principal | undefined)
  app.get(`${base}/shells`, (c) => { const role = sharedRole(c); if (!role) return c.json({ error: 'Only the home device can do that' }, 403); const t = procEnv.table(); return c.json(shellList(ctx, c.req.param('id'), exists).map((s) => pubShell(s, t, role === 'watch'))) })
  app.post(`${base}/shells`, async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const p = Start.safeParse(await c.req.json().catch(() => ({})))
    if (!p.success) throw new HttpError(400, 'Bad request')
    const home = c.req.param('id') === HOME_SHELLS
    if (home && p.data.script !== undefined) throw new HttpError(400, 'A home terminal runs no scripts')
    if (!home) { // a removed worktree is recreated before a terminal opens in it; a folder that cannot come back is reported as it is
      const gone = sessions(ctx).get(c.req.param('id'))
      if (gone && !onOtherComputer(ctx, gone) && !fs.existsSync(gone.cwd)) { const why = await ensureFolder(ctx, gone, () => {}); if (why) throw new HttpError(409, `Terminal folder does not exist. ${why}`) }
    }
    const s = home ? { id: HOME_SHELLS, cwd: os.homedir() } as ReturnType<typeof wt> : wt(c.req.param('id'), true)
    if (ctx.settings.get().halted) throw new HttpError(409, 'Tabs is stopped. Resume in Settings.')
    let script: { pm: string; name: string; pmPath: string } | undefined
    if (p.data.script !== undefined) {
      const found = projectScripts(confine(s.cwd))
      const hit = found.scripts.find((x) => x.name === p.data.script)
      if (!SCRIPT_NAME.test(p.data.script) || !hit) throw new HttpError(400, 'That script is not in package.json')
      if (p.data.command !== hit.command) throw new HttpError(409, 'The script changed since you looked at it. Review it again.')
      script = { pm: found.pm, name: p.data.script, pmPath: refuse(() => resolvePm(found.pm, s.cwd)) }
    }
    const remote = onOtherComputer(ctx, s) ? { machineId: s.machineId!, label: machineLabel(ctx, s.machineId), bridge: ctx.bridge } : undefined
    const sh = refuse(() => shellStart(ctx, { sessionId: s.id, cwd: s.cwd, remote, script, cols: p.data.cols, rows: p.data.rows, exists }))
    return c.json(pubShell(sh), 201)
  })
  const one = (c: { req: { param(k: string): string } }) => {
    const sh = shellGet(ctx, c.req.param('id'), c.req.param('sid'))
    if (!sh) throw new HttpError(404, 'No such terminal')
    return sh
  }
  // A terminal restored after a server restart comes back only when the owner opens or focuses it (never at boot): a fresh login shell in the session's folder, the history kept above it.
  app.post(`${base}/shells/:sid/respawn`, async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const p = z.object({ cols: z.number().int().min(10).max(500).optional(), rows: z.number().int().min(2).max(300).optional() }).safeParse(await c.req.json().catch(() => ({})))
    if (!p.success) throw new HttpError(400, 'Bad request')
    if (ctx.settings.get().halted) throw new HttpError(409, 'Tabs is stopped. Resume in Settings.')
    const sh = one(c)
    const home = c.req.param('id') === HOME_SHELLS
    const s = home ? { id: HOME_SHELLS, cwd: os.homedir() } as ReturnType<typeof wt> : wt(c.req.param('id'), true)
    const remote = onOtherComputer(ctx, s) ? { machineId: s.machineId!, label: machineLabel(ctx, s.machineId), bridge: ctx.bridge } : undefined
    return c.json(pubShell(refuse(() => shellRespawn(ctx, sh, { cwd: s.cwd, remote, cols: p.data.cols, rows: p.data.rows, exists }))))
  })
  app.delete(`${base}/shells/:sid`, (c) => { const no = denyNonOwner(c); if (no) return no; shellKill(ctx, one(c)); return c.json({ ok: true }) })
  // The owner hands a terminal to a Bot (or takes it back): the Bot then reads its output and types into it (termhand.ts).
  app.post(`${base}/shells/:sid/bots`, async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const p = z.object({ botId: z.string().min(1).max(100) }).safeParse(await c.req.json().catch(() => null))
    if (!p.success || !ctx.agents.get(p.data.botId)) throw new HttpError(404, 'No such Bot')
    const sh = one(c)
    if (!shellLive(sh)) throw new HttpError(409, 'That terminal has ended')
    handTerminal(sh, p.data.botId, !claudeUnder(sh.pty?.pid)) // a plain shell: the owner lets the Bot run commands in it
    return c.json(pubShell(sh))
  })
  app.delete(`${base}/shells/:sid/bots/:botId`, (c) => { const no = denyNonOwner(c); if (no) return no; const sh = one(c); takeBackTerminal(sh, c.req.param('botId')); return c.json(pubShell(sh)) })
  app.get(`${base}/shells/:sid/term`, (c) => {
    if (!sharedRole(c)) return c.json({ error: 'Only the home device can do that' }, 403)
    const q = Number(c.req.query('after'))
    return c.json(shellRead(one(c), Number.isFinite(q) && q > 0 ? Math.floor(q) : 0))
  })
}

const WS_PATH = /^\/api\/claude-code\/sessions\/([^/]+)\/shells\/([^/]+)\/ws$/
/** `GET .../shells/:sid/ws`: the owner's terminal, same frames as the coding-terminal socket (`hello`, `out`, `exit`; client `in`, `resize`). Anyone but the owner principal is refused at the upgrade. */
export function shellUpgrades(ctx: Ctx) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024, perMessageDeflate: false, handleProtocols: (p) => [...p].find((x) => x.startsWith('bearer.')) ?? false })
  return [{
    pattern: WS_PATH,
    handle(req: IncomingMessage, socket: Duplex, head: Buffer, m: RegExpMatchArray) {
      const refuse = (code: number, text: string) => (socket.write(`HTTP/1.1 ${code} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`), socket.destroy())
      if ((req.url ?? '').includes('?') && new URL(req.url!, 'http://x').searchParams.has('token')) return refuse(400, 'Bad Request')
      const given = String(req.headers['sec-websocket-protocol'] ?? '').split(',').map((s) => s.trim()).find((s) => s.startsWith('bearer.'))?.slice(7)
      const principal = makeAuthenticate(ctx, ensureToken(ctx.cfg.dataRoot))(given)
      if (!principal) {
        ctx.audit.log('auth_failure', undefined, { scope: 'owner', path: (req.url ?? '').split('?')[0] })
        return refuse(401, 'Unauthorized')
      }
      const role = shareRole(ctx, principal)
      if (!role) return refuse(403, 'Forbidden') // the owner's shell: a phone cannot even watch unless the owner shared terminals
      const origin = req.headers.origin
      if (origin && !ALLOWED_ORIGINS.has(origin)) return refuse(403, 'Forbidden')
      if (ctx.plugins.isOff('claude-code')) return refuse(404, 'Not Found') // Claude Code is off
      if (ctx.settings.get().halted) return refuse(409, 'Conflict') // Stop all
      const sh = shellGet(ctx, decodeURIComponent(m[1]!), decodeURIComponent(m[2]!))
      if (!sh) return refuse(404, 'Not Found')
      actAs(principal, () => wss.handleUpgrade(req, socket, head, (ws) => {
        const send = (o: object) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(o)) }
        let pending = ''
        let timer: ReturnType<typeof setTimeout> | undefined
        const flush = () => { timer = undefined; if (pending) send({ t: 'out', d: pending }); pending = '' }
        const snap = shellSnapshot(sh)
        send({ t: 'hello', pty: true, ...(role === 'watch' ? { readOnly: true } : {}), ...(sh.machine ? { machine: sh.machine.label, cwd: sh.cwd } : {}) })
        if (snap.text) send({ t: 'out', d: snap.text, replay: true }) // history: the client must not answer the old queries in it (cursor reports would land in the live shell)
        const viewer: Viewer = { role, send }
        const sub = (chunk: string) => { if (chunk) { pending += chunk; timer ??= setTimeout(flush, 16) } }
        sh.subs.add(sub)
        join(sh, viewer)
        let alive = shellLive(sh)
        const poll = setInterval(() => {
          if (ctx.plugins.isOff('claude-code') || ctx.settings.get().halted) return void ws.close(4403, 'stopped') // turned off or Stop all while open
          if (shellGet(ctx, decodeURIComponent(m[1]!), sh.id) !== sh) { flush(); send({ t: 'closed' }); return void ws.close(1000, 'closed') } // closed in another window
          if (alive && !shellLive(sh)) { alive = false; flush(); send({ t: 'exit', code: sh.exitCode ?? null }) }
        }, 300)
        if (!alive) send({ t: 'exit', code: sh.exitCode ?? null })
        ws.on('message', bindActor((raw) => {
          if (!shellLive(sh) || ctx.plugins.isOff('claude-code') || ctx.settings.get().halted) return
          let j: unknown
          try { j = JSON.parse(String(raw)) } catch { return }
          const p = Msg.safeParse(j)
          if (!p.success) return
          if (role !== 'operate') return // a watcher neither types nor resizes
          if (p.data.t === 'in') { if (mayType(sh, viewer, p.data.d)) sh.pty?.write(p.data.d) }
          else resized(sh, viewer, p.data)
        }))
        const untrack = trackSession(ctx, principal, () => ws.close(4401, 'revoked'), given)
        const close = () => { untrack(); leave(sh, viewer); sh.subs.delete(sub); clearInterval(poll); if (timer) clearTimeout(timer) }
        ws.on('close', bindActor(close))
        ws.on('error', bindActor(close))
      }))
    },
  }]
}
