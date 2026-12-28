import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { CodeCaps } from '@tabs/protocol'
import type { Ctx } from '../../ctx.js'
import { claudeCodingModel } from './claudemodel.js'
import { plainVar } from './enginelaunch.js'
import { ownerEnv } from './ownerstart.js'
import { claudeConfigRoot } from './profiles.js'
import { effective } from './projectdefaults.js'
import { config, originOf, useGlobalSetup, type Rec } from './store.js'

const named = (m: unknown): string | undefined => (typeof m === 'string' && m.trim() && m.trim() !== 'default' ? m.trim().slice(0, 100) : undefined)
const setIn = (file: string): { env?: string; model?: string } => {
  try { const j = JSON.parse(fs.readFileSync(file, 'utf8')) as { model?: unknown; env?: { ANTHROPIC_MODEL?: unknown } }; return { env: named(j.env?.ANTHROPIC_MODEL), model: named(j.model) } } catch { return {} }
}
/** The main checkout a folder belongs to (a worktree's too), or undefined outside a repository. Files only: this is read at every ask. */
function mainCheckout(cwd: string): string | undefined {
  for (let d = path.resolve(cwd); ; d = path.dirname(d)) {
    const g = path.join(d, '.git')
    try {
      if (fs.statSync(g).isDirectory()) return d
      const wt = /^gitdir:\s*(.+?)[\\/]\.git[\\/]worktrees[\\/]/m.exec(fs.readFileSync(g, 'utf8'))?.[1]
      return wt ? path.resolve(d, wt) : d
    } catch { /* no .git here: look above */ }
    if (path.dirname(d) === d) return undefined
  }
}

type From = { cwd?: string; /** The account the session runs under. */ profile?: Rec['profile']; /** false: the session does not load the user's own ~/.claude (a Bot's, or one that read untrusted content). */ user?: boolean }
/** The model the owner's own Claude Code setup names, as the CLI reads it (checked with 2.1.358): ANTHROPIC_MODEL in a settings file, then in the environment, then a settings file's `model`; the main checkout's local settings before the folder's own, then its project settings, then the user's. (Claude Code's list always gives its built-in default for `default`, also when these say otherwise.) */
function claudeSetupModel(ctx: Ctx, o: From): string | undefined {
  if (ownerEnv.fake) return undefined // tests must not read the real ~/.claude
  const main = o.cwd ? mainCheckout(o.cwd) : undefined
  const files = [
    ...(main && main !== o.cwd ? [path.join(main, '.claude', 'settings.local.json')] : []),
    ...(o.cwd ? [path.join(o.cwd, '.claude', 'settings.local.json'), path.join(o.cwd, '.claude', 'settings.json')] : []),
    ...(o.user !== false ? [path.join(claudeConfigRoot(ctx, { profile: o.profile }, os.homedir()), 'settings.json')] : []),
  ].map(setIn)
  return files.find((f) => f.env)?.env ?? named(plainVar(ctx, { profile: o.profile }, 'ANTHROPIC_MODEL') ?? process.env.ANTHROPIC_MODEL) ?? files.find((f) => f.model)?.model
}

/** What a Claude Code session runs when nobody picks a model, in the runner's order: the project's default (else all projects'), the Bot's coding model, the Coding settings, then Claude Code's own setup. Undefined: Claude Code's built-in default. */
export function defaultModel(ctx: Ctx, o: From & { agentId?: string; /** A start in this project; a session that already runs has no project step left. */ repoId?: string; /** It runs on another computer, whose Claude Code setup nobody here knows. */ away?: boolean }): string | undefined {
  return (o.repoId ? named(effective(ctx, o.repoId, 'model')) : undefined)
    ?? (o.agentId ? claudeCodingModel(ctx, { agentId: o.agentId }) : undefined)
    ?? named(config(ctx).model)
    ?? (o.away ? undefined : claudeSetupModel(ctx, o))
}

type Session = Pick<Rec, 'agentId' | 'cwd' | 'remote' | 'origin' | 'tainted' | 'profile'>
/** The model Default is in a session: what its row names and what a pick of it runs. */
export const sessionDefault = (ctx: Ctx, s: Session): string | undefined =>
  defaultModel(ctx, { agentId: s.agentId, cwd: s.cwd, profile: s.profile, away: !!s.remote, user: useGlobalSetup(ctx) || (originOf(s as Rec) === 'user' && !s.tainted) })

/** A session's model list with what Default means for it. Claude Code gives its built-in default there; when nothing here says and the session is on another computer, the row names none. */
export function defaultRow(ctx: Ctx, s: Session, models: CodeCaps['models']): CodeCaps['models'] {
  const runs = sessionDefault(ctx, s)
  return models?.map((m) => { if (m.id !== 'default' || (!runs && !s.remote)) return m; const { resolved: _r, ...rest } = m; return runs ? { ...rest, resolved: runs } : rest })
}
