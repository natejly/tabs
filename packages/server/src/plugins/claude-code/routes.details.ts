import fs from 'node:fs'
import type { Hono } from 'hono'
import { z } from 'zod'
import type { CodeLineageItem, CodeLineageRes } from '@boathouse/protocol'
import { denyNonOwner } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { HttpError, errMsg } from '../../util.js'
import { changeTotals, installedEditors, machineName, untrackedLines } from './details.js'
import { BRANCH_NAME, git, mergeBase } from './git.js'
import { notOwn, sessionPorts, stopServer } from './ports.js'
import { machineLabel, remoteExec, shq } from './machines.js'
import { gitOf, onOtherComputer } from './remotefiles.js'
import { liveRec } from './runner.js'
import { save } from './save.js'
import { assertCanMove, checkoutPr, pullFf, runIn } from './pull.js'
import { repoOf, sessions, type Rec } from './store.js'

const Switch = z.object({ name: z.string().min(1).max(120).regex(BRANCH_NAME), create: z.boolean().optional() })

/**
 * The session tab's Details panel (T3's ThreadDetailsPanel): machine and editors, branch and "Changes vs base", the session's listening ports and its lineage. EVERY route is owner-only.
 * The folder is read from the session's record on each request (`cwd` moves when Claude enters a worktree), never cached.
 */
