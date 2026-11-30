import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { CODE_ENGINE_LABELS, CODE_LOCAL_MACHINE, type CodeConfig, type CodeRepo } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { HttpError, errMsg } from '../../util.js'
import { candidates } from './candidates.js'
import { git } from './git.js'
import { visibleTo } from './control.js'
import { isServerMachine, remoteExec, resolveMachine, shq } from './machines.js'
import { config, saveConfig, sessions } from './store.js'

export const isRepo = (p: string): boolean => path.isAbsolute(p) && fs.existsSync(path.join(p, '.git'))
const real = (p: string): string => { try { return fs.realpathSync(p) } catch { return p } }

/** The repo's computer; a record without one is the server's own. */
export const repoMachine = (r: { machineId?: string }): string => r.machineId ?? CODE_LOCAL_MACHINE
const sameMachine = (ctx: Ctx, a: string | undefined, b: string | undefined): boolean => (isServerMachine(ctx, a) && isServerMachine(ctx, b)) || a === b
/** A path compares by realpath only where the server can see it; on another computer it is the string the daemon reported. */
const samePath = (ctx: Ctx, machineId: string | undefined, a: string, b: string): boolean => (isServerMachine(ctx, machineId) ? real(a) === real(b) : a === b)

/** A configured repo by id or label (any case) or by its absolute path (on `machineId`, default the server's own). */
export function matchRepo(ctx: Ctx, v: string | undefined, machineId?: string): CodeRepo | undefined {
  const q = v?.trim()
  if (!q) return
  const l = q.toLowerCase()
  return config(ctx).repos.find((r) => r.id.toLowerCase() === l || r.label.toLowerCase() === l || (path.isAbsolute(q) && sameMachine(ctx, r.machineId, machineId) && samePath(ctx, machineId, r.path, q)))
}

/** Is `p` the top of a git work tree on that computer? The server's own folders are read directly; any other computer is asked through its daemon, never the server's fs. */
export async function isRepoOn(ctx: Ctx, machineId: string | undefined, p: string): Promise<boolean> {
  if (isServerMachine(ctx, machineId)) return isRepo(p)
  if (!path.posix.isAbsolute(p) && !/^[A-Za-z]:[\\/]/.test(p)) return false
  return (await remoteExec(ctx, machineId!, `test -e ${shq(p + '/.git')}`).catch(() => ({ exitCode: 1 }))).exitCode === 0
}

/** Add a git repo to the approved list (idempotent). Only owner paths call this: the panel, or a click on a card. */
export async function addRepo(ctx: Ctx, p: string, label?: string, machineId?: string): Promise<{ cfg: CodeConfig; repo: CodeRepo }> {
  if (!isServerMachine(ctx, machineId)) return addRemoteRepo(ctx, p, label, machineId!)
  if (!isRepo(p)) throw new HttpError(400, 'Pick the folder of a git repo (an absolute path with a .git inside).')
  const top = fs.realpathSync((await git(p, ['rev-parse', '--show-toplevel']).catch((e) => { throw new HttpError(400, `Not a git work tree: ${errMsg(e)}`.slice(0, 300)) })).trim())
  const cfg = config(ctx)
  const have = cfg.repos.find((r) => isServerMachine(ctx, r.machineId) && fs.existsSync(r.path) && real(r.path) === top)
  if (have) return { cfg, repo: have }
  const name = path.basename(top)
  const slug = name.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 56) || 'repo'
  let id = slug
  for (let n = 2; cfg.repos.some((r) => r.id === id); n++) id = `${slug}-${n}`
  const origin = (await git(top, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']).catch(() => '')).trim()
  const cur = (await git(top, ['rev-parse', '--abbrev-ref', 'HEAD']).catch(() => '')).trim()
  const repo: CodeRepo = { id, label: label ?? name, path: top, base: origin || (cur && cur !== 'HEAD' ? cur : 'origin/main') }
  saveConfig(ctx, { ...cfg, repos: [...cfg.repos, repo] })
  return { cfg: config(ctx), repo }
}

const slugOf = (name: string): string => name.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 56) || 'repo'

