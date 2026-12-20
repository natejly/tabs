import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Ctx } from '../../ctx.js'
import { HttpError, errMsg } from '../../util.js'
import { env as gitEnv, noExec } from './git.js'
import { env as ghEnv, ghProblem } from './gh.js'
import { startClone } from './clonejobs.js'
import { addRepo, isRepo } from './repos.js'
import { config, repoOf, saveConfig } from './store.js'
import { PROJECT_COLORS } from '@boathouse/protocol'
import { childEnv } from './term.js'

/** Add a project (docs/t3-parity.md P25): clone from a URL, create a new folder with a first commit, initialise git in a plain folder, publish to GitHub. Owner-only routes call these; each one ends in the same approved-folder record as "Choose a folder". */
export const DEFAULT_PROJECTS_ROOT = (): string => path.join(os.homedir(), 'boathouse-projects')
const IDENT = ['-c', 'user.name=Tabs', '-c', 'user.email=tabs@localhost'] // only a fallback: a configured identity still wins through the env below

/** `owner/repo` is GitHub shorthand; https://, ssh:// and git@host:path URLs are cloned as given. Anything else (a local path, `ext::`, a leading dash) is refused. */
export function cloneUrl(raw: string): string {
  const v = raw.trim()
  if (/^\w[\w.-]*\/\w[\w.-]*$/.test(v)) return `https://github.com/${v.replace(/\.git$/, '')}.git`
  if (/^(https:\/\/|ssh:\/\/)[\w.@:~+-]+(\/[\w.@:~+%-]+)+\/?$/.test(v) || /^git@[\w.-]+:[\w.@~+/-]+$/.test(v)) return v
  throw new HttpError(400, 'Use an https:// or ssh URL, git@host:owner/repo, or owner/repo for GitHub.')
}
/** The folder name a clone URL or a project name gives. */
export const folderName = (v: string): string => v.trim().replace(/\/+$/, '').replace(/\.git$/, '').split(/[/:]/).pop()!.replace(/[^\w.-]+/g, '-').replace(/^[-.]+|-+$/g, '').slice(0, 64)

const run = async (cwd: string, args: string[], timeout = 60_000): Promise<string> => {
  const e = { ...childEnv(), GIT_TERMINAL_PROMPT: '0' } as NodeJS.ProcessEnv
  return String((await gitEnv.execFile('git', [...noExec(), ...args], { cwd, timeout, maxBuffer: 4 * 1024 * 1024, env: e })).stdout)
}
const fail = (what: string, e: unknown): never => { throw new HttpError(400, `${what}: ${errMsg(e)}`.slice(0, 300)) }

function parentDir(ctx: Ctx, parent: string | undefined, safeDir: (p: string) => string | undefined): string {
  const root = parent ?? DEFAULT_PROJECTS_ROOT()
  if (parent) { const m = safeDir(parent); if (m) throw new HttpError(400, `parent: ${m}`) } else fs.mkdirSync(root, { recursive: true })
  return fs.realpathSync(root)
}
function freeDir(root: string, name: string): string {
  if (!name) throw new HttpError(400, 'Give the project a name.')
  for (let n = 1; n < 100; n++) { const d = path.join(root, n === 1 ? name : `${name}-${n}`); if (!fs.existsSync(d)) return d }
  throw new HttpError(409, 'That folder name is taken.')
}
const firstCommit = async (dir: string, readme?: string): Promise<void> => {
  await run(dir, ['init', '-q']); await run(dir, ['symbolic-ref', 'HEAD', 'refs/heads/main'])
  if (readme) { fs.writeFileSync(path.join(dir, 'README.md'), `# ${readme}\n`); await run(dir, ['add', '--', 'README.md']) }
  await run(dir, [...IDENT, '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', readme ? 'Initial commit' : 'Initial commit (Tabs)'])
}

/** Start a background clone; the caller polls /repos/clones. `name` is the folder under the projects root when host folders are off. */
export function beginClone(ctx: Ctx, url: string, parent: string | undefined, safeDir: (p: string) => string | undefined) {
  const u = cloneUrl(url)
  return startClone(ctx, u, parent, parentDir(ctx, parent, safeDir), folderName(u))
}
/** A clone the owner approved on a card (the Bot named a URL): waits for it, then answers like POST /repos. */
export async function cloneProject(ctx: Ctx, url: string, parent: string | undefined, safeDir: (p: string) => string | undefined) {
  const r = await beginClone(ctx, url, parent, safeDir).done
  if (r.phase !== 'done') throw new HttpError(400, r.error ?? 'Clone cancelled')
  return { cfg: config(ctx), repo: config(ctx).repos.find((x) => x.id === r.repoId)! }
}

