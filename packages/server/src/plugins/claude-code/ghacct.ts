// Which gh login acts for a repository (T3 git-review-60): the repo's own `ghUser`, else the owner-wide login for the repository's owner, else gh's active one.
import type { Ctx } from '../../ctx.js'
import { ghTokenSync } from './gh.js'
import { config, repoOf } from './store.js'

/** The owner part of a github.com address (url, `owner/repo`) or origin path, lower-case. */
export const ownerOf = (s: string | undefined): string | undefined => /(?:github\.com[/:]|^)([\w-]{1,39})\/[\w.-]+/i.exec(s ?? '')?.[1]?.toLowerCase()

export function loginFor(ctx: Ctx, repoId: string | undefined, url?: string): string | undefined {
  const r = repoId ? repoOf(ctx, repoId) : undefined
  if (r?.ghUser) return r.ghUser
  const o = ownerOf(url)
  return o ? config(ctx).ghOwners?.[o] : undefined
}

/** GH_TOKEN for a session's shell when its repo has a chosen login: read from gh now, never stored. Undefined = leave the environment alone. */
export function sessionGhToken(ctx: Ctx, repoId: string): string | undefined {
  const u = repoOf(ctx, repoId)?.ghUser
  return u ? ghTokenSync(u) : undefined
}
