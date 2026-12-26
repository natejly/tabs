import fs from 'node:fs'
import path from 'node:path'
import { NATIVE_ENGINES, type NativeEngine, type NativeListing, type NativeSession, type NativeTranscript } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { HttpError, uid } from '../../util.js'
import { engineFor } from './engines.js'
import { worktrees } from './git.js'
import { findTranscript, listAllClaude, listNative, readNative, validId } from './nativesessions.js'
import { externalClaudes } from './procs.js'
import { shellPids } from './shell.js'
import { env as watchEnv } from './watch.js'
import { matchRepo } from './repos.js'
import { config, env as clock, addEvent, sessions, type Rec } from './store.js'
import { resolveShip } from './ship.js'
import { save } from './runner.js'

const real = (p: string): string => { try { return fs.realpathSync(p) } catch { return p } }
const engineOk = (ctx: Ctx, e: NativeEngine): boolean => {
  if (e === 'claude-code') return true
  try { engineFor({ engine: 'codex' })?.admit(ctx); return !!engineFor({ engine: 'codex' }) } catch { return false }
}
export const isNativeEngine = (v: unknown): v is NativeEngine => NATIVE_ENGINES.includes(v as NativeEngine)

/** A native session another Boathouse record already continues (by the id it was adopted from, or the id its first resume forked to), keyed `engine:id` in lower case (a disk may spell an id in any case). */
const adoptedMap = (ctx: Ctx): Map<string, string> => {
  const m = new Map<string, string>()
  for (const s of sessions(ctx).list()) {
    if (s.discardedAt) continue
    const e = s.engine ?? 'claude-code'
    if (s.importedFrom) m.set(`${s.importedFrom.engine}:${s.importedFrom.id.toLowerCase()}`, s.id)
    if (s.sdkSessionId) m.set(`${e}:${s.sdkSessionId.toLowerCase()}`, s.id)
  }
  return m
}
const RECENT_MS = 120_000

/** The owner's own CLI sessions for an approved repo (its folder and its worktrees), each marked when a Boathouse session already resumes it, or when it was written to in the last two minutes. */
export async function listFor(ctx: Ctx, repoQuery: string, limit?: number): Promise<NativeListing> {
  const repo = matchRepo(ctx, repoQuery)
  if (!repo) throw new HttpError(404, 'No such approved repo. Approve the folder first.')
  const wts = await worktrees(repo.path).then((w) => w.map((x) => x.path)).catch(() => [])
  const have = adoptedMap(ctx)
  const now = clock.now()
  const list = (await listNative(repo.path, wts, limit)).map((s): NativeSession => ({ ...s, ...(now - s.updatedAt < RECENT_MS ? { recent: true as const } : {}), ...(have.has(`${s.engine}:${s.id.toLowerCase()}`) ? { adopted: have.get(`${s.engine}:${s.id.toLowerCase()}`) } : {}) }))
  return { repo: { id: repo.id, label: repo.label, path: repo.path }, sessions: list, engines: { 'claude-code': true, codex: engineOk(ctx, 'codex') } }
}

const TERMINAL_MS = 10 * 60_000
export interface TerminalRow { engine: NativeEngine; id: string; cwd: string; branch?: string; updatedAt: number; /** A `claude` process is running it now. */ running: boolean; /** The approved repo it is in; none = an unapproved folder (handing it over asks the owner to approve it). */ repo?: { id: string; label: string }; title: string }

/** CLI sessions outside Boathouse that are not imported: running `claude` processes (any folder, however idle) and approved-repo transcripts written to in the last minutes. */
export async function terminalSessions(ctx: Ctx, skipRoots: number[] = shellPids(ctx)): Promise<TerminalRow[]> {
  const have = adoptedMap(ctx), now = clock.now(), rows = new Map<string, TerminalRow>()
  const add = async (s: NativeSession, running: boolean): Promise<void> => {
    const k = `${s.engine}:${s.id.toLowerCase()}`
    if (have.has(k)) return
    const prev = rows.get(k)
    if (prev) { prev.running ||= running; return }
    const r = await repoOfCwd(ctx, s.cwd)
    rows.set(k, { engine: s.engine, id: s.id, cwd: s.cwd, ...(s.branch ? { branch: s.branch } : {}), updatedAt: s.updatedAt, running, ...(r?.repo ? { repo: { id: r.repo.id, label: r.repo.label } } : {}), title: s.title })
  }
  for (const repo of config(ctx).repos) {
    const wts = await worktrees(repo.path).then((w) => w.map((x) => x.path)).catch(() => [])
    for (const s of await listNative(repo.path, wts).catch(() => [])) if (now - s.updatedAt < TERMINAL_MS) await add(s, false)
  }
  const used = new Set<string>()
  const procs = externalClaudes([...skipRoots, ...sessions(ctx).list().flatMap((s) => (s.pid ? [s.pid] : []))])
  for (const p of procs) {
    const here = (await listNative(p.cwd, []).catch(() => [])).filter((s) => s.engine === 'claude-code')
    // The command line names its session only after --resume; otherwise the folder's newest transcript not claimed by another process here.
    const hit = (p.sessionId && here.find((s) => s.id.toLowerCase() === p.sessionId!.toLowerCase())) || here.find((s) => !used.has(s.id))
    if (hit) { used.add(hit.id); await add(hit, true) }
  }
  return [...rows.values()].sort((a, b) => b.updatedAt - a.updatedAt)
}

