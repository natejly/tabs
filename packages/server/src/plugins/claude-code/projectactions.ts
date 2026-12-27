import { SETTINGS_PATHS } from '@boathouse/protocol'
import fs from 'node:fs'
import type { Ctx } from '../../ctx.js'
import { note } from './runner.js'
import { originOf, repoOf, sessions, type Rec } from './store.js'
import { portEnv } from './portblock.js'
import { actionsOf, commandHash, runCommand, serial, type ActionResult, type ProjectAction, type RepoAction, type Trigger } from './projectfile.js'

/** Servers an action started (`autoOpenPreview` printed a URL): `session:action` to how to stop it and where it listens. The desktop reads this to open the in-app browser. */
const live = new Map<string, { stop: () => void; url: string }>()
export const liveActions = (sessionId: string): { id: string; previewUrl: string }[] =>
  [...live].filter(([k]) => k.startsWith(`${sessionId}:`)).map(([k, v]) => ({ id: k.slice(sessionId.length + 1), previewUrl: v.url }))
/** Every action still running, server or not: only what Tabs itself spawned for the session can be stopped. */
const running = new Map<string, { stop: () => void; onSettle: boolean }>()
export function stopAction(sessionId: string, actionId: string): boolean { const l = running.get(`${sessionId}:${actionId}`) ?? live.get(`${sessionId}:${actionId}`); l?.stop(); return !!l }
export function stopActions(sessionId: string, only?: 'onSettle'): void {
  for (const [k, v] of running) if (k.startsWith(`${sessionId}:`) && (!only || v.onSettle)) v.stop()
}

const settles = new Map<string, Promise<void>>()
/** Waits for a session's settle scripts, so its worktree is not removed under them. */
export const settling = (sessionId: string): Promise<void> => settles.get(sessionId) ?? Promise.resolve()
/** A session was settled: its `stopOnSettle` actions end, then `runOnSettle` runs in its own worktree (never the project folder, nor one a running session is in), one session at a time across the app. */
export function onSettle(ctx: Ctx, s: Rec): void {
  stopActions(s.id, 'onSettle')
  const repo = repoOf(ctx, s.repoId)
  if (!repo || !s.madeWt || s.cwd !== s.madeWt || s.cwd === repo.path) return
  if (sessions(ctx).list().some((o) => o.id !== s.id && o.live && o.cwd === s.cwd)) return
  const run = serial('tabs:settle', () => runAutomatic(ctx, s, 'settle')).catch(() => {}).finally(() => { if (settles.get(s.id) === run) settles.delete(s.id) })
  settles.set(s.id, run)
}

/** Run one action for a session and say what happened in the session. Never throws. A dev-server action (`autoOpenPreview`) returns as soon as it prints its URL and keeps running until stopped; it does not hold the project's queue. */
export async function runProjectAction(ctx: Ctx, s: Rec, a: ProjectAction, trigger: Trigger, signal?: AbortSignal): Promise<ActionResult> {
  const repo = repoOf(ctx, s.repoId)
  const key = repo?.id ?? s.repoId
  const vars = { TABS_PROJECT_ROOT: repo?.path ?? s.cwd, TABS_WORKTREE_PATH: s.cwd, T3CODE_PROJECT_ROOT: repo?.path ?? s.cwd, T3CODE_WORKTREE_PATH: s.cwd, BOATHOUSE_CC_SESSION: s.id, TABS_BRANCH: s.branch ?? '', TABS_SESSION_ID: s.id, TABS_TRIGGER: trigger, ...portEnv(ctx, s) }
  const lk = `${s.id}:${a.id}`
  const prior = live.get(lk)
  if (prior) return { ok: true, code: null, output: '', previewUrl: prior.url, running: true }
  const say = (r: ActionResult, tail = true) => {
    const t = tail && r.output ? `\n${r.output.split('\n').slice(-12).join('\n')}` : ''
    note(ctx, s, `${trigger === 'worktree-create' ? 'Worktree setup \u00b7 ' : ''}${a.name}: ${r.running ? 'running' : r.ok ? 'done' : r.timedOut ? 'timed out' : `failed (exit ${r.code ?? 'none'})`}${r.previewUrl ? `. Preview: ${r.previewUrl}` : ''}${t}`)
  }
  let stop = () => {}
  let early: (r: ActionResult) => void = () => {}
  const first = new Promise<ActionResult>((res) => { early = res })
  const hooks = {
    onSpawn: (f: () => void) => { stop = f; running.set(lk, { stop: f, onSettle: !!a.stopOnSettle }); if (signal?.aborted) f(); else signal?.addEventListener('abort', f, { once: true }) },
    onPreview: (url: string) => { live.set(lk, { stop, url }); const r = { ok: true, code: null, output: '', previewUrl: url, running: true }; say(r, false); early(r) },
  }
  const run = (a.autoOpenPreview ? runCommand(a, s.cwd, vars, undefined, hooks) : serial(key, () => runCommand(a, s.cwd, vars))).then((r) => { live.delete(lk); running.delete(lk); say(r); return r })
  return a.autoOpenPreview ? Promise.race([first, run]) : run
}

