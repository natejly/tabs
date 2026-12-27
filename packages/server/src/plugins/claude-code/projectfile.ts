import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { errMsg } from '../../util.js'
import { loginShell, ownerEnv } from './shell.js'
import { readRootProjectFile } from './rootfile.js'
import { CODE_ACTION_ICONS } from '@boathouse/protocol'

/**
 * Project actions: named shell commands from a checked-in `.tabs/project.json` (or a `t3.json`). Run on demand, when a task worktree is made (`runOnWorktreeCreate`) and when it settles (`runOnSettle`).
 * Not a terminal: the output lands in the session as a note, so it works headless and outside Dev mode. The file is always read from the owner's checkout (repo.path), never from the task worktree, which the agent writes to.
 * Automatic runs need the per-repo `projectScripts` switch (default off) and an owner-started, untainted session; a manual run is an owner click that names the exact command.
 */
export const PROJECT_FILE = '.tabs/project.json'
export const ACTION_TIMEOUT_MS = 10 * 60_000
const MAX_FILE = 64 * 1024
const OUT_CAP = 8 * 1024

const isLocalUrl = (u: string): boolean => {
  try { const x = new URL(u); return /^https?:$/.test(x.protocol) && ['localhost', '127.0.0.1', '[::1]'].includes(x.hostname) } catch { return false }
}

export const Action = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,39}$/i),
  name: z.string().min(1).max(80),
  command: z.string().min(1).max(2000),
  runOnWorktreeCreate: z.boolean().optional(),
  runOnSettle: z.boolean().optional(),
  icon: z.enum(CODE_ACTION_ICONS).optional().catch(undefined),
  /** Opens or links the preview when the command prints a localhost port. */
  autoOpenPreview: z.boolean().optional(),
  /** `false` on a worktree-create action: the agent waits for it. */
  async: z.boolean().optional(),
  /** The page this action serves. Local addresses only: the file is repo content and the page opens in the owner's app. */
  previewUrl: z.string().max(300).refine(isLocalUrl).optional().catch(undefined),
  /** Ends this action's processes when the session settles. */
  stopOnSettle: z.boolean().optional(),
})
export type ProjectAction = z.infer<typeof Action>
/** Pin of an automatic action's exact command (same digest as wtlayout's hashOf). */
export const commandHash = (command: string): string => createHash('sha256').update(command).digest('hex')
export const isAutomatic = (a: ProjectAction): boolean => !!(a.runOnWorktreeCreate || a.runOnSettle)
const File = z.object({ actions: z.array(Action).max(50) })

/** The actions of a project file's text. Invalid entries are dropped one by one so one typo does not hide the rest; duplicate ids keep the first. */
export function parseProjectFile(text: string): ProjectAction[] {
  let raw: unknown
  try { raw = JSON.parse(text) } catch { return [] }
  const list = (raw as { actions?: unknown } | null)?.actions
  if (!Array.isArray(list)) return []
  const seen = new Set<string>()
  const out: ProjectAction[] = []
  for (const x of list.slice(0, 50)) {
    const p = Action.safeParse(x)
    if (p.success && !seen.has(p.data.id)) { seen.add(p.data.id); out.push(p.data) }
  }
  return File.parse({ actions: out }).actions
}

function projectFileText(repoPath: string): string {
  try {
    const f = path.join(repoPath, PROJECT_FILE)
    if (fs.lstatSync(f).isSymbolicLink() || fs.statSync(f).size > MAX_FILE) return ''
    return fs.readFileSync(f, 'utf8')
  } catch { return '' }
}

/** Ours wins whole: `t3.json` is read only where there is no `.tabs/project.json` at all. */
const hasOwnFile = (repoPath: string): boolean => !!fs.lstatSync(path.join(repoPath, PROJECT_FILE), { throwIfNoEntry: false })
export function readProjectFile(repoPath: string): ProjectAction[] {
  return parseProjectFile(hasOwnFile(repoPath) ? projectFileText(repoPath) : JSON.stringify({ actions: readRootProjectFile(repoPath).scripts }))
}

/** `own`: written by the owner in Settings, so it needs no approval of its own. */
export type RepoAction = ProjectAction & { own?: true }
/** Everything a project can run: the owner's own actions over the file's. */
export function actionsOf(repo: { path: string; actions?: ProjectAction[] }): RepoAction[] {
  const own = (repo.actions ?? []).map((a) => ({ ...a, own: true as const }))
  return [...own, ...readProjectFile(repo.path).filter((a) => !own.some((o) => o.id === a.id))]
}

/** `worktreeLayout`: shell commands that build (`create`) and tear down (`remove`) a session's workspace. Run only after the owner approved the exact strings (wtlayout.ts). */
export interface WorktreeLayout { create?: string; remove?: string }
const Layout = z.object({ create: z.string().trim().min(1).max(2000).optional(), remove: z.string().trim().min(1).max(2000).optional() })
export function parseLayout(text: string): WorktreeLayout {
  try {
    const p = Layout.safeParse((JSON.parse(text) as { worktreeLayout?: unknown } | null)?.worktreeLayout)
    return p.success ? { ...(p.data.create ? { create: p.data.create } : {}), ...(p.data.remove ? { remove: p.data.remove } : {}) } : {}
  } catch { return {} }
}
export const readWorktreeLayout = (repoPath: string): WorktreeLayout => parseLayout(projectFileText(repoPath))

