import fs from 'node:fs'
import path from 'node:path'
import type { CodeConfig, CodeRepo } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { HttpError, errMsg } from '../../util.js'
import { candidates } from './candidates.js'
import { git } from './git.js'
import { config, saveConfig } from './store.js'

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

export interface PickChoice { path: string; label: string; configured: boolean }
/** Configured repos first, then recent Claude Code folders not yet added. */
export async function pickChoices(ctx: Ctx): Promise<PickChoice[]> {
  const cfg = config(ctx)
  const extra = await candidates(cfg.repos.map((r) => r.path)).catch(() => [])
  return [...cfg.repos.map((r) => ({ path: r.path, label: r.label, configured: true })), ...extra.map((c) => ({ path: c.path, label: c.label, configured: false }))]
}