/** Every Claude Code session on this computer, in any folder: the owner resumes any of them (an unapproved folder is approved by that click). `adopted` is the Boathouse session already continuing it. */
export async function allSessions(ctx: Ctx): Promise<(TerminalRow & { adopted?: string; messages: number })[]> {
  const have = adoptedMap(ctx)
  const out: (TerminalRow & { adopted?: string; messages: number })[] = []
  for (const s of await listAllClaude()) {
    const r = await repoOfCwd(ctx, s.cwd)
    const a = have.get(`${s.engine}:${s.id.toLowerCase()}`)
    out.push({ engine: s.engine, id: s.id, cwd: s.cwd, ...(s.branch ? { branch: s.branch } : {}), updatedAt: s.updatedAt, running: false, ...(r?.repo ? { repo: { id: r.repo.id, label: r.repo.label } } : {}), title: s.title, messages: s.messages, ...(a ? { adopted: a } : {}) })
  }
  return out
}

/** Ids of CLI sessions a process is running right now (a warning when one is adopted). */
const runningIds = async (ctx: Ctx): Promise<Set<string>> => new Set((await terminalSessions(ctx)).filter((r) => r.running).map((r) => r.id.toLowerCase()))

/** One code_status paragraph. No titles: they are transcript text (untrusted). Empty when none. */
export async function terminalNote(ctx: Ctx): Promise<string> {
  const rows = await terminalSessions(ctx), now = clock.now()
  const line = (r: TerminalRow): string => `${r.engine}:${r.id} (${r.repo?.label ?? r.cwd}${r.branch ? `, ${r.branch}` : ''}, ${r.running ? 'running now' : `${Math.max(1, Math.round((now - r.updatedAt) / 60_000))} min ago`})`
  return rows.length ? `\n${rows.length} terminal session${rows.length > 1 ? 's' : ''} on this computer, not imported, so you cannot read or type into ${rows.length > 1 ? 'them' : 'it'}: ${rows.slice(0, 5).map(line).join('; ')}. Only the owner can hand one to you (Coding, Import, Hand to Bot); you then continue a copy and the terminal never sees your messages.` : ''
}

/** The approved repo a session folder belongs to: the repo, a subfolder, or one of its worktrees. */
async function repoOfCwd(ctx: Ctx, cwd: string): Promise<{ repo: ReturnType<typeof matchRepo>; hit?: { path: string; branch?: string } } | undefined> {
  const c = real(cwd)
  for (const repo of config(ctx).repos) {
    const base = real(repo.path)
    if (c === base || c.startsWith(base + path.sep)) return { repo }
    const hit = (await worktrees(repo.path).catch(() => [])).find((w) => real(w.path) === c)
    if (hit) return { repo, hit }
  }
  return undefined
}

/** A transcript preview: only for a session that ran in an approved repo (or one of its worktrees). Another project's history is not shown, even to the owner's own panel. */
export async function previewFor(ctx: Ctx, engine: NativeEngine, id: string): Promise<NativeTranscript> {
  if (!findTranscript(engine, id)) throw new HttpError(404, 'That session is not in the CLI\'s transcript folder.')
  const t = await readNative(engine, id)
  if (!t) throw new HttpError(404, 'That transcript could not be read.')
  if (!(await repoOfCwd(ctx, t.session.cwd))) throw new HttpError(404, 'That session did not run in an approved repo.')
  return t
}

/** Seeded into the new session's log so its tab and the search show the history; the CLI keeps the real one. */
const SEED = 60

const inflight = new Map<string, Promise<{ session: Rec; already: boolean; warning?: string }>>()

/**
 * Adopt: a Boathouse session record that continues a native session, in its worktree or the repo. Nothing runs here: the first message (or Resume) does, and that first
 * resume FORKS the native session (a new id), so the owner's original history is never appended to and a terminal still running it is never raced.
 * Owner paths only (the route and the card's action); the caller names the Bot the session belongs to. The owner alone has it (`bots: []`): no Bot can message it until the owner hands it to one.
 * Imported text is untrusted: the record is tainted (its shell commands always ask, Skip permissions or not), the history is stored as data with a sender the server sets
 * (`imported`, never the owner's), and the record is not stamped as started by the user.
 */
export interface AdoptOpts { engine: NativeEngine; id: string; repo: string; agentId: string; /** A batch import: seed this many messages (the first prompt and the latest ones) and skip the running-in-a-terminal probe, whose warning nobody sees. */ keep?: number }

export function adopt(ctx: Ctx, o: AdoptOpts): Promise<{ session: Rec; already: boolean; warning?: string }> {
  const key = `${o.engine}:${String(o.id).toLowerCase()}`
  const run = inflight.get(key)
  if (run) return run.then((r) => ({ ...r, already: true })) // a double click or a second window: one record
  const p = adoptNow(ctx, o).finally(() => inflight.delete(key))
  inflight.set(key, p)
  return p
}

