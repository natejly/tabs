import fs from 'node:fs'
import path from 'node:path'
import { NATIVE_ENGINES, type NativeEngine, type NativeListing, type NativeSession } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { HttpError, uid } from '../../util.js'
import { engineFor } from './engines.js'
import { worktrees } from './git.js'
import { findTranscript, listNative, readNative, validId } from './nativesessions.js'
import { matchRepo } from './repos.js'
import { env as clock, addEvent, sessions, type Rec } from './store.js'
import { resolveShip } from './ship.js'
import { save } from './runner.js'

const real = (p: string): string => { try { return fs.realpathSync(p) } catch { return p } }
const engineOk = (ctx: Ctx, e: NativeEngine): boolean => {
  if (e === 'claude-code') return true
  try { engineFor({ engine: 'codex' })?.admit(ctx); return !!engineFor({ engine: 'codex' }) } catch { return false }
}
export const isNativeEngine = (v: unknown): v is NativeEngine => NATIVE_ENGINES.includes(v as NativeEngine)

/** Boathouse sessions that already resume a native one, by `engine:id`. */
const adoptedMap = (ctx: Ctx): Map<string, string> => new Map(sessions(ctx).list().filter((s) => s.sdkSessionId && !s.discardedAt).map((s) => [`${s.engine ?? 'claude-code'}:${s.sdkSessionId}`, s.id]))

/** The owner's own CLI sessions for an approved repo (its folder and its worktrees), each marked when a Boathouse session already resumes it. */
export async function listFor(ctx: Ctx, repoQuery: string): Promise<NativeListing> {
  const repo = matchRepo(ctx, repoQuery)
  if (!repo) throw new HttpError(404, 'No such approved repo. Approve the folder first.')
  const wts = await worktrees(repo.path).then((w) => w.map((x) => x.path)).catch(() => [])
  const have = adoptedMap(ctx)
  const list = (await listNative(repo.path, wts)).map((s): NativeSession => ({ ...s, ...(have.has(`${s.engine}:${s.id}`) ? { adopted: have.get(`${s.engine}:${s.id}`) } : {}) }))
  return { repo: { id: repo.id, label: repo.label, path: repo.path }, sessions: list, engines: { 'claude-code': true, codex: engineOk(ctx, 'codex') } }
}

/** Seeded into the new session's log so its tab and the search show the history; the CLI keeps the real one. */
const SEED = 60

/**
 * Adopt: a Boathouse session record that resumes the native session by its own id, in its worktree or the repo. Nothing runs here: the first message (or Resume) does.
 * Owner paths only (the route and the card's action); the caller names the Bot the session belongs to. Imported text is untrusted: the record is marked tainted, so its shell
 * commands always ask, and the history is stored as data (a `from` set here, never read from the transcript).
 */
export async function adopt(ctx: Ctx, o: { engine: NativeEngine; id: string; repo: string; agentId: string }): Promise<{ session: Rec; already: boolean }> {
  if (!isNativeEngine(o.engine) || !validId(o.id)) throw new HttpError(400, 'Not a session id')
  const repo = matchRepo(ctx, o.repo)
  if (!repo) throw new HttpError(404, 'No such approved repo. Approve the folder first.')
  const bot = ctx.agents.get(o.agentId)
  if (!bot) throw new HttpError(404, 'No such Bot')
  if (o.engine === 'codex') { const e = engineFor({ engine: 'codex' }); if (!e) throw new HttpError(409, 'The Codex engine is not available.'); e.admit(ctx) }
  const key = `${o.engine}:${o.id}`
  const dup = adoptedMap(ctx).get(key)
  if (dup) { const s = sessions(ctx).get(dup); if (s) return { session: s, already: true } }
  if (!findTranscript(o.engine, o.id)) throw new HttpError(404, 'That session is not in the CLI\'s transcript folder.')
  const t = await readNative(o.engine, o.id)
  if (!t) throw new HttpError(404, 'That transcript could not be read.')
  const wts = await worktrees(repo.path).catch(() => [])
  const cwd = real(t.session.cwd)
  const hit = wts.find((w) => real(w.path) === cwd)
  const within = cwd === real(repo.path) || cwd.startsWith(real(repo.path) + path.sep)
  if (!hit && !within) throw new HttpError(400, 'That session ran outside this repo.')
  const where = fs.existsSync(cwd) ? (hit?.path ?? cwd) : repo.path // a folder that has since gone: resume in the repo
  const now = clock.now()
  const first = t.messages.find((m) => m.role === 'user')?.text ?? ''
  const rec: Rec = {
    id: uid(), agentId: bot.id, repoId: repo.id, cwd: where, ...(hit?.branch || t.session.branch ? { branch: hit?.branch ?? t.session.branch } : {}), madeWt: '', title: t.session.title, prompt: first.slice(0, 2000) || 'Imported session',
    source: 'user', origin: 'user', ...(o.engine !== 'claude-code' ? { engine: o.engine } : {}), sdkSessionId: o.id, state: 'stopped', live: false, parent: { agentId: 'owner' }, files: [], costUsd: 0, turns: 0,
    tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: t.session.startedAt ?? now, endedAt: t.session.updatedAt, ship: await resolveShip({ freshBranch: false, hasOrigin: false }), tainted: true, taintSources: ['import'],
  }
  sessions(ctx).put(rec)
  addEvent(ctx, rec.id, { kind: 'note', text: `Imported from ${o.engine === 'codex' ? 'Codex' : 'Claude Code'} (${o.id}): ${t.session.messages} messages${t.hidden ? `, the last ${t.messages.length} shown here` : ''}. It resumes in its own CLI history.` })
  for (const m of t.messages.slice(-SEED)) {
    if (m.role === 'user') addEvent(ctx, rec.id, { kind: 'note', text: `Owner: ${m.text.slice(0, 4000)}`, from: 'owner' })
    else addEvent(ctx, rec.id, { kind: 'text', text: m.text.slice(0, 4000) })
  }
  save(ctx, rec, true) // phase, inbox and the Bot's card
  return { session: sessions(ctx).get(rec.id) ?? rec, already: false }
}
