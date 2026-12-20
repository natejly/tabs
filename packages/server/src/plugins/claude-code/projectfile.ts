import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { errMsg } from '../../util.js'
import { loginShell, ownerEnv } from './shell.js'

/**
 * Project actions: named shell commands from a checked-in `.tabs/project.json` (T3's t3.json). Run on demand, when a task worktree is made (`runOnWorktreeCreate`) and when it settles (`runOnSettle`).
 * Not a terminal: the output lands in the session as a note, so it works headless and outside Dev mode. The file is always read from the owner's checkout (repo.path), never from the task worktree, which the agent writes to.
 * Automatic runs need the per-repo `projectScripts` switch (default off) and an owner-started, untainted session; a manual run is an owner click that names the exact command.
 */
export const PROJECT_FILE = '.tabs/project.json'
export const ACTION_TIMEOUT_MS = 10 * 60_000
const MAX_FILE = 64 * 1024
const OUT_CAP = 8 * 1024

const Action = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,39}$/i),
  name: z.string().min(1).max(80),
  command: z.string().min(1).max(2000),
  runOnWorktreeCreate: z.boolean().optional(),
  runOnSettle: z.boolean().optional(),
  /** Opens or links the preview when the command prints a localhost port. */
  autoOpenPreview: z.boolean().optional(),
})
export type ProjectAction = z.infer<typeof Action>
/** Pin of an automatic action's exact command (same digest as wtlayout's hashOf). */
export const commandHash = (command: string): string => createHash('sha256').update(command).digest('hex')
export const isAutomatic = (a: ProjectAction): boolean => !!(a.runOnWorktreeCreate || a.runOnSettle)
const File = z.object({ actions: z.array(Action).max(30) })

/** The actions of a project file's text. Invalid entries are dropped one by one so one typo does not hide the rest; duplicate ids keep the first. */
export function parseProjectFile(text: string): ProjectAction[] {
  let raw: unknown
  try { raw = JSON.parse(text) } catch { return [] }
  const list = (raw as { actions?: unknown } | null)?.actions
  if (!Array.isArray(list)) return []
  const seen = new Set<string>()
  const out: ProjectAction[] = []
  for (const x of list.slice(0, 30)) {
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

export function readProjectFile(repoPath: string): ProjectAction[] { return parseProjectFile(projectFileText(repoPath)) }

/** T3's `worktreeLayout`: shell commands that build (`create`) and tear down (`remove`) a session's workspace. Run only after the owner approved the exact strings (wtlayout.ts). */
export interface WorktreeLayout { create?: string; remove?: string }
const Layout = z.object({ create: z.string().trim().min(1).max(2000).optional(), remove: z.string().trim().min(1).max(2000).optional() })
export function parseLayout(text: string): WorktreeLayout {
  try {
    const p = Layout.safeParse((JSON.parse(text) as { worktreeLayout?: unknown } | null)?.worktreeLayout)
    return p.success ? { ...(p.data.create ? { create: p.data.create } : {}), ...(p.data.remove ? { remove: p.data.remove } : {}) } : {}
  } catch { return {} }
}
export const readWorktreeLayout = (repoPath: string): WorktreeLayout => parseLayout(projectFileText(repoPath))

/** T3's `ignoreRepositories`: relative folders of the project that are not part of a multi-repository project (multirepo.ts). */
export function parseIgnoreRepositories(text: string): string[] {
  try {
    const l = (JSON.parse(text) as { ignoreRepositories?: unknown } | null)?.ignoreRepositories
    return Array.isArray(l) ? l.filter((x): x is string => typeof x === 'string' && x.length > 0 && x.length < 300).map((x) => x.replace(/^\.\//, '').replace(/\/+$/, '')).slice(0, 200) : []
  } catch { return [] }
}
export const readIgnoreRepositories = (repoPath: string): string[] => parseIgnoreRepositories(projectFileText(repoPath))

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

export function runCommand(a: ProjectAction, cwd: string, vars: Record<string, string>, timeoutMs = ACTION_TIMEOUT_MS, hooks: RunHooks = {}): Promise<ActionResult> {
  return new Promise((resolve) => {
    let out = ''
    let timedOut = false
    let seen = false
    const done = (r: ActionResult) => { clearTimeout(t); resolve(r) }
    let p: ReturnType<typeof spawn>
    try { p = spawn(loginShell(), ['-c', a.command], { cwd, env: { ...ownerEnv(true), ...vars }, stdio: ['ignore', 'pipe', 'pipe'] }) } catch (e) { return resolve({ ok: false, code: null, output: errMsg(e) }) }
    let t = setTimeout(() => { timedOut = true; p.kill('SIGKILL') }, timeoutMs)
    hooks.onSpawn?.(() => p.kill('SIGTERM'))
    const add = (d: Buffer) => {
      out = (out + d.toString()).slice(-OUT_CAP)
      const u = !seen && a.autoOpenPreview ? detectPreviewUrl(out) : undefined
      if (u) { seen = true; clearTimeout(t); t = setTimeout(() => {}, 0); hooks.onPreview?.(u) }
    }
    p.stdout?.on('data', add)
    p.stderr?.on('data', add)
    p.on('error', (e) => done({ ok: false, code: null, output: errMsg(e) }))
    p.on('close', (code) => done({ ok: code === 0 && !timedOut, code, output: out.trim(), ...(timedOut ? { timedOut: true } : {}), ...(a.autoOpenPreview ? { previewUrl: detectPreviewUrl(out) } : {}) }))
  })
}