export function detailsRoutes(app: Hono, ctx: Ctx): void {
  const B = '/api/claude-code/sessions/:id'
  const rec = (id: string): Rec => {
    const s = liveRec(ctx, id) ?? sessions(ctx).get(id)
    if (!s) throw new HttpError(404, 'No such session')
    return s
  }
  const baseOf = (s: Rec) => ({ ref: s.result?.baseSha ?? s.ship?.baseSha ?? s.result?.base ?? s.ship?.base ?? repoOf(ctx, s.repoId)?.base, label: s.result?.base ?? s.ship?.base ?? repoOf(ctx, s.repoId)?.base })

  app.get(`${B}/details`, async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const s = rec(c.req.param('id'))
    if (onOtherComputer(ctx, s)) return c.json(await remoteDetails(ctx, s, baseOf(s)))
    const cwd = s.cwd
    const out: Record<string, unknown> = { machine: await machineName(), cwd, editors: installedEditors(), live: s.live && s.state !== 'idle', forge: s.ship?.forge ?? repoOf(ctx, s.repoId)?.forge, folderGone: !fs.existsSync(cwd), worktree: !!s.madeWt || (!!repoOf(ctx, s.repoId)?.path && repoOf(ctx, s.repoId)!.path !== cwd) }
    if (out.folderGone) return c.json(out)
    try { out.branch = (await git(cwd, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim() } catch { return c.json(out) } // not a git folder: no version control section
    const b = baseOf(s)
    try {
      const from = b.ref ? await mergeBase(cwd, b.ref).catch(() => 'HEAD') : 'HEAD' // no base known: what is uncommitted
      const names = (await git(cwd, ['ls-files', '--others', '--exclude-standard', '-z'], { timeout: 10_000 })).split('\0').filter(Boolean)
      out.changes = { ...changeTotals(await git(cwd, ['diff', '--numstat', '-z', '-M', from, '--'], { timeout: 10_000 }), untrackedLines(cwd, names)), base: b.ref && from !== 'HEAD' ? b.label : null }
    } catch { /* the totals are best effort: the row just hides */ }
    return c.json(out)
  })

  app.get(`${B}/branches`, async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const s = rec(c.req.param('id'))
    const other = onOtherComputer(ctx, s)
    if (!other && !fs.existsSync(s.cwd)) throw new HttpError(409, 'The working folder is gone.')
    const g = other ? gitOf(ctx, s) : (a: string[]) => git(s.cwd, a)
    const [cur, all, rem] = await Promise.all([g(['rev-parse', '--abbrev-ref', 'HEAD']), g(['for-each-ref', '--format=%(refname:short)', 'refs/heads/']), g(['for-each-ref', '--format=%(refname:short)', 'refs/remotes/origin/'])]).catch((e) => { throw new HttpError(409, `Branches could not be read: ${errMsg(e).slice(0, 200)}`) })
    const names = (t: string) => t.split('\n').map((x) => x.trim()).filter((x) => BRANCH_NAME.test(x))
    const local = names(all).slice(0, 200)
    // Remote-only branches (`origin/x` -> `x`): switching to one makes a local branch that tracks it.
    const remote = names(rem).map((x) => x.replace(/^origin\//, '')).filter((x) => x !== 'HEAD' && x !== 'origin' && !local.includes(x)).slice(0, 200)
    return c.json({ current: cur.trim(), branches: local, remote })
  })

  // Switching only while the session is idle: the worker's files must not move under it. Git itself refuses a switch that would overwrite local changes. A session on another computer switches there, through its daemon.
  app.post(`${B}/branch`, async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const p = Switch.safeParse(await c.req.json().catch(() => ({})))
    if (!p.success) throw new HttpError(400, 'Bad request')
    const s = rec(c.req.param('id'))
    await assertCanMove(ctx, s, 'Switching branches')
    try { await runIn(ctx, s)(p.data.create ? ['switch', '-c', p.data.name] : ['switch', p.data.name]) } catch (e) { throw new HttpError(409, `The switch did not go through: ${String((e as { stderr?: unknown }).stderr || errMsg(e)).split('\n').filter(Boolean).slice(0, 2).join(' ').slice(0, 300)}`) }
    const now = rec(s.id)
    now.branch = p.data.name
    save(ctx, now)
    return c.json({ branch: p.data.name })
  })

  // A pull request by number or address -> a local branch `pr-N`, then the session moves onto it.
  app.post(`${B}/checkout-pr`, async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const p = z.object({ pr: z.string().trim().min(1).max(300) }).safeParse(await c.req.json().catch(() => ({})))
    if (!p.success) throw new HttpError(400, 'Bad request')
    const s = rec(c.req.param('id'))
    const r = await checkoutPr(ctx, s, p.data.pr)
    const now = rec(s.id)
    now.branch = r.branch
    save(ctx, now)
    return c.json(r)
  })

  app.post(`${B}/pull`, async (c) => {
    const no = denyNonOwner(c); if (no) return no
    return c.json({ line: await pullFf(ctx, rec(c.req.param('id'))) })
  })

  app.get(`${B}/ports`, async (c) => {
    const no = denyNonOwner(c); if (no) return no
    rec(c.req.param('id'))
    return c.json({ ports: notOwn(await sessionPorts(c.req.param('id')), ctx.cfg.port) })
  })

  app.post(`${B}/ports/stop`, async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const p = z.object({ pid: z.number().int().min(2), port: z.number().int().min(1).max(65535) }).safeParse(await c.req.json().catch(() => ({})))
    if (!p.success) throw new HttpError(400, 'Bad request')
    const s = rec(c.req.param('id'))
    if (p.data.port === ctx.cfg.port || !(await stopServer(s.id, p.data.pid, p.data.port))) throw new HttpError(409, 'That server is no longer one of this session\'s.')
    void ctx.audit.log('code_server_stop', s.agentId, { session: s.id, port: p.data.port, by: 'owner' })
    return c.json({ ok: true })
  })

  /** Previous and related sessions: the one it came from (started by, continued from, forked from), the ones that came from it, and the native session it was imported from (not openable). */
  app.get(`${B}/lineage`, (c) => {
    const no = denyNonOwner(c); if (no) return no
    const s = rec(c.req.param('id'))
    const all = sessions(ctx).list()
    const byId = new Map(all.map((x) => [x.id, x]))
    const seen = new Set<string>([s.id])
    const items: CodeLineageItem[] = []
    const add = (id: string | undefined, relation: string, title?: string) => {
      if (!id || seen.has(id)) return
      seen.add(id)
      const x = byId.get(id)
      items.push({ id, agentId: x?.agentId, title: x?.title ?? title ?? 'Coding session', relation, state: x?.state, ...(relation === 'Side chat' ? { engine: x?.engine ?? 'claude-code', phase: x?.phase, live: !!x?.live, ...(x?.mergedBackAt ? { mergedBack: true } : {}) } : {}), ...(relation === 'Delegated by' || relation === 'Helper' ? { engine: x?.engine ?? 'claude-code', ...(relation === 'Helper' ? { phase: x?.phase, live: !!x?.live, ...(x ? { createdAt: x.createdAt } : {}) } : {}) } : {}) })
    }
    add(s.parent?.sessionId, 'Started by')
    add(s.delegatedBy, 'Delegated by', 'Coding session')
    add(s.continuedFrom?.sessionId, 'Continued from', s.continuedFrom?.title)
    add(s.forkedFrom?.sessionId, 'Forked from', s.forkedFrom?.title)
    add(s.sideOf?.sessionId, 'Side chat of', s.sideOf?.title)
    add(s.continuedOn?.sessionId, 'Continued on', s.continuedOn?.title)
    if (s.importedFrom) items.push({ title: `Imported from ${s.importedFrom.engine}`, relation: 'Imported' })
    for (const x of all) if (x.parent?.sessionId === s.id) add(x.id, 'Started')
    for (const x of all) if (x.sideOf?.sessionId === s.id) add(x.id, 'Side chat')
    for (const x of all) if (x.delegatedBy === s.id && !x.discardedAt) add(x.id, 'Helper')
    for (const x of all) if (x.forkedFrom?.sessionId === s.id || x.continuedFrom?.sessionId === s.id) add(x.id, x.forkedFrom?.sessionId === s.id ? 'Forked' : 'Continued')
    return c.json({ items } satisfies CodeLineageRes)
  })
}

