import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { CODE_ENGINE_LABELS, type CodeConfig, type CodeRepo } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { HttpError, errMsg } from '../../util.js'
import { candidates } from './candidates.js'
import { git } from './git.js'
import { visibleTo } from './control.js'
import { config, saveConfig, sessions } from './store.js'

export const isRepo = (p: string): boolean => path.isAbsolute(p) && fs.existsSync(path.join(p, '.git'))
const real = (p: string): string => { try { return fs.realpathSync(p) } catch { return p } }

/** A configured repo by id or label (any case) or by its absolute path. */
export function matchRepo(ctx: Ctx, v: string | undefined): CodeRepo | undefined {
  const q = v?.trim()
  if (!q) return
  const l = q.toLowerCase()
  return config(ctx).repos.find((r) => r.id.toLowerCase() === l || r.label.toLowerCase() === l || (path.isAbsolute(q) && real(r.path) === real(q)))
}

/** Add a git repo to the approved list (idempotent). Only owner paths call this: the panel, or a click on a card. */
export async function addRepo(ctx: Ctx, p: string, label?: string): Promise<{ cfg: CodeConfig; repo: CodeRepo }> {
  if (!isRepo(p)) throw new HttpError(400, 'Pick the folder of a git repo (an absolute path with a .git inside).')
  const top = fs.realpathSync((await git(p, ['rev-parse', '--show-toplevel']).catch((e) => { throw new HttpError(400, `Not a git work tree: ${errMsg(e)}`.slice(0, 300)) })).trim())
  const cfg = config(ctx)
  const have = cfg.repos.find((r) => fs.existsSync(r.path) && real(r.path) === top)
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

export type Resolved = { repo: CodeRepo } | { unapproved: { path: string; label: string } } | { ask: string }
const names = (xs: { label: string }[]): string => xs.map((x) => x.label).join(', ')
const home = (p: string): string => (p === '~' || p.startsWith('~/') ? path.join(os.homedir(), p.slice(1)) : p)
const byName = <T extends { label: string }>(xs: T[], q: string): T[] => {
  const l = q.toLowerCase()
  const exact = xs.filter((x) => x.label.toLowerCase() === l)
  return exact.length ? exact : xs.filter((x) => x.label.toLowerCase().includes(l))
}

/** The folder a start means, decided here so the Bot never needs a picker: a name or path from the brief, else this Bot's last repo, else the only approved one. A folder not yet approved comes back as `unapproved` (the owner OKs it in chat); anything unclear comes back as `ask`, plain words for the Bot to put to the owner. */
export async function resolveRepo(ctx: Ctx, agentId: string, asked: string | undefined): Promise<Resolved> {
  const cfg = config(ctx)
  const q = asked?.trim() ? home(asked.trim()) : undefined
  if (!q) {
    const last = sessions(ctx).list(agentId).sort((a, b) => b.createdAt - a.createdAt).map((s) => cfg.repos.find((r) => r.id === s.repoId)).find(Boolean)
    const one = cfg.repos.length === 1 ? cfg.repos[0] : undefined
    const r = last ?? one
    return r ? { repo: r } : { ask: cfg.repos.length ? `Which repo should this run in? Approved: ${names(cfg.repos)}. Ask the owner in plain words, then call code start again with the name.` : 'No repo is approved yet. Ask the owner in plain words which folder to work in, then call code start again with its path.' }
  }
  const hit = matchRepo(ctx, q)
  if (hit) return { repo: hit }
  if (path.isAbsolute(q)) return isRepo(q) ? { unapproved: { path: q, label: path.basename(q) } } : { ask: `${q} is not a git repo. Ask the owner which folder they mean.` }
  const have = byName(cfg.repos, q)
  if (have.length === 1) return { repo: have[0]! }
  if (have.length > 1) return { ask: `"${q}" fits more than one repo: ${names(have)}. Ask the owner which one.` }
  const extra = byName(await candidates(cfg.repos.map((r) => r.path)).catch(() => []), q)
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