/** A repo on a paired computer: every check runs there through its daemon (the path does not exist on the server). */
async function addRemoteRepo(ctx: Ctx, p: string, label: string | undefined, machineId: string): Promise<{ cfg: CodeConfig; repo: CodeRepo }> {
  if (!(await isRepoOn(ctx, machineId, p))) throw new HttpError(400, 'Pick the folder of a git repo (an absolute path with a .git inside).')
  const run = async (args: string): Promise<string> => { const r = await remoteExec(ctx, machineId, `git -C ${shq(p)} ${args}`); return r.exitCode === 0 ? r.stdout.trim() : '' }
  const top = await run('rev-parse --show-toplevel')
  if (!top) throw new HttpError(400, 'Not a git work tree on that computer.')
  const cfg = config(ctx)
  const have = cfg.repos.find((r) => r.machineId === machineId && r.path === top)
  if (have) return { cfg, repo: have }
  const name = top.split(/[\\/]/).filter(Boolean).pop() ?? 'repo'
  const slug = slugOf(name)
  let id = slug
  for (let n = 2; cfg.repos.some((r) => r.id === id); n++) id = `${slug}-${n}`
  const origin = await run('symbolic-ref --short refs/remotes/origin/HEAD')
  const cur = await run('rev-parse --abbrev-ref HEAD')
  const repo: CodeRepo = { id, label: label ?? name, path: top, machineId, base: origin || (cur && cur !== 'HEAD' ? cur : 'origin/main') }
  saveConfig(ctx, { ...cfg, repos: [...cfg.repos, repo] })
  return { cfg: config(ctx), repo }
}

export type Resolved = { repo: CodeRepo } | { unapproved: { path: string; label: string } } | { ask: string }
const names = (xs: { label: string }[]): string => xs.map((x) => x.label).join(', ')
const home = (p: string): string => (p === '~' || p.startsWith('~/') ? path.join(os.homedir(), p.slice(1)) : p)
const byName = <T extends { label: string }>(xs: T[], q: string): T[] => {
  const l = q.toLowerCase()
  const exact = xs.filter((x) => x.label.toLowerCase() === l)
  return exact.length ? exact : xs.filter((x) => x.label.toLowerCase().includes(l))
}

/** The folder a start means, decided here so the Bot never needs a picker: a name or path from the brief, else this Bot's last repo, else the only approved one. A folder not yet approved comes back as `unapproved` (the owner OKs it in chat); anything unclear comes back as `ask`, plain words for the Bot to put to the owner. */
export async function resolveRepo(ctx: Ctx, agentId: string, asked: string | undefined, onMachine?: string): Promise<Resolved> {
  const machine = onMachine ?? resolveMachine(ctx).id // a Bot names a folder on the computer the owner last used
  const all = config(ctx)
  const cfg = { ...all, repos: all.repos.filter((r) => sameMachine(ctx, r.machineId, machine)) } // only this computer's folders
  const q = asked?.trim() ? (isServerMachine(ctx, machine) ? home(asked.trim()) : asked.trim()) : undefined
  if (!q) {
    const last = sessions(ctx).list(agentId).sort((a, b) => b.createdAt - a.createdAt).map((s) => cfg.repos.find((r) => r.id === s.repoId)).find(Boolean)
    const one = cfg.repos.length === 1 ? cfg.repos[0] : undefined
    const r = last ?? one
    return r ? { repo: r } : { ask: cfg.repos.length ? `Which repo should this run in? Approved: ${names(cfg.repos)}. Ask the owner in plain words, then call code start again with the name.` : 'No repo is approved yet. Ask the owner in plain words which folder to work in, then call code start again with its path.' }
  }
  const hit = matchRepo(ctx, q, machine)
  if (hit) return { repo: hit }
  if (path.isAbsolute(q)) return (await isRepoOn(ctx, machine, q)) ? { unapproved: { path: q, label: path.basename(q) } } : { ask: `${q} is not a git repo. Ask the owner which folder they mean.` }
  const have = byName(cfg.repos, q)
  if (have.length === 1) return { repo: have[0]! }
  if (have.length > 1) return { ask: `"${q}" fits more than one repo: ${names(have)}. Ask the owner which one.` }
  const extra = !isServerMachine(ctx, machine) ? [] : byName(await candidates(cfg.repos.map((r) => r.path)).catch(() => []), q)
  if (extra.length === 1) return { unapproved: { path: extra[0]!.path, label: extra[0]!.label } }
  return { ask: extra.length ? `"${q}" fits more than one folder: ${names(extra)}. Ask the owner which one.` : `No repo called "${q}". Approved: ${names(cfg.repos) || 'none'}. Ask the owner in plain words which folder they mean.` }
}

/** Names only, stable order: the short list the Bot picks from. */
export const repoNames = (ctx: Ctx): string[] => config(ctx).repos.map((r) => r.label).sort((a, b) => a.localeCompare(b)).slice(0, 12)

/** The Bot's per-turn line: the repos it can name, and what is running now (so "also run the tests" needs no status call, and the Bot never starts a second session by mistake). */
export function codeContext(ctx: Ctx, agentId: string): string | undefined {
  const n = repoNames(ctx)
  const live = visibleTo(ctx, agentId).filter((s) => s.live).slice(0, 4).map((s) => `"${s.title.slice(0, 50)}" (${s.repoId}, ${CODE_ENGINE_LABELS[s.engine ?? 'claude-code']})`)
  const out = [n.length ? `Repos for code start: ${n.join(', ')}.` : '', live.length ? `Running now: ${live.join('; ')}.` : ''].filter(Boolean).join(' ')
  return out || undefined
}