/**
 * Details for a session on another computer: its folder is not on this disk, so `fs` and a local `git` saw it as gone and the panel stayed empty. One shell round trip on that computer
 * (its daemon's own permission check applies) reads the branch and the change totals vs the base. No editors: "Open in" launches apps on this Mac. An offline or refusing computer keeps the folder, just no version-control rows.
 */
export async function remoteDetails(ctx: Ctx, s: Rec, b: { ref?: string; label?: string }): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = { machine: machineLabel(ctx, s.machineId), cwd: s.cwd, editors: [], live: s.live && s.state !== 'idle', forge: s.ship?.forge ?? repoOf(ctx, s.repoId)?.forge, folderGone: false, remote: true }
  const mb = b.ref ? `$(git merge-base ${shq(b.ref)} HEAD -- 2>/dev/null || echo HEAD)` : 'HEAD'
  const script = `[ -d ${shq(s.cwd)} ] || { echo GONE; exit 0; }; cd ${shq(s.cwd)} && git rev-parse --abbrev-ref HEAD || exit 0; echo @@; from=${mb}; echo "$from"; echo @@; git diff --numstat -z -M "$from" -- ; echo @@; git ls-files --others --exclude-standard -z | head -c 200000 | xargs -0 -n 100 wc -l 2>/dev/null | grep -v ' total$' | head -100; echo @@; git rev-list --left-right --count "origin/$(git rev-parse --abbrev-ref HEAD)...HEAD" -- 2>/dev/null || true`
  let r: { stdout: string; exitCode: number | null }
  try { r = await remoteExec(ctx, s.machineId!, script) } catch (e) { return { ...out, unreachable: errMsg(e).slice(0, 200) } }
  if (r.stdout.trim() === 'GONE') return { ...out, folderGone: true }
  const [branch = '', from = '', numstat = '', untracked = '', counts = ''] = r.stdout.split('@@\n')
  if (!branch.trim()) return out // not a git folder
  out.branch = branch.trim()
  const [behind, ahead] = counts.trim().split(/\s+/).map(Number)
  if (Number.isFinite(behind) && Number.isFinite(ahead)) Object.assign(out, { behind, ahead })
  const lines = untracked.split('\n').map((l) => Number(/^\s*(\d+)\s/.exec(l)?.[1])).filter((n) => Number.isFinite(n))
  out.changes = { ...changeTotals(numstat.replace(/\n$/, ''), lines), base: b.ref && from.trim() !== 'HEAD' ? b.label : null }
  return out
}