/** A new git folder with README and first commit on main, a colour and icon from its name, and optionally a GitHub repo (private or public) pushed from it. */
export async function createProject(ctx: Ctx, name: string, parent: string | undefined, safeDir: (p: string) => string | undefined, remote?: 'private' | 'public') {
  if (remote) { const bad = await ghProblem(); if (bad) throw new HttpError(409, `${bad}. Sign in with gh to create the repository.`) } // before any folder exists
  const dir = freeDir(parentDir(ctx, parent, safeDir), folderName(name))
  try { fs.mkdirSync(dir); await firstCommit(dir, path.basename(dir)) } catch (e) { fs.rmSync(dir, { recursive: true, force: true }); return fail('Could not create the project', e) }
  const added = await addRepo(ctx, dir, name.trim().slice(0, 80))
  const color = PROJECT_COLORS[[...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % PROJECT_COLORS.length]
  const cfg = config(ctx)
  saveConfig(ctx, { ...cfg, repos: cfg.repos.map((x) => (x.id === added.repo.id ? { ...x, color, icon: 'code' } : x)) })
  if (remote) await publishProject(ctx, added.repo.id, remote)
  return { cfg: config(ctx), repo: config(ctx).repos.find((x) => x.id === added.repo.id)! }
}

/** A plain folder becomes a git repo with one empty commit (never `add -A`: it may hold secrets), and its record switches to git. */
export async function initProject(ctx: Ctx, id: string) {
  const r = repoOf(ctx, id)
  if (!r || r.machineId || !fs.existsSync(r.path)) throw new HttpError(404, 'No such folder on this computer')
  if (isRepo(r.path)) throw new HttpError(409, 'That folder is already a git repository.')
  try { await firstCommit(r.path) } catch (e) { return fail('git init failed', e) }
  const cfg = config(ctx)
  saveConfig(ctx, { ...cfg, repos: cfg.repos.map((x) => { if (x.id !== id) return x; const { vcs: _v, ...rest } = x; return { ...rest, base: 'main' } }) })
  return config(ctx)
}

/** `gh repo create --source . --push` for a repo with no origin. Private unless the owner picks public. Needs a signed-in gh; the shape is allowlisted in gh.ts. */
export async function publishProject(ctx: Ctx, id: string, visibility: 'private' | 'public') {
  const r = repoOf(ctx, id)
  if (!r || r.machineId || !isRepo(r.path)) throw new HttpError(404, 'No such git folder on this computer')
  if ((await run(r.path, ['remote']).catch(() => '')).trim()) throw new HttpError(409, 'This repository already has a remote.')
  const bad = await ghProblem(); if (bad) throw new HttpError(409, `${bad}. Sign in with gh to publish.`)
  const name = folderName(r.path)
  try {
    const out = await ghEnv.execFile('gh', ['repo', 'create', name, `--${visibility}`, '--source', '.', '--remote', 'origin', '--push'], { cwd: r.path, timeout: 120_000, maxBuffer: 1024 * 1024, env: { ...process.env, GH_PROMPT_DISABLED: '1', NO_COLOR: '1' } })
    return { ok: true as const, output: String(out.stdout).trim().slice(0, 500) }
  } catch (e) { return fail('Publish failed', e) }
}

/** The signed-in gh account's repositories, for the clone picker (T3 "connected source-control provider"). Empty when gh is missing or signed out. */
export async function githubRepos(): Promise<{ name: string; description: string; private: boolean }[]> {
  if (await ghProblem()) return []
  try {
    const out = await ghEnv.execFile('gh', ['repo', 'list', '--limit', '100', '--json', 'nameWithOwner,description,isPrivate'], { timeout: 30_000, maxBuffer: 2 * 1024 * 1024, env: { ...process.env, GH_PROMPT_DISABLED: '1', NO_COLOR: '1' } })
    const rows = JSON.parse(String(out.stdout)) as { nameWithOwner?: unknown; description?: unknown; isPrivate?: unknown }[]
    return rows.filter((r) => typeof r.nameWithOwner === 'string' && /^[\w.-]+\/[\w.-]+$/.test(r.nameWithOwner)).map((r) => ({ name: r.nameWithOwner as string, description: typeof r.description === 'string' ? r.description.slice(0, 120) : '', private: r.isPrivate === true }))
  } catch { return [] }
}