async function adoptNow(ctx: Ctx, o: AdoptOpts): Promise<{ session: Rec; already: boolean; warning?: string }> {
  if (!isNativeEngine(o.engine) || !validId(o.id)) throw new HttpError(400, 'Not a session id')
  const repo = matchRepo(ctx, o.repo)
  if (!repo) throw new HttpError(404, 'No such approved repo. Approve the folder first.')
  const bot = ctx.agents.get(o.agentId)
  if (!bot) throw new HttpError(404, 'No such Bot')
  if (o.engine === 'codex') { const e = engineFor({ engine: 'codex' }); if (!e) throw new HttpError(409, 'The Codex engine is not available.'); e.admit(ctx) }
  if (!findTranscript(o.engine, o.id)) throw new HttpError(404, 'That session is not in the CLI\'s transcript folder.')
  const t = await readNative(o.engine, o.id)
  if (!t) throw new HttpError(404, 'That transcript could not be read.')
  const id = t.session.id // the file's own spelling
  const key = `${o.engine}:${id.toLowerCase()}`
  const dup = (): Rec | undefined => { const d = adoptedMap(ctx).get(key); return d ? sessions(ctx).get(d) : undefined }
  const first0 = dup(); if (first0) return { session: first0, already: true }
  const wts = await worktrees(repo.path).catch(() => [])
  const cwd = real(t.session.cwd)
  const hit = wts.find((w) => real(w.path) === cwd)
  const within = cwd === real(repo.path) || cwd.startsWith(real(repo.path) + path.sep)
  if (!hit && !within) throw new HttpError(400, 'That session ran outside this repo.')
  const where = fs.existsSync(cwd) ? (hit?.path ?? cwd) : repo.path // a folder that has since gone: continue in the repo
  const live = !o.keep && o.engine === 'claude-code' && process.env.BOATHOUSE_FAKE_PROVIDER !== '1' ? await Promise.race([watchEnv.agents(ctx).catch(() => undefined), new Promise<undefined>((r) => setTimeout(r, 3000))]).then((m) => !!m?.has(id)).catch(() => false) : false
  const running = live || (!o.keep && (await runningIds(ctx).catch(() => new Set<string>())).has(id.toLowerCase()))
  const warning = running || clock.now() - t.session.updatedAt < RECENT_MS ? 'This session is running, or was active a moment ago, in a terminal. The Bot continues a copy (a fork): the original is not touched, your terminal will not see the Bot\'s messages and the Bot will not see what you type there.' : undefined
  const now = clock.now()
  const first = t.messages.find((m) => m.role === 'user')?.text ?? ''
  const ship = await resolveShip({ freshBranch: false, hasOrigin: false })
  const rec: Rec = {
    id: uid(), agentId: bot.id, repoId: repo.id, cwd: where, ...(hit?.branch || t.session.branch ? { branch: hit?.branch ?? t.session.branch } : {}), madeWt: '', title: t.session.title, prompt: first.slice(0, 2000) || 'Imported session',
    source: 'agent', origin: 'user', ...(o.engine !== 'claude-code' ? { engine: o.engine } : {}), sdkSessionId: id, forkOnResume: true, importedFrom: { engine: o.engine, id }, state: 'stopped', live: false, parent: { agentId: 'owner' }, files: [], costUsd: 0, turns: 0,
    tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: t.session.startedAt ?? now, endedAt: t.session.updatedAt, ship, tainted: true, taintSources: ['import'],
    bots: [], // owner only: no Bot takes part until the owner hands it to one (co-input)
  }
  const again = dup(); if (again) return { session: again, already: true } // re-checked right before the write: no await between this and put
  sessions(ctx).put(rec)
  addEvent(ctx, rec.id, { kind: 'note', text: `Imported from ${o.engine === 'codex' ? 'Codex' : 'Claude Code'} (${id}): ${t.session.messages}${t.session.approx ? '+' : ''} messages${t.hidden ? `, the last ${t.messages.length} shown here` : ''}. The first message continues it as a copy; your original session is not changed.` })
  let seed = t.messages.slice(-(o.keep ?? SEED))
  if (o.keep && t.opening && (t.hidden || t.truncated || t.messages.length > o.keep)) seed = [{ role: 'user', text: t.opening }, ...seed.slice(seed.length >= o.keep ? 1 : 0).filter((m, i) => i > 0 || m.text !== t.opening)]
  for (const m of seed) {
    if (m.role === 'user') addEvent(ctx, rec.id, { kind: 'note', text: m.text.slice(0, 4000), from: 'imported' })
    else addEvent(ctx, rec.id, { kind: 'text', text: m.text.slice(0, 4000) })
  }
  save(ctx, rec, true) // phase, inbox and the Bot's card
  return { session: sessions(ctx).get(rec.id) ?? rec, already: false, ...(warning ? { warning } : {}) }
}