/** sec-7-07: which on-create commands will run by themselves (their exact command is pinned) and which wait for the owner's approval. Pure; runAutomatic applies the same test. */
type Scripted = { path: string; actions?: ProjectAction[]; projectScripts?: boolean; projectScriptHashes?: string[] }
/** The actions that may run by themselves: the owner's own, and the file's while the repo's switch is on. `ok` is false for a file command the owner has not approved. */
function automatic(repo: Scripted, trigger: 'worktree-create' | 'settle'): { a: RepoAction; ok: boolean }[] {
  const pinned = new Set(repo.projectScriptHashes ?? [])
  return actionsOf(repo).filter((a) => (trigger === 'worktree-create' ? a.runOnWorktreeCreate : a.runOnSettle) && (a.own || repo.projectScripts !== false)).map((a) => ({ a, ok: !!a.own || pinned.has(commandHash(a.command)) }))
}
export function setupPlan(repo: Scripted): { run: string[]; waiting: string[] } {
  const all = automatic(repo, 'worktree-create')
  return { run: all.filter((x) => x.ok).map((x) => x.a.name), waiting: all.filter((x) => !x.ok).map((x) => x.a.name) }
}

/** The approved setup actions the agent waits for (`async: false`), by name. */
export function blockingSetup(repo: Scripted): string[] {
  return automatic(repo, 'worktree-create').filter((x) => x.ok && x.a.async === false).map((x) => x.a.name)
}

/** The automatic runs (`runOnWorktreeCreate` / `runOnSettle`), skipped unless the repo switched project scripts on and the owner started an untainted session. */
export async function runAutomatic(ctx: Ctx, s: Rec, trigger: 'worktree-create' | 'settle', o: { /** `blocking`: the ones the agent waits for (`async: false`); `background`: the rest. */ only?: 'blocking' | 'background'; signal?: AbortSignal } = {}): Promise<void> {
  const repo = repoOf(ctx, s.repoId)
  if (!repo || originOf(s) !== 'user' || s.tainted || s.remote || !fs.existsSync(s.cwd)) return
  const changed: string[] = []
  for (const { a, ok } of automatic({ ...repo, projectScripts: !!repo.projectScripts }, trigger)) {
    if (o.only && (a.async === false) !== (o.only === 'blocking')) continue
    if (o.signal?.aborted) return
    // sec-7-07: the file is repo content, so only the exact command the owner approved runs by itself.
    if (!ok) { changed.push(a.name); continue }
    await runProjectAction(ctx, s, a, trigger, o.signal)
  }
  if (changed.length) note(ctx, s, `The project's automatic command changed (${changed.join(', ')}); approve it in ${SETTINGS_PATHS.projects}.`)
}
