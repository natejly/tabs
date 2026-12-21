import fs from 'node:fs'
import type { Ctx } from '../../ctx.js'
import { note } from './runner.js'
import { originOf, repoOf, type Rec } from './store.js'
import { commandHash, readProjectFile, runCommand, serial, type ActionResult, type ProjectAction, type Trigger } from './projectfile.js'

/** Servers an action started (`autoOpenPreview` printed a URL): `session:action` to how to stop it and where it listens. The desktop reads this to open the in-app browser. */
const live = new Map<string, { stop: () => void; url: string }>()
export const liveActions = (sessionId: string): { id: string; previewUrl: string }[] =>
  [...live].filter(([k]) => k.startsWith(`${sessionId}:`)).map(([k, v]) => ({ id: k.slice(sessionId.length + 1), previewUrl: v.url }))
export function stopAction(sessionId: string, actionId: string): boolean { const l = live.get(`${sessionId}:${actionId}`); l?.stop(); return !!l }
export function stopActions(sessionId: string): void { for (const x of liveActions(sessionId)) stopAction(sessionId, x.id) }

/** Run one action for a session and say what happened in the session. Never throws. A dev-server action (`autoOpenPreview`) returns as soon as it prints its URL and keeps running until stopped; it does not hold the project's queue. */
export async function runProjectAction(ctx: Ctx, s: Rec, a: ProjectAction, trigger: Trigger): Promise<ActionResult> {
  const repo = repoOf(ctx, s.repoId)
  const key = repo?.id ?? s.repoId
  const vars = { TABS_PROJECT_ROOT: repo?.path ?? s.cwd, TABS_WORKTREE_PATH: s.cwd, TABS_BRANCH: s.branch ?? '', TABS_SESSION_ID: s.id, TABS_TRIGGER: trigger }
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
    onSpawn: (f: () => void) => { stop = f },
    onPreview: (url: string) => { live.set(lk, { stop, url }); const r = { ok: true, code: null, output: '', previewUrl: url, running: true }; say(r, false); early(r) },
  }
  const run = (a.autoOpenPreview ? runCommand(a, s.cwd, vars, undefined, hooks) : serial(key, () => runCommand(a, s.cwd, vars))).then((r) => { live.delete(lk); say(r); return r })
  return a.autoOpenPreview ? Promise.race([first, run]) : run
}

/** sec-7-07: which on-create commands will run by themselves (their exact command is pinned) and which wait for the owner's approval. Pure; runAutomatic applies the same test. */
export function setupPlan(repo: { path: string; projectScriptHashes?: string[] }): { run: string[]; waiting: string[] } {
  const pinned = new Set(repo.projectScriptHashes ?? [])
  const autos = readProjectFile(repo.path).filter((a) => a.runOnWorktreeCreate)
  return { run: autos.filter((a) => pinned.has(commandHash(a.command))).map((a) => a.name), waiting: autos.filter((a) => !pinned.has(commandHash(a.command))).map((a) => a.name) }
}

/** The automatic runs (`runOnWorktreeCreate` / `runOnSettle`), skipped unless the repo switched project scripts on and the owner started an untainted session. */
export async function runAutomatic(ctx: Ctx, s: Rec, trigger: 'worktree-create' | 'settle'): Promise<void> {
  const repo = repoOf(ctx, s.repoId)
  if (!repo || !repo.projectScripts || originOf(s) !== 'user' || s.tainted || s.remote || !fs.existsSync(s.cwd)) return
  const pinned = new Set(repo.projectScriptHashes ?? [])
  const changed: string[] = []
  for (const a of readProjectFile(repo.path)) {
    if (!(trigger === 'worktree-create' ? a.runOnWorktreeCreate : a.runOnSettle)) continue
    // sec-7-07: the file is repo content, so only the exact command the owner approved runs by itself.
    if (!pinned.has(commandHash(a.command))) { changed.push(a.name); continue }
    await runProjectAction(ctx, s, a, trigger)
  }
  if (changed.length) note(ctx, s, `The project's automatic command changed (${changed.join(', ')}); approve it in Settings > Projects.`)
}