/** `ignoreRepositories`: relative folders of the project that are not part of a multi-repository project (multirepo.ts). */
export function parseIgnoreRepositories(text: string): string[] {
  try {
    const l = (JSON.parse(text) as { ignoreRepositories?: unknown } | null)?.ignoreRepositories
    return Array.isArray(l) ? l.filter((x): x is string => typeof x === 'string' && x.length > 0 && x.length < 300).map((x) => x.replace(/^\.\//, '').replace(/\/+$/, '')).slice(0, 200) : []
  } catch { return [] }
}
export const readIgnoreRepositories = (repoPath: string): string[] => parseIgnoreRepositories(hasOwnFile(repoPath) ? projectFileText(repoPath) : JSON.stringify({ ignoreRepositories: readRootProjectFile(repoPath).ignoreRepositories }))

/** The first localhost URL a command printed (`http://localhost:5173`, `127.0.0.1:3000`, `[::1]:8080`), or undefined. */
export function detectPreviewUrl(out: string): string | undefined {
  const m = /(?:https?:\/\/)?(?:localhost|127\.0\.0\.1|\[::1\]):(\d{2,5})(\/[^\s'"]*)?/.exec(out)
  return m && +m[1]! > 0 && +m[1]! < 65536 ? `http://localhost:${m[1]}${m[2] ?? ''}` : undefined
}

export type Trigger = 'manual' | 'worktree-create' | 'settle'
export interface ActionResult { ok: boolean; code: number | null; output: string; previewUrl?: string; timedOut?: boolean; /** Still running (a dev server that printed its URL): the result is the early one. */ running?: boolean }
/** `onSpawn` hands back a way to stop it; `onPreview` fires once when an `autoOpenPreview` command prints a localhost URL. That command is a server: its timeout is cleared then, it runs until stopped. */
export interface RunHooks { onSpawn?(stop: () => void): void; onPreview?(url: string): void }

/** One run at a time per project: a second waits for the first (setup of two new worktrees must not race on a shared cache). */
const tails = new Map<string, Promise<unknown>>()
export function serial<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const next = (tails.get(key) ?? Promise.resolve()).catch(() => {}).then(fn)
  tails.set(key, next)
  void next.finally(() => { if (tails.get(key) === next) tails.delete(key) }).catch(() => {})
  return next
}

/** An action leads its own process group, so stopping it also ends what it started (a dev server under `pnpm`), and only that. */
const GROUPS = process.platform !== 'win32'
const running = new Set<number>()
function killTree(p: ReturnType<typeof spawn>, sig: NodeJS.Signals): void {
  if (GROUPS && p.pid && running.has(p.pid)) { try { process.kill(-p.pid, sig); return } catch { /* already gone */ } }
  p.kill(sig)
}
// detached children no longer get the server's own Ctrl-C
process.on('exit', () => { for (const pid of running) { try { process.kill(-pid, 'SIGTERM') } catch { /* gone */ } } })

/** A Stop this soon after the start is asked again if the shell is gone and something of it is not. Later on, what is still there is a server shutting down in its own time. */
const JUST_STARTED_MS = 5000
const STOP_AGAIN_MS = 1000

export function runCommand(a: ProjectAction, cwd: string, vars: Record<string, string>, timeoutMs = ACTION_TIMEOUT_MS, hooks: RunHooks = {}): Promise<ActionResult> {
  return new Promise((resolve) => {
    let out = ''
    let timedOut = false
    let seen = false
    let again: ReturnType<typeof setTimeout> | undefined
    const done = (r: ActionResult) => { clearTimeout(t); clearTimeout(again); resolve(r) }
    let p: ReturnType<typeof spawn>
    try { p = spawn(loginShell(), ['-c', a.command], { cwd, env: { ...ownerEnv(true), ...vars }, stdio: ['ignore', 'pipe', 'pipe'], detached: GROUPS }) } catch (e) { return resolve({ ok: false, code: null, output: errMsg(e) }) }
    const pid = p.pid
    const born = Date.now()
    if (pid) running.add(pid)
    const kill = (sig: NodeJS.Signals) => killTree(p, sig)
    let t = setTimeout(() => { timedOut = true; kill('SIGKILL') }, timeoutMs)
    hooks.onSpawn?.(() => {
      kill('SIGTERM')
      if (Date.now() - born > JUST_STARTED_MS) return
      clearTimeout(again) // a child the shell was starting at that very moment can miss the signal, and lives on without its shell
      again = setTimeout(() => { if (p.exitCode !== null || p.signalCode !== null) kill('SIGTERM') }, STOP_AGAIN_MS)
    })
    const serve = (u: string) => { seen = true; clearTimeout(t); t = setTimeout(() => {}, 0); hooks.onPreview?.(u) }
    const add = (d: Buffer) => {
      out = (out + d.toString()).slice(-OUT_CAP)
      const u = !seen && a.autoOpenPreview ? detectPreviewUrl(out) : undefined
      if (u) serve(a.previewUrl ?? u)
    }
    p.stdout?.on('data', add)
    p.stderr?.on('data', add)
    if (a.autoOpenPreview && a.previewUrl) serve(a.previewUrl) // a named page needs no printed address
    p.on('error', (e) => done({ ok: false, code: null, output: errMsg(e) }))
    p.on('close', (code) => { if (pid) running.delete(pid); const url = a.previewUrl ?? (a.autoOpenPreview ? detectPreviewUrl(out) : undefined); done({ ok: code === 0 && !timedOut, code, output: out.trim(), ...(timedOut ? { timedOut: true } : {}), ...(url ? { previewUrl: url } : {}) }) })
  })
}

